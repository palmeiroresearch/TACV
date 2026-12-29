"""Análisis posterior de extensión de marcas antiguas, sin reajustar parámetros."""
import json
import sys
from pathlib import Path
import numpy as np
from scipy.ndimage import binary_propagation
from entrenar_contexto import bridge,describe
from evaluar_contexto import BASE,AXIS,data,masks,stats,passes,paired_ci
from evaluar import count


def run(out,high,group):
    params=json.loads((out/'antiguo-val.json').read_text())
    rows=[]
    with bridge(out/'antiguo.json') as proc:
        for hu,p,y in data(group,True,high):
            old=masks(p,BASE,True)
            baseline=old[:,2]
            active=baseline.any((1,2))
            channel=p[:,2].reshape(len(y),-1)
            idx=np.where((channel.astype(float)>params['gate'])&active[:,None])
            probs=describe(proc,hu,np.arange(len(y)),p,idx).ravel().astype(float)
            cand=np.zeros_like(channel,dtype=bool)
            cand[idx]=probs>params['threshold']
            new=baseline.copy()
            for z in np.flatnonzero(cand.sum(1)>=params['minimum']):
                options=cand[z].reshape(320,320)&~old[z,1]
                new[z]=binary_propagation(baseline[z],structure=np.ones((3,3)),mask=options|baseline[z])
            assert np.array_equal(new.any((1,2)),active)
            items=[]
            for m in [baseline,new]:
                observed=m[:,AXIS[:,None],AXIS]&(y!=5)
                counts=count(observed,y==1)
                items.append(np.r_[counts,counts[0],counts[2]])
            rows.append(items)
    arr=np.stack(rows)
    a,b=map(stats,arr.transpose(1,0,2))
    ok=passes(a,b) and b['cobertura']>=a['cobertura']+.02
    result=dict(cumple=ok,original=a,contexto=b,ic95=paired_ci(arr[:,:,:10]))
    (out/('contorno-'+group+'.json')).write_text(json.dumps(result,indent=2)+'\n')
    print(group,result,flush=True)


if __name__=='__main__':
    for group in ('val','test'):
        run(Path(sys.argv[1]),Path(sys.argv[2]),group)
