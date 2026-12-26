"""Especialista de patrón antiguo sobre las tres salidas congeladas de la red AISD."""
import argparse
import hashlib
import json
from pathlib import Path
import time
import numpy as np
from scipy.ndimage import uniform_filter,maximum_filter,label
from predecir import CONFIG,partition
from desviacion import masks
from evaluar import count,summary

OUT=Path('fase2')
BASE=CONFIG['infarto']['thresholds']
SEED=4731
FLOOR=.065
GRID=np.arange(2,99)/100
MIN_PIXELS=(1,8,24)


def candidate(p):
    return (p[:,2]>FLOOR) & (p[:,1]<=BASE[1])


def features(p,hu,z,idx):
    # idx contiene planos locales e índices de píxel de los candidatos.
    i,y,x=idx
    result=[]
    # Coordenadas en el cráneo y contexto de tres cortes. Sin identificadores.
    result.extend((z[i]/(len(hu)-1),np.abs(x-95.5),y))
    for c in range(3):
        result.append(p[i,c,y,x])
    result.append(p[i,2,y,x]-p[i,1,y,x])
    result.append(p[i,2,y,x]/(.02+p[i,0,y,x]))
    images=hu[z].astype(np.float64)
    prev=hu[(z-1).clip(0)].astype(np.float64)
    nxt=hu[(z+1).clip(max=len(hu)-1)].astype(np.float64)
    result.extend((images[idx],(prev[idx]+nxt[idx])/2,abs(prev[idx]-nxt[idx])))
    for width in (3,9,21):
        def avg(a):
            return uniform_filter(a,size=(1,width,width),mode='nearest',output=np.float64)
        local=avg(images)
        result.extend([local[idx],(avg(images*images)[idx]-local[idx]**2).clip(0)**.5,
                       local[i,y,191-x]-local[idx],avg((prev+nxt)*.5)[idx]-local[idx]])
        for c in range(3):
            result.append(avg(p[:,c])[idx])
        result.append(maximum_filter(p[:,2],size=(1,width,width),mode='nearest')[idx])
    return np.stack(result,axis=1).astype('float32')


def sampled(key):
    with np.load(OUT/'muestra'/(key+'.npz')) as sample, np.load(Path('ischemia')/(key+'.npz')) as rec:
        z,p=sample['ids'],sample['scores']
        raw=rec['raw'][z]
        idx=np.where(candidate(p)&(raw!=5))
        positive=raw[idx]==1
        rng=np.random.default_rng(int(hashlib.sha256(key.encode()).hexdigest()[:16],16))
        # Limitar la contribución de lesiones gigantes y conservar negativos difíciles.
        chosen=[]
        for group,limit in [(positive,450),(~positive,600)]:
            pool=np.flatnonzero(group)
            chosen.append(rng.choice(pool,min(len(pool),limit),replace=False))
        take=np.concatenate(chosen)
        return features(p,rec['image'],z,tuple(a[take] for a in idx)),positive[take]


def train():
    from sklearn.ensemble import HistGradientBoostingClassifier
    _,rows=partition(True)
    data=[sampled(k) for k,r in rows.items() if r['split']=='train']
    if len(data)!=301:
        raise ValueError('Entrenamiento incompleto')
    x,y=map(np.concatenate,zip(*data))
    model=HistGradientBoostingClassifier(max_iter=100,max_leaf_nodes=12,max_depth=5,
                    learning_rate=.065,l2_regularization=25,min_samples_leaf=120,
                    early_stopping=False,random_state=SEED)
    model.fit(x,y)
    # Árboles de decisión sin dependencias para el navegador, sin ejecutar pickle.
    trees=[]
    for stage in model._predictors:
        tree=[]
        for n in stage[0].nodes:
            if n['is_leaf']:
                tree.append([float(n['value'])])
            else:
                tree.append([int(n['feature_idx']),float(n['num_threshold']),int(n['left']),int(n['right'])])
        trees.append(tree)
    spec=dict(bias=float(model._baseline_prediction[0,0]),trees=trees,features=x.shape[1],
              samples=len(y),positive=int(y.sum()),floor=FLOOR,seed=SEED)
    np.testing.assert_allclose(score(spec,x),model.predict_proba(x)[:,1],atol=1e-7,rtol=0)
    print('Ajuste verificado',len(y),int(y.sum()),flush=True)
    return spec


def score(spec,x):
    logits=np.full(len(x),spec['bias'])
    for tree in spec['trees']:
        stack=[(0,np.arange(len(x)))]
        while stack:
            node,idx=stack.pop()
            if not len(idx):
                continue
            rule=tree[node]
            if len(rule)==1:
                logits[idx]+=rule[0]
            else:
                feature,threshold,left,right=rule
                take=x[idx,feature]<=threshold
                stack.extend(((left,idx[take]),(right,idx[~take])))
    return 1/(1+np.exp(-logits))


def studies(group,spec):
    folder,rows=partition(True)
    for key,row in rows.items():
        if row['split']!=group:
            continue
        p=np.load(OUT/'infarto'/(key+'.npy'))
        with np.load(folder/(key+'.npz')) as rec:
            raw=rec['raw']
            idx=np.where(candidate(p))
            x=features(p,rec['image'],np.arange(len(raw)),idx)
        scores=np.zeros(raw.shape,np.float32)
        scores[idx]=score(spec,x)
        base=masks(p,BASE,True)
        yield scores,base,raw


def remove_small(mask,minimum):
    if minimum<=1:
        return mask
    out=np.zeros_like(mask)
    for i in np.flatnonzero(mask.any((1,2))):
        cc,_=label(mask[i],np.ones((3,3),int))
        sizes=np.bincount(cc.ravel())
        sizes[0]=0
        out[i]=sizes[cc]>=minimum
    return out


def remote_count(mask,raw):
    return count(mask&(raw!=5),raw==1)


def tune(spec):
    # Trabajar por recuadro para no repetir el etiquetado de todo el fondo.
    totals=np.zeros((len(GRID),len(MIN_PIXELS),36,10),dtype=np.int64)
    baseline=[]
    for n,(scores,base,raw) in enumerate(studies('val',spec)):
        baseline.append(remote_count(base[:,2],raw))
        bounds=[]
        for plane in scores:
            yy,xx=np.where(plane>GRID[0])
            if len(yy):
                bounds.append((slice(yy.min(),yy.max()+1),slice(xx.min(),xx.max()+1)))
            else:
                bounds.append((slice(0,0),slice(0,0)))
        # Conteos exactos por componente y por corte, excluyendo la edad desconocida.
        truth=raw==1
        reference=truth.any((1,2))
        for j,t in enumerate(GRID):
            agg=np.zeros((len(MIN_PIXELS),len(raw),2),int)
            for i,box in enumerate(bounds):
                m=scores[i][box]>t
                if not m.any():
                    continue
                cc,_=label(m,np.ones((3,3),int))
                size=np.bincount(cc.ravel())
                size[0]=0
                valid=np.bincount(cc[raw[i][box]!=5],minlength=len(size))
                hit=np.bincount(cc[truth[i][box]],minlength=len(size))
                for k,minsize in enumerate(MIN_PIXELS):
                    keep=size>=minsize
                    agg[k,i]=valid[keep].sum(),hit[keep].sum()
            for k,(pred,hit) in enumerate(agg.transpose(0,2,1)):
                totals[j,k,n]=[truth.sum(),pred.sum(),hit.sum(),len(raw),reference.sum(),(hit>0).sum(),
                                (~reference & (pred>0)).sum(),reference.any(),hit.any(),not reference.any() and pred.any()]
    if len(baseline)!=36:
        raise ValueError('Validación incompleta')
    old=summary(np.array(baseline))
    choices=[]
    for j,t in enumerate(GRID):
        for k,m in enumerate(MIN_PIXELS):
            s=summary(totals[j,k])
            if (s['negativas_alertadas']<=old['negativas_alertadas'] and
                s['cortes_negativos_alertados']<=old['cortes_negativos_alertados']):
                quality=.6*s['dice_medio_positivos']+.4*s['dice_global']
                choices.append((quality,float(t),m,s))
    if not choices:
        raise ValueError('Ningún corte respeta el límite de falsas alarmas')
    _,t,m,best=max(choices,key=lambda v:v[0])
    return dict(threshold=t,minimum=m,anterior=old,candidato=best)


def paired_ci(counts):
    # Bootstrap emparejado por estudio. No se trata cada píxel como observación independiente.
    rng=np.random.default_rng(SEED)
    arr=np.asarray(counts)
    idx=rng.integers(0,len(arr),(4000,len(arr)))
    r,p,h=arr[idx,:,:3].transpose(3,0,1,2)
    glob=2*h.sum(1)/(r+p).sum(1).clip(1)
    avg=np.where(r>0,2*h/(r+p).clip(1),0).sum(1)/(r>0).sum(1).clip(1)
    return {name:np.quantile(values[:,1]-values[:,0],[.025,.975]).round(5).tolist()
            for name,values in [('delta_dice_global',glob),('delta_dice_medio_positivos',avg)]}


def compare(group,spec):
    remote,visible=[],[]
    for scores,base,raw in studies(group,spec):
        m=remove_small(scores>spec['threshold'],spec['minimum'])
        remote.append([remote_count(layer,raw) for layer in (base[:,2],m)])
        # La capa experimental no altera la unión original ni la capa aguda.
        visible.append([count(layer,np.isin(raw,[1,2,3,5])) for layer in (base[:,0],base[:,0]|m)])
    if len(remote)!={'val':36,'test':52,'audit':9}[group]:
        raise ValueError('Partición incompleta')
    def report(counts):
        a,b=np.array(counts).transpose(1,0,2)
        return dict(anterior=summary(a),candidato=summary(b),ic95=paired_ci(counts))
    return dict(remoto=report(remote),union_opcional=report(visible))


if __name__=='__main__':
    args=argparse.ArgumentParser()
    args.add_argument('stage',choices=['fit','test'])
    stage=args.parse_args().stage
    file=OUT/'remoto.json'
    if stage=='fit':
        spec=train()
        result=tune(spec)
        spec.update(threshold=result['threshold'],minimum=result['minimum'])
        check=compare('val',spec)
        for side in ['anterior','candidato']:
            assert check['remoto'][side]==result[side]
        file.write_text(json.dumps(spec,separators=(',',':'))+'\n')
        (OUT/'remoto-val.json').write_text(json.dumps(check,indent=2)+'\n')
        print(result)
    else:
        frozen=json.loads(file.read_text())
        result=compare('test',frozen)
        (OUT/'remoto-test.json').write_text(json.dumps(result,indent=2)+'\n')
        print(result)
