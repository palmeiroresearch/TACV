"""Todos los pacientes de entrenamiento. Submuestreo estratificado de cortes negativos."""
from pathlib import Path
import hashlib
import numpy as np
import time
from predecir import partition,load


def choose(k,raw):
    rng=np.random.default_rng(int(hashlib.sha256(('fase2-'+k).encode()).hexdigest()[:16],16))
    positive=(raw==1).any((1,2))
    acute=np.isin(raw,[2,3]).any((1,2))
    keep=positive.copy()
    for group,n in [(acute,2),(~acute,2)]:
        idx=np.flatnonzero(group & ~positive)
        keep[rng.choice(idx,min(len(idx),n),replace=False)]=True
    return np.flatnonzero(keep)


def run():
    from anatomia import stack,predict
    folder,rows=partition(True)
    net=load('infarto')
    out=Path('fase2/muestra')
    out.mkdir(exist_ok=True,parents=True)
    start=time.monotonic()
    n=0
    for k,r in rows.items():
        if r['split']!='train':
            continue
        file=out/(k+'.npz')
        if file.exists():
            continue
        with np.load(folder/(k+'.npz')) as rec:
            ids=choose(k,rec['raw'])
            # Los cortes contiguos de entrada se extraen ANTES de submuestrear.
            scores=predict(net,stack(rec['image'])[ids]).numpy()
        tmp=file.with_suffix('.tmp.npz')
        np.savez(tmp,ids=ids,scores=scores)
        tmp.replace(file)
        n+=1
        if n==1 or n%20==0:
            print(n,round(time.monotonic()-start,1),flush=True)


if __name__=='__main__':
    run()
