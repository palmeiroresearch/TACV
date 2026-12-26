import numpy as np, json
from scipy.ndimage import label
from pathlib import Path
split=json.loads(Path('split.json').read_text())
def masks(v,t,k):
    p=np.zeros(v.shape,dtype=bool)
    for z in np.flatnonzero(v.max(axis=(1,2))>=t):
        labs,n=label(v[z]>=t,structure=np.ones((3,3)))
        p[z]=(labs>0)&(np.bincount(labs.ravel())[labs]>=k)
    return p
def measure(p,r):
    a=r.any(axis=(1,2));b=p.any(axis=(1,2))
    ints=(r*p).sum(axis=(1,2))
    denom=int(p.sum())*25+int(r.sum())
    return dict(total=len(p),positive=int(a.sum()),located=int((ints>0).sum()),
        falseSlices=int((b&~a).sum()), flag=int(b.sum()), other=int((a&b&~(ints>0)).sum()),
        dice=2*int(ints.sum())/denom if a.any() else None)
from network import load, infer
from export_net import restore,export
import torch

def predict(m,i,mirror):
    x,_=load(i)
    p=infer(m,x)
    if mirror:
        p=(p+infer(m,x.flip(-1)).flip(-1))*.5
    return np.pad(p[:,0].numpy(),((0,0),(1,1),(1,1))),np.load(f'small/{i}.npz')['roi']

def score(cases,t,k):
    rec={i:measure(masks(v,t,k),r) for i,(v,r) in cases.items()}
    a=[m for m in rec.values() if m['positive']];b=[m for m in rec.values() if not m['positive']]
    totals={key:sum(m[key] for m in rec.values()) for key in ['total','positive','located','falseSlices','flag','other']}
    dice=float(np.mean([m['dice'] for m in a]))
    tp=sum(m['located']>0 for m in a)
    fp=sum(m['flag']>0 for m in b)
    locf1=2*totals['located']/(totals['positive']+totals['flag'])
    # Equal weight to delineation, slice localization and balanced case detection.
    utility=(locf1+dice+.5*(tp/len(a)+1-fp/len(b)))/3
    return dict(threshold=t,minCells=k,patients=len(rec),positives=len(a),hitPatients=tp,falsePatients=fp,meanDice=dice,locationF1=locf1,utility=utility,**totals,cases=rec)

if __name__=='__main__':
    m=restore(412)
    export(m)
    opts=[]
    for mirror in (False,True):
        val={i:predict(m,i,mirror) for i in split['validation']}
        best=max((score(val,t,k) for t in (.15,.25,.35,.45,.55,.65,.75,.85,.95) for k in (3,6,12,24)),key=lambda d:d['utility'])
        best['mirror']=mirror
        opts.append(best)
        print('validation',str(best).split("'cases'")[0],mirror,flush=True)
    best=max(opts,key=lambda d:d['utility'])
    Path('selection.json').write_text(json.dumps(best,indent=2))
    cases={i:predict(m,i,best['mirror']) for i in split['test']}
    for i,(v,r) in cases.items():
        np.savez(f'small/{i}_v2.npz',score=v)
    test=score(cases,best['threshold'],best['minCells'])
    print('test',test)
    Path('results.json').write_text(json.dumps(dict(validation=best,test=test),indent=2))
