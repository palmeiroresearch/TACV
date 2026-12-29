"""Selección en validación y comparación congelada por serie sobre el mismo visor."""
import argparse
import json
import zipfile
from pathlib import Path
import numpy as np
from scipy.ndimage import zoom
from entrenar_contexto import CONFIG,bridge,describe,partition
from desviacion import masks
from evaluar import summary
from remoto import paired_ci
from preparar_aisd import pixels
from muestra320 import SHA

MASKZIP='1d08fFpEvK4D6YTKfRlNuv_OlIxigZxl6.zip'
BASE=[.55,.45,.6]
GRID=np.arange(4,97,2)/100
MIN=[1,4,12,32,64]
AXIS=np.rint(np.linspace(0,319,512)).astype(int)
BACK=(AXIS[:,None]*320+AXIS).ravel()
TOTAL=np.bincount(BACK,minlength=320**2)


def data(group,stroke,high):
    folder,rows=partition(stroke)
    cases=[(key,r['depth']) for key,r in rows.items() if r['split']==group]
    assert len(cases)==({'val':36,'test':52} if stroke else {'val':10,'test':39})[group]
    if not stroke:
        for key,_ in cases:
            with np.load(folder/(key+'.npz')) as f:
                yield f['image'],np.load(Path('fase2/anatomia')/(key+'.npy')),f['labels'][:,2]
        return
    with zipfile.ZipFile(MASKZIP) as masks_zip,zipfile.ZipFile('images.zip') as images:
        for key,d in cases:
            names=[f'{key}/{j:03d}.png' for j in range(d)]
            y=np.stack([pixels(masks_zip,'mask/'+s) for s in names])
            p=np.load(high/(SHA[:16])/(key+".npy"))
            if group=='val':
                with np.load(high/'datos'/(key+'.npz')) as f:
                    hu=f['hu']
            else:
                x=np.stack([pixels(images,'image/'+s) for s in names])
                x=zoom(x.astype('float32'),(1,320/512,320/512),order=1,prefilter=False)
                hu=np.rint(x/2.55-10).astype(np.int16)
            yield hu,p,y


def contributions(task,y):
    # Para cada píxel de la salida, número de píxeles originales cubiertos,
    # positivos y del subgrupo. El área de referencia incluye las omisiones.
    if task=='sangre':
        truth=y.ravel().astype(int)
        return np.stack([np.ones_like(truth),truth,truth*(truth.sum()<=100)])
    def project(mask):
        return np.bincount(BACK[mask.ravel()],minlength=320**2)
    target=project((y==2)|(y==3)) if task=='agudo' else project(y==1)
    return np.stack([TOTAL-project(y==5),target,project(y==3) if task=='agudo' else target])


def aggregate(area,subarea,counts,minimum):
    # [cortes, umbrales, 4]. El mínimo se aplica antes de excluir píxeles sin edad conocida.
    raw,p,h,sub=counts.transpose(2,0,1)
    keep=raw>=minimum
    p,h,sub=[v*keep for v in (p,h,sub)]
    pos=area[:,None]>0
    hits=h>0
    total=np.ones(p.shape[1],dtype=np.int64)
    return np.stack([area.sum()*total,p.sum(0),h.sum(0),len(p)*total,pos.sum()*total,
                     hits.sum(0),((p>0)&~pos).sum(0),pos.any()*total,hits.any(0),
                     (p.sum(0)>0)&~pos.any(),subarea.sum()*total,sub.sum(0)],axis=1)


def series(task,model,proc,hu,p,y,grid,minima):
    stroke=task!='sangre'
    side=hu.shape[-1]
    assert p.shape==(len(hu),3,side,side) and len(y)==len(hu)
    old=masks(p,BASE,True)[:,model['channel']] if stroke else p[:,2].astype(float)>.3
    channel=p[:,model['channel']].reshape(len(y),-1)
    active=channel.max(1).astype(float)>model['gate']
    idx=np.where((channel.astype(float)>model['floor'])&active[:,None])
    probs=describe(proc,hu,np.arange(len(y)),p,idx).ravel().astype(float)
    if not np.isfinite(probs).all():
        raise ValueError('Puntuación no válida')
    cuts=np.searchsorted(idx[0],np.arange(len(y)+1))
    baseline=[]
    curves=[]
    totals=[]
    for z,plane in enumerate(y):
        c=contributions(task,plane)
        totals.append(c[1:].sum(1))
        base=old[z].ravel()
        baseline.append([base.sum(),*c[:,base].sum(1)])
        sl=slice(cuts[z],cuts[z+1])
        step=np.searchsorted(grid,probs[sl])
        idxs=idx[1][sl]
        bins=np.array([np.bincount(step,weights=v,minlength=len(grid)+1) for v in
                       (None,*c[:,idxs])],dtype=np.int64)
        curves.append(bins[:,1:][:,::-1].cumsum(1)[:,::-1].T)
    areas,sub=np.array(totals).T
    ref=aggregate(areas,sub,np.array(baseline)[:,None,:],1)[0]
    return ref,np.stack([aggregate(areas,sub,np.array(curves),m) for m in minima])


def stats(arr):
    total,hits=arr[:,10:].sum(0)
    return dict(summary(arr[:,:10]),objetivo_pixeles=int(total),objetivo_recuperados=int(hits),
                cobertura_objetivo=round(float(hits/max(total,1)),5))


def passes(old,new):
    return (new['dice_global']>old['dice_global'] and
            new['dice_medio_positivos']>=old['dice_medio_positivos'] and
            new['cobertura_objetivo']>=old['cobertura_objetivo'] and
            new['con_interseccion']>=old['con_interseccion'] and
            new['cortes_negativos_alertados']<=old['cortes_negativos_alertados'] and
            new['negativas_alertadas']<=old['negativas_alertadas'])


def run(task,out,high,group):
    path=out/(task+'.json')
    model=json.loads(path.read_text())
    model['gate']=.3 if task=='sangre' else model['floor']
    if group=='val':
        grid,minima=GRID,MIN
    else:
        setting=json.loads((out/(task+'-val.json')).read_text())
        grid,minima=[setting['threshold']],[setting['minimum']]
    rows=[]
    with bridge(path) as proc:
        for i,(hu,p,y) in enumerate(data(group,task!='sangre',high),1):
            rows.append(series(task,model,proc,hu,p,y,grid,minima))
            if i%10==0: print(task,group,i,flush=True)
    old,curves=map(np.stack,zip(*rows))
    base=stats(old)
    options=[]
    for i,m in enumerate(minima):
        for j,t in enumerate(grid):
            c=curves[:,i,j]
            r=stats(c)
            quality=.4*r['dice_global']+.3*r['dice_medio_positivos']+.15*r['cobertura_objetivo']+.15*(r['precision'] or 0)
            options.append((passes(base,r),quality,m,float(t),r,c))
    valid,_,minimum,threshold,chosen,result=max(options,key=lambda row:row[:2])
    ci=paired_ci(np.stack((old[:,:10],result[:,:10]),axis=1))
    report=dict(gate=model['gate'],minimum=minimum,threshold=threshold,cumple=valid,
                original=base,contexto=chosen,ic95=ci)
    (out/(task+'-'+group+'.json')).write_text(json.dumps(report,indent=2)+'\n')
    print(task,group,report,flush=True)


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('task',choices=list(CONFIG))
    parser.add_argument('out',type=Path)
    parser.add_argument('high',type=Path)
    args=parser.parse_args()
    for group in ('val','test'):
        run(args.task,args.out,args.high,group)
