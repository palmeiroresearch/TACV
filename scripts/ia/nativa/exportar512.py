"""Exportación de investigación, sin registrar modelos para el visor."""
from pathlib import Path
import argparse,hashlib,json,tempfile
import numpy as np
import torch,onnx,onnxruntime as ort
from red import Refine,N,NAMES
from lotes import studies,batch
from evaluar512 import thresholds


class Prob(torch.nn.Module):
    def __init__(self,net):
        super().__init__()
        self.net=net

    def forward(self,x,p):
        return self.net(x,p).sigmoid()


def export(out,task,key,smoke=False):
    folder=out/task
    path=folder/('ultimo.pt' if smoke else key+'.pt')
    state=torch.load(path,map_location='cpu',weights_only=True)
    assert state['config'][0]==task
    if not smoke:assert state['method']==key
    net=Refine(task,key=='hibrido')
    net.load_state_dict(state[key]['ema'] if smoke else state['weights'])
    model=Prob(net).eval()
    case=studies(out,task,'val')[0]
    def pair(j):return batch([case.item(j)],task=='infarto','cpu',N)[:2]
    with tempfile.TemporaryDirectory(dir=folder) as temp:
        tmp=Path(temp)/'refinador.onnx'
        torch.onnx.export(model,pair(len(case.ids)//2),tmp,opset_version=17,input_names=['planos','prior'],
                          output_names=['prob'],dynamo=False)
        onnx.checker.check_model(str(tmp))
        opts=ort.SessionOptions()
        opts.intra_op_num_threads=1
        opts.add_session_config_entry('session.intra_op.allow_spinning','0')
        rt=ort.InferenceSession(str(tmp),sess_options=opts,providers=['CPUExecutionProvider'])
        report=dict(tarea=task,variante=key,paso=state['step'],canales=NAMES[task],bytes=tmp.stat().st_size,
                    sha256=hashlib.sha256(tmp.read_bytes()).hexdigest(),cortes=0,error_maximo=0.,cambios=0)
        with torch.inference_mode():
            for j in ([len(case.ids)//2] if smoke else [0,len(case.ids)//2,len(case.ids)-1]):
                x,p=pair(j)
                ref=model(x,p)
                raw=rt.run(['prob'],{'planos':x.numpy(),'prior':p.numpy()})[0]
                pred=torch.from_numpy(raw)
                assert pred.shape==ref.shape and torch.isfinite(pred).all()
                report['error_maximo']=max(report['error_maximo'],(ref-pred).abs().max().item())
                report['cambios']+=int((thresholds(task,ref)!=thresholds(task,pred)).sum())
                report['cortes']+=1
        print(json.dumps(report),flush=True)
        if report['error_maximo']>1e-4:raise ValueError('Error de paridad superior al límite de investigación')
        if not smoke:
            target=folder/(key+'-'+str(state['step']))
            tmp.replace(target.with_suffix('.onnx'))
            target.with_suffix('.json').write_text(json.dumps(report,indent=2)+'\n')


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('out',type=Path)
    parser.add_argument('task',choices=['sangre','infarto'])
    parser.add_argument('key',choices=['imagen','hibrido'])
    parser.add_argument('--smoke',action='store_true')
    a=parser.parse_args()
    torch.set_num_threads(1)
    export(a.out,a.task,a.key,a.smoke)
