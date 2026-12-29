"""Clasificador de señal aguda en proyecciones bilaterales, sin etiquetas ASPECTS de lectores."""
from pathlib import Path
import json,sys
import numpy as np
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.metrics import roc_auc_score,average_precision_score

cache,out=map(Path,sys.argv[1:])
rows=json.loads(Path('ischemia/cases.json').read_text())


def describe(hu,p,idx):
    v=hu[idx]
    v=v[(v>=0)&(v<=60)].astype(float)
    if not len(v): return None
    a,b,c=p[:,idx].astype(float)
    return [v.mean(),v.std(),(v<=25).mean(),(v<=32).mean(),len(v)/idx.sum(),
            a.mean(),b.mean(),c.mean(),b.max(),(b>.2).mean(),(b>.45).mean(),(b>.75).mean()]


def data(group):
    features=[]
    truth=[]
    groups=[]
    failed=0
    for i,key in enumerate(k for k,r in rows.items() if r['split']==group):
        with np.load(cache/(key+'.npz')) as f:
            if not len(f['ids']):
                failed+=1
                continue
            for hu,p,raw,m in zip(f['hu'],f['p'],f['raw'],f['maps']):
                for j in np.unique(m):
                    if not j: continue
                    idx=m==j
                    a=describe(hu,p,idx)
                    b=describe(hu,p,m==((int(j)-1+10)%20+1))
                    known=idx&(raw!=5)
                    if not a or not b or min(a[4],b[4])<.55 or known.sum()<.8*idx.sum(): continue
                    truth.append(np.isin(raw[known],[2,3]).mean()>=.10)
                    features.append(a+b+[u-v for u,v in zip(a,b)]+[(j-1)%10])
                    groups.append(i)
    print(group,'sin pareja de cortes',failed,'regiones',len(truth),'positivas',sum(truth),flush=True)
    return np.array(features),np.array(truth),np.array(groups),failed


def metrics(y,p,group):
    tp=int((y&p).sum())
    fp=int((~y&p).sum())
    fn=int((y&~p).sum())
    tn=int((~y&~p).sum())
    return dict(tp=tp,fp=fp,fn=fn,tn=tn,sens=tp/max(1,tp+fn),spec=tn/max(1,tn+fp),
                ppv=tp/max(1,tp+fp),f1=2*tp/max(1,2*tp+fp+fn),series_alertadas=len(np.unique(group[p])))


def report(x,y,groups,failed,prob,cut):
    return dict(series=len(np.unique(groups)),sin_pareja=failed,regiones=len(y),positivas=int(y.sum()),
                auc=roc_auc_score(y,prob),ap=average_precision_score(y,prob),
                referencia=metrics(y,x[:,10]>=.10,groups),modelo=metrics(y,prob>cut,groups))


def serialize(clf):
    trees=[]
    for stage in clf._predictors:
        tree=[]
        for n in stage[0].nodes:
            if n['is_leaf']:
                tree.append([float(n['value'])])
            else:
                tree.append([int(n['feature_idx']),float(n['num_threshold']),int(n['left']),int(n['right'])])
        trees.append(tree)
    return dict(bias=float(clf._baseline_prediction[0,0]),trees=trees)


x,y,g,f=data('train')
val=data('val')
options=[]
for leaves,steps in [(5,65),(9,95),(13,120)]:
    clf=HistGradientBoostingClassifier(max_iter=steps,max_leaf_nodes=leaves,max_depth=4,
        learning_rate=.065,min_samples_leaf=24,l2_regularization=8,early_stopping=False,random_state=814)
    clf.fit(x,y)
    prob=clf.predict_proba(val[0])[:,1]
    for cut in np.arange(.05,.91,.025):
        r=metrics(val[1],prob>cut,val[2])
        options.append((r['spec']>=.90,r['f1'],float(cut),clf))
_,_,cut,clf=max(options,key=lambda v:v[:3])
model=dict(**serialize(clf),cut=cut)
(out/'regional.json').write_text(json.dumps(model,separators=(',',':'))+'\n')
results={'entrenamiento':dict(series=len(np.unique(g)),sin_pareja=f,regiones=len(y),positivas=int(y.sum()))}
for name,sample in [('validacion',val),('prueba',data('test'))]:
    prob=clf.predict_proba(sample[0])[:,1]
    results[name]=report(*sample,prob,cut)
    np.savez(out/(name+'.npz'),x=sample[0],prob=prob)
    print(name,results[name],flush=True)
(out/'resultados.json').write_text(json.dumps(results,indent=2)+'\n')
