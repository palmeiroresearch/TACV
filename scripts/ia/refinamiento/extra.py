"""Cortes BHSD adicionales de entrenamiento. Contexto anterior y posterior antes del muestreo."""
import hashlib
import sys
import time
from pathlib import Path
import numpy as np
from predecir import load,partition
from anatomia import stack,predict


def main(out):
    folder,rows=partition(False)
    net=load('anatomia')
    out.mkdir(exist_ok=True,parents=True)
    start=time.monotonic()
    n=0
    keys=[k for k,r in rows.items() if r['split']=='extra']
    assert len(keys)==89
    for i,k in enumerate(keys,1):
        path=out/(k+'.npz')
        if path.exists():
            continue
        with np.load(folder/(k+'.npz')) as r:
            area=r['labels'][:,2].sum((1,2))
            rng=np.random.default_rng(int(hashlib.sha256(k.encode()).hexdigest()[:16],16))
            sel=(area>0)&(area<=100)
            for group,limit in [(area>100,3),(area==0,3)]:
                ids=np.flatnonzero(group)
                sel[rng.choice(ids,min(limit,len(ids)),replace=False)]=True
            ids=np.flatnonzero(sel)
            scores=predict(net,stack(r['image'])[ids]).numpy()
        n+=len(ids)
        tmp=path.with_suffix('.tmp.npz')
        np.savez(tmp,ids=ids,scores=scores)
        tmp.replace(path)
        if i==1 or i%10==0 or i==len(keys):
            print(i,n,round(time.monotonic()-start,1),flush=True)


if __name__=='__main__':
    main(Path(sys.argv[1]))
