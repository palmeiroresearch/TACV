"""Evaluación independiente por tarea de histéresis tridimensional en validación."""
from pathlib import Path
import argparse
import json
import numpy as np
from scipy.ndimage import label
from predecir import partition,CONFIG
from desviacion import masks
from evaluar import count,summary
from remoto import paired_ci

OUT=Path('fase2')
GRID={
    'anatomia':([.18,.22,.26,.30],[.30,.40,.50,.60,.70,.80]),
    'infarto':([.30,.35,.40,.45,.50],[.50,.55,.60,.65,.70,.75]),
}


def cases(name,group):
    stroke=name=='infarto'
    folder,rows=partition(stroke)
    for k,row in rows.items():
        if row['split']!=group:
            continue
        p=np.load(OUT/name/(k+'.npy'))
        m=masks(p,CONFIG[name]['thresholds'],stroke)
        with np.load(folder/(k+'.npz')) as rec:
            if stroke:
                # La máscara de referencia histórica incluye también las dos subclases.
                yield p[:,0],m[:,0],np.isin(rec['raw'],[1,2,3,5])
            else:
                yield p[:,2],m[:,2],rec['labels'][:,2].astype(bool)


def grow(p,low,highs):
    # Componentes conectados con vecindad de 26, sin interpolación ni tamaño mínimo.
    cc,total=label(p>low,np.ones((3,3,3),int))
    idx=np.nonzero(cc)
    peak=np.zeros(total+1,np.float32)
    np.maximum.at(peak,cc[idx],p[idx])
    for high in highs:
        yield (peak>high)[cc]


def fit(name):
    lo,hi=GRID[name]
    items={(l,h):[] for l in lo for h in hi}
    base=[]
    for p,old,y in cases(name,'val'):
        base.append(count(old,y))
        for l in lo:
            for h,m in zip(hi,grow(p,l,hi),strict=True):
                items[l,h].append(count(m,y))
    if len(base)!=(10 if name=='anatomia' else 36):
        raise ValueError('Validación incompleta')
    a=np.array(base)
    ref=summary(a)
    options=[]
    for (l,h),data in items.items():
        b=np.array(data)
        s=summary(b)
        # No perder ningún estudio localizado. Tampoco reducir la cobertura
        # agregada, el total de cortes localizados ni el Dice medio en validación.
        if (np.any((a[:,8]>0)&(b[:,8]==0)) or
            any(s[key]<ref[key] for key in ['cobertura','cortes_localizados','dice_global','dice_medio_positivos']) or
            s['cortes_negativos_alertados']>ref['cortes_negativos_alertados']):
            continue
        quality=(s['dice_medio_positivos']+s['dice_global'])/2
        options.append((quality,l,h,s))
    if not options:
        return dict(anterior=ref,candidato=None)
    _,lo,hi,info=max(options,key=lambda v:v[0])
    return dict(anterior=ref,candidato=info,low=lo,high=hi)


def compare(name,settings):
    if not settings['candidato']:
        return None
    counts=[]
    paired=dict(positivos_recuperados=0,positivos_perdidos=0,negativos_corregidos=0,negativos_nuevos=0)
    for p,old,y in cases(name,'test'):
        new=next(grow(p,settings['low'],[settings['high']]))
        counts.append([count(m,y) for m in (old,new)])
        hit1,hit2=[(m&y).any((1,2)) for m in (old,new)]
        fp1,fp2=[m.any((1,2))&~y.any((1,2)) for m in (old,new)]
        for k,v in zip(paired,[hit2&~hit1,hit1&~hit2,fp1&~fp2,fp2&~fp1],strict=True):
            paired[k]+=int(v.sum())
    if len(counts)!=(39 if name=='anatomia' else 52):
        raise ValueError('Prueba incompleta')
    a,b=np.array(counts).transpose(1,0,2)
    return dict(anterior=summary(a),candidato=summary(b),cortes=paired,ic95=paired_ci(counts))


if __name__=='__main__':
    p=argparse.ArgumentParser()
    p.add_argument('name',choices=list(GRID))
    p.add_argument('group',choices=['val','test'])
    a=p.parse_args()
    root=OUT/('continuidad-'+a.name)
    val=root.with_suffix('.json')
    if a.group=='val':
        result=fit(a.name)
        dest=val
    else:
        result=compare(a.name,json.loads(val.read_text()))
        dest=Path(str(root)+'-test.json')
    print(result,flush=True)
    dest.write_text(json.dumps(result,indent=2)+'\n')
