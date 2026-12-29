"""Selección determinista en 301 series de desarrollo, sin abrir validación ni prueba."""
import hashlib
from pathlib import Path
import sys
import time
import numpy as np
import onnxruntime as ort
from datos import partition

SHA='52b27a401aa28657bfcc876c056276dc79828c334666240e33afe1766bbcdbb7'


def sample(key,y):
    rng=np.random.default_rng(int(hashlib.sha256(('alta-'+key).encode()).hexdigest()[:16],16))
    selected=(y==1).any((1,2))
    for group,n in [((y==3).any((1,2)),2),((y==2).any((1,2)),1),((y==4).any((1,2)),1),((y==0).all((1,2)),1)]:
        idx=np.flatnonzero(group & ~selected)
        selected[rng.choice(idx,min(n,len(idx)),replace=False)]=True
    return np.flatnonzero(selected)


def main(folder,out):
    model=folder/'infarto320.onnx'
    if hashlib.sha256(model.read_bytes()).hexdigest()!=SHA:
        raise ValueError('Versión inesperada')
    opts=ort.SessionOptions()
    opts.intra_op_num_threads=3
    opts.add_session_config_entry('session.intra_op.allow_spinning','0')
    session=ort.InferenceSession(str(model),opts,providers=['CPUExecutionProvider'])
    out.mkdir(exist_ok=True,parents=True)
    start=time.monotonic()
    count=0
    rows=[k for k,row in partition() if row['split']=='train']
    assert len(rows)==301
    for i,key in enumerate(rows,1):
        path=out/(key+'.npz')
        if path.exists():
            continue
        with np.load(folder/'datos'/(key+'.npz')) as f:
            x=(f['hu'].astype('float32').clip(-15,110)-39)/27
            ids=sample(key,f['raw'])
        scores=[]
        for z in ids:
            inp=x[[max(z-1,0),z,min(z+1,len(x)-1)]][None]
            a=session.run(['prob'],{'ct':inp})[0][0]
            b=session.run(['prob'],{'ct':inp[:,:,:,::-1].copy()})[0][0]
            scores.append((a+b[:,:,::-1])*.5)
        count+=len(ids)
        tmp=path.with_suffix('.tmp.npz')
        np.savez(tmp,ids=ids,scores=np.stack(scores))
        tmp.replace(path)
        if i==1 or i%10==0 or i==len(rows):
            print(i,count,round(time.monotonic()-start,1),flush=True)


if __name__=='__main__':
    main(*map(Path,sys.argv[1:]))
