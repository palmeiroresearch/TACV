"""Segundo candidato anatómico. Solo investigación. Ejecutar en la carpeta privada."""
import argparse
import json
from pathlib import Path
import numpy as np
from scipy.ndimage import uniform_filter, maximum_filter
from sklearn.ensemble import HistGradientBoostingClassifier
from predecir import CONFIG,partition
from desviacion import fit,classify,masks
from desplazamiento import metrics,score
from evaluar import count,summary
from remoto import paired_ci,score as tree_score

OUT=Path('fase2')
BASE=CONFIG['anatomia']
BLOOD=.08


def load(group):
    folder,rows=partition(False)
    for key,row in rows.items():
        if row['split']!=group:
            continue
        with np.load(folder/(key+'.npz')) as rec:
            yield np.load(OUT/'anatomia'/(key+'.npy')),rec['image'],rec['labels'][:,2].astype(bool),row['shift']


def blood_inputs(p,hu,idx):
    # Región de interés fijada por la red original, sin usar la referencia manual.
    b=p[:,2]
    h=hu.astype(np.float32)
    cols=[b[idx],p[:,0][idx],p[:,1][idx],h[idx]]
    for size in [(1,3,3),(1,9,9),(3,5,5)]:
        local=uniform_filter(h,size)
        cols.extend([local[idx],(uniform_filter(h*h,size)[idx]-local[idx]**2).clip(0)**.5,
                     uniform_filter(b,size)[idx],maximum_filter(b,size)[idx]])
    return np.stack(cols,1).astype(np.float64)


def alignment(p,hu):
    # Estimar la línea de simetría del cráneo en cada corte a partir del borde óseo.
    # No interpretar el resultado en milímetros.
    vent,mid,blood=masks(p,BASE['thresholds'],False).transpose(1,0,2,3)
    x=np.arange(192)
    rows=[]
    for z,plane in enumerate(hu):
        bone=plane>=110
        l=bone.argmax(1)
        r=191-bone[:,::-1].argmax(1)
        y=np.flatnonzero(bone.any(1)&(r-l>70))
        if len(y)<50:
            continue
        centers=(l[y]+r[y])/2
        a,b=np.polyfit(y,centers,1)
        good=abs(centers-a*y-b)<4
        if good.sum()<40:
            continue
        a,b=np.polyfit(y[good],centers[good],1)
        if abs(a)>.55:
            continue
        axis=x[None,:]-a*x[:,None]-b
        # Franja central. Referenciar la curva a sus dos extremos reduce sesgo por rotación.
        my,mx=np.where(mid[z])
        if len(my)<50 or np.ptp(my)<65:
            continue
        d=axis[my,mx]
        center=(my>=np.percentile(my,30))&(my<=np.percentile(my,70))
        ends=(my<=np.percentile(my,15))|(my>=np.percentile(my,85))
        dmid=np.median(d[center])-np.median(d[ends])
        vv=axis[vent[z]]
        bb=axis[blood[z]]
        rows.append([z,dmid,len(vv),np.sign(vv).sum(),np.sign(bb).sum(),len(bb),np.sum(np.abs(bb)>30)])
    if len(rows)<3:
        return None
    z,d,nv,vside,bside,nb,peripheral=np.array(rows).T
    if (nv>=25).sum()<2:
        return None
    weight=10+np.minimum(nv,150)
    bias=np.average(d,weights=weight)
    v=vside.sum()/(nv.sum()+1)
    side=bside.sum()/(nb.sum()+100)
    return np.array([np.log1p(abs(bias)),np.log1p(abs(bside.sum())/len(rows)),
                     np.log1p(nb.sum()/len(rows)),np.log1p(peripheral.sum()/len(rows)),
                     abs(v),-v*side,-np.arcsinh(bias*side)])


def fit_model():
    rng=np.random.default_rng(94173)
    samples=[]
    patients=[]
    for p,hu,truth,shift in load('train'):
        features=alignment(p,hu)
        if features is not None:
            patients.append((features,shift))
        idx=np.where(p[:,2]>BLOOD)
        sel=rng.choice(len(idx[0]),min(4500,len(idx[0])),replace=False)
        loc=tuple(v[sel] for v in idx)
        samples.append((blood_inputs(p,hu,loc),truth[loc]))
    if len(samples)!=50:
        raise ValueError('Entrenamiento incompleto')
    x,y=map(np.concatenate,zip(*samples))
    classifier=HistGradientBoostingClassifier(max_iter=70,max_leaf_nodes=9,max_depth=4,
                        learning_rate=.06,l2_regularization=40,min_samples_leaf=200,
                        early_stopping=False,random_state=94173)
    classifier.fit(x,y)
    trees=[]
    for stage in classifier._predictors:
        tree=[]
        for n in stage[0].nodes:
            tree.append([float(n['value'])] if n['is_leaf'] else
                        [int(n['feature_idx']),float(n['num_threshold']),int(n['left']),int(n['right'])])
        trees.append(tree)
    model=dict(bias=float(classifier._baseline_prediction[0,0]),trees=trees)
    np.testing.assert_allclose(tree_score(model,x),classifier.predict_proba(x)[:,1],atol=1e-7,rtol=0)
    return dict(blood=model,shift=fit(*zip(*patients)),usable=len(patients))


def evaluate(model,group):
    grid=np.arange(10,91,2)/100 if group=='val' else [model['threshold']]
    prev,counts,binary=[],[],[]
    for p,hu,truth,shift in load(group):
        original=masks(p,BASE['thresholds'],False)
        old=classify(original,BASE['shift'])
        s=score(model['shift'],alignment(p,hu))
        binary.append((shift,old,None if s is None else s>=.5))
        prev.append(count(original[:,2],truth))
        idx=np.where(p[:,2]>BLOOD)
        prob=tree_score(model['blood'],blood_inputs(p,hu,idx))
        hit=truth[idx]
        z=idx[0]
        # Conteos solo sobre candidatos, con denominadores completos.
        positive=truth.any((1,2))
        total=truth.sum()
        values=[]
        for t in grid:
            keep=prob>t
            found=hit&keep
            marked=np.bincount(z[keep],minlength=len(truth))>0
            values.append([total,keep.sum(),found.sum(),len(truth),positive.sum(),len(np.unique(z[found])),
                           (~positive&marked).sum(),int(positive.any()),int(found.any()),
                           int(not positive.any() and marked.any())])
        counts.append(values)
    if len(prev)!={'val':10,'test':39}[group]:
        raise ValueError('Partición incompleta')
    prev=np.array(prev)
    ref=summary(prev)
    options=[]
    for t,c in zip(grid,np.array(counts).transpose(1,0,2)):
        m=summary(c)
        eligible=(m['cortes_negativos_alertados']<=ref['cortes_negativos_alertados'] and
                  m['cortes_localizados']>=ref['cortes_localizados'] and
                  not np.any((prev[:,8]>0)&(c[:,8]==0)) and
                  m['cobertura']>=ref['cobertura'] and (m['precision'] or 0)>=ref['precision'])
        quality=m['dice_medio_positivos']+m['dice_global']
        options.append((eligible,quality,float(t),m,c))
    ok,_,threshold,result,c=max(options,key=lambda item:item[:2])
    y,old,new=zip(*binary)
    return dict(threshold=threshold,admisible=bool(ok),sangre=dict(anterior=ref,candidato=result,
                ic95=paired_ci(np.stack((prev,c),axis=1))),desviacion=dict(anterior=metrics(y,old),candidato=metrics(y,new)))


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('stage',choices=['fit','test'])
    stage=parser.parse_args().stage
    path=OUT/'contexto.json'
    if stage=='fit':
        model=fit_model()
        val=evaluate(model,'val')
        model.update(threshold=val['threshold'],validacion=val)
        path.write_text(json.dumps(model,separators=(',',':'))+'\n')
        print(val)
    else:
        result=evaluate(json.loads(path.read_text()),'test')
        (OUT/'contexto-test.json').write_text(json.dumps(result,indent=2)+'\n')
        print(result)
