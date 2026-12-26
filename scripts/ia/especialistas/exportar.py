"""Export both frozen, calibrated models without FP16 compression."""
from pathlib import Path
import hashlib
import json
import openvino as ov
import torch
from evaluar import load_model
from anatomia import normalize,stack
import numpy as np


def digest(path):
    with path.open('rb') as f:
        return hashlib.file_digest(f,'sha256').hexdigest()


def export(name,data,out):
    config=json.loads(Path(name+'.json').read_text())
    model=Path(name+'.pt')
    if digest(model)!=config['sha256']:
        raise ValueError('Pesos distintos de los evaluados')
    net,_=load_model(model)
    rows=json.loads((data/'cases.json').read_text())
    key=next(k for k,row in rows.items() if row['split']=='val')
    with np.load(data/(key+'.npz')) as d:
        x=normalize(stack(d['image']))
    batch=x[len(x)//2:len(x)//2+1].contiguous()
    traced=torch.jit.trace(net,batch,check_trace=True)
    converted=ov.convert_model(traced,input=[[1,3,192,192]])
    ov.save_model(converted,out/(name+'.xml'),compress_to_fp16=False)
    config['files']={ext:digest(out/(name+ext)) for ext in ('.xml','.bin')}
    return config


if __name__=='__main__':
    torch.set_num_threads(2)
    out=Path('pesos')
    out.mkdir(exist_ok=True)
    models={n:export(n,Path(d),out) for n,d in [('anatomia','prepared'),('infarto','ischemia')]}
    (out/'modelos.json').write_text(json.dumps(models,indent=2)+'\n')
    print('SHA-256',digest(out/'modelos.json'))
