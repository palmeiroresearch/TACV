"""Exportar los pesos congelados. Ejecutar desde la carpeta privada de entrenamiento."""
import argparse
import hashlib
import json
from pathlib import Path
import sys
import numpy as np
import onnx
import onnxruntime as ort
import torch
ROOT=Path(__file__).resolve().parents[3]
sys.path.insert(0,str(ROOT/'scripts/ia/especialistas'))
from anatomia import predict,stack,normalize
from evaluar import masks,load_model

CONFIG=json.loads((ROOT/'scripts/ia/especialistas/registro.json').read_text())
PART=16*1024*1024


def export(name,dest):
    spec=CONFIG[name]
    source=Path(name+'.pt')
    if hashlib.sha256(source.read_bytes()).hexdigest()!=spec['sha256']:
        raise ValueError('Checkpoint no registrado')
    model,epoch=load_model(source)
    net=torch.nn.Sequential(model,torch.nn.Sigmoid()).eval()
    stroke=name=='infarto'
    folder=Path('ischemia' if stroke else 'prepared')
    records=json.loads((folder/'cases.json').read_text())
    key=next(k for k,v in records.items() if v['split']==('test' if stroke else 'audit'))
    x=stack(np.load(folder/(key+'.npz'))['image'])
    example=normalize(x[:1])
    file=dest/(name+'.onnx')
    torch.onnx.export(net,example,file,opset_version=17,do_constant_folding=True,
                      input_names=['ct'],output_names=['prob'],dynamo=False)
    onnx.checker.check_model(str(file))
    opt=ort.SessionOptions()
    opt.intra_op_num_threads=4
    session=ort.InferenceSession(str(file),sess_options=opt,providers=['CPUExecutionProvider'])
    reference=predict(model,x).numpy()
    def run(image):
        return session.run(['prob'],{'ct':np.ascontiguousarray(image)})[0]
    actual=np.concatenate([(run(a)+run(a[:,:,:,::-1])[:,:,:,::-1])/2
                            for a in normalize(x).numpy().reshape(-1,1,3,192,192)])
    diff=float(np.max(np.abs(reference-actual)))
    binary=lambda p:masks(p,spec['thresholds'],stroke)
    mismatch=int((binary(reference)!=binary(actual)).sum())
    print(name,len(x),'max error',diff,'mask differences',mismatch,flush=True)
    if diff>1e-4 or mismatch/reference.size>1e-5:
        raise ValueError('Diferencia excesiva')
    return package(name,file,dest,spec,epoch)


def package(name,file,dest,spec,epoch,expected=None):
    data=file.read_bytes()
    digest=hashlib.sha256(data).hexdigest()
    if expected and digest!=expected:
        raise ValueError('ONNX de alta resolución no registrado')
    base=name+'-'+digest[:12]
    blocks=[]
    for i in range(0,len(data),PART):
        blocks.append(hashlib.sha256(data[i:i+PART]).hexdigest())
        (dest/f'{base}.{i//PART}.part').write_bytes(data[i:i+PART])
    return dict(size=len(data),sha=digest,part=PART,base=base,epoch=epoch,
                classes=spec['classes'],thresholds=spec['thresholds'],**({'shift':spec['shift']} if name=='anatomia' else {}),blocks=blocks)


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('dest',type=Path)
    parser.add_argument('--alta',type=Path,required=True,help='ONNX de 320 ya exportado')
    args=parser.parse_args()
    dest=args.dest
    dest.mkdir(exist_ok=True,parents=True)
    registry={name:export(name,dest) for name in CONFIG}
    from alta import ONNX, THRESHOLDS
    spec=dict(CONFIG['infarto'],thresholds=THRESHOLDS)
    registry['infarto320']=dict(package('infarto320',args.alta,dest,spec,18,ONNX),side=320)
    (dest/'registro.js').write_text("'use strict';\nconst IAModels = "+json.dumps(registry,indent=2)+";\n")
