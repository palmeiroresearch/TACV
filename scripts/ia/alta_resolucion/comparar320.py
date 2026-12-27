"""Congelar umbrales en validación. Medir ambos modelos contra la misma referencia de 512."""
from pathlib import Path
import json,zipfile
import numpy as np
from datos import N
from preparar_aisd import pixels
from evaluar import count,summary
from desviacion import masks

CLASSES=('infarto_visible','agudo','remoto')
BASE=[.5,.5,.4]
GRID=np.arange(5,20)/20


def grid_idx(side):
    return np.rint(np.linspace(0,side-1,512)).astype(int)


def up(m):
    idx=grid_idx(m.shape[-1])
    return m[:,idx[:,None],idx]


def cohort(cache,keys,archive):
    with zipfile.ZipFile(archive) as src:
        for key,depth in keys:
            labels=np.stack([pixels(src,f'mask/{key}/{j:03d}.png') for j in range(depth)])
            old=np.load(Path('fase2/infarto')/(key+'.npy'))
            p=np.load(cache/(key+'.npy'))
            if p.shape!=(depth,3,N,N) or old.shape!=(depth,3,192,192):
                raise ValueError('Geometría no coincidente')
            yield labels,old,p


def truth(labels):
    return (np.isin(labels,[1,2,3,5]),np.isin(labels,[2,3]),labels==1)


def measure(p,t,labels,targets):
    pred=masks(p,t,True)
    return np.stack([count(up(pred[:,c]) & ((labels!=5) if c else True),targets[c])
                     for c in range(3)])


def calibrate(out,cache,keys,archive):
    old_counts=[]
    curves=[]
    for labels,old,p in cohort(cache,keys,archive):
        targets=truth(labels)
        old_counts.append(measure(old,BASE,labels,targets))
        rows=[]
        for c in range(3):
            # Primero calibrar cada canal, luego comprobar las tres máscaras reconciliadas.
            v=up(p[:,c])
            if c:
                v[labels==5]=0
            rows.append(np.stack([count(v>float(t),targets[c]) for t in GRID]))
        curves.append(rows)
    totals=np.array(curves)
    thresholds=[]
    val={}
    for i,layer in enumerate(CLASSES):
        ref=summary(np.array(old_counts)[:,i])
        options=[]
        for j,t in enumerate(GRID):
            stats=summary(totals[:,i,j])
            if not stats['precision']:
                continue
            if stats['cortes_negativos_alertados']>ref['cortes_negativos_alertados'] or stats['negativas_alertadas']>ref['negativas_alertadas']:
                continue
            score=.45*stats['dice_medio_positivos']+.35*stats['dice_global']+.20*stats['precision']
            options.append((score,float(t)))
        # Si ningún umbral cumple, conservar el original solo para documentar el fallo.
        thresholds.append(max(options)[1] if options else BASE[i])
        val[layer]={'anterior':ref,'umbral_admisible':bool(options)}
    all_masks=np.array([measure(p,thresholds,y,truth(y)) for y,_,p in cohort(cache,keys,archive)])
    for i,k in enumerate(CLASSES):
        candidate=summary(all_masks[:,i])
        val[k]['candidato']=candidate
        val[k]['cumple_limite_conjunto']=val[k]['umbral_admisible'] and all(
            candidate[key]<=val[k]['anterior'][key] for key in
            ('cortes_negativos_alertados','negativas_alertadas'))
    result=dict(thresholds=thresholds,validation=val)
    (out/'umbrales.json').write_text(json.dumps(result,indent=2)+'\n')
    print('Umbrales congelados',thresholds,flush=True)
    return thresholds


def compare(out,cache,keys,archive,thresholds):
    results=[]
    for labels,old,p in cohort(cache,keys,archive):
        targets=truth(labels)
        results.append([measure(old,BASE,labels,targets),measure(p,thresholds,labels,targets)])
    rng=np.random.default_rng(94173)
    ids=rng.integers(0,len(keys),(4000,len(keys)))
    report={}
    for c,name in enumerate(CLASSES):
        pairs=np.stack(results)[:,:,c]
        r,p,h=pairs[ids,:,:3].transpose(3,0,1,2)
        global_dice=2*h.sum(1)/(r+p).sum(1).clip(1)
        macro=(2*h/(r+p).clip(1)).sum(1)/(r>0).sum(1).clip(1)
        ci={k:np.quantile(a[:,1]-a[:,0],[.025,.975]).round(5).tolist()
            for k,a in [('global',global_dice),('media',macro)]}
        report[name]=dict(anterior=summary(pairs[:,0]),candidato=summary(pairs[:,1]),delta_ic95=ci)
    (out/'prueba.json').write_text(json.dumps(report,indent=2)+'\n')
    print('Comparación terminada',flush=True)
