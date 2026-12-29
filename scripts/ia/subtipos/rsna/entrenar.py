"""Clasificación multilabel de cortes RSNA, umbrales por paciente en validación."""
import json,sys
from pathlib import Path
import lightgbm as lgb
import numpy as np
from sklearn.metrics import roc_auc_score,average_precision_score

CLASSES=['epidural','intraparenquimatosa','intraventricular','subaracnoidea','subdural']

def load(base):
    groups={p:[] for p in ('train','val','test')}
    seen=set()
    for r in json.loads((base/'selected').read_text()):
        key=r['patient']
        assert key not in seen
        seen.add(key)
        with np.load(base/'features'/(key+'.npz')) as f:
            x=f['x']
        y=np.array([i[2:] for i in r['rows']],dtype=np.uint8)
        n=len(x)
        assert x.shape==(len(y),147) and np.isfinite(x).all()
        # Vecinos en ambos sentidos sin suponer un orden anatómico.
        a=x[np.maximum(np.arange(n)-1,0)]
        b=x[np.minimum(np.arange(n)+1,n-1)]
        inputs=np.column_stack([x,(a+b)/2,np.abs(a-b)[:,[0,17,34,51,52,53,54,60,83,84,85,86,115,116,117,118]]])
        groups[r['part']].append((inputs,y))
    assert [len(v) for v in groups.values()]==[918,120,150]
    return {part:(np.concatenate([x for x,y in items]),np.concatenate([y for x,y in items]),
                  np.array([len(x) for x,y in items])) for part,items in groups.items()}

def study(a,lengths):
    return np.maximum.reduceat(a,np.cumsum(np.r_[0,lengths[:-1]]))

def report(score,y,lens,cut=None):
    target=study(y,lens).astype(bool)
    pred=study(score,lens)
    def counts(t):
        hit=pred>=t
        return int((hit&target).sum()),int((hit&~target).sum()),int((~hit&target).sum()),int((~hit&~target).sum())
    def f1(t):
        tp,fp,fn,_=counts(t)
        return 2*tp/max(1,2*tp+fp+fn)
    if cut is None:
        cut=max(np.arange(5,96)/100,key=lambda t:(f1(t),t))
    tp,fp,fn,tn=counts(cut)
    paired=int(study((score>=cut)&(y>0),lens).sum())
    return dict(umbral=float(cut),tp=tp,fp=fp,fn=fn,tn=tn,
                corte_coincidente=paired,sensibilidad=tp/(tp+fn),vpp=tp/(tp+fp) if tp+fp else None,
                f1=f1(cut),auc=roc_auc_score(target,pred),ap=average_precision_score(target,pred),
                ap_corte=average_precision_score(y,score))

def pack(node):
    if 'leaf_value' in node:return node['leaf_value']
    assert node['decision_type']=='<='
    return [node['split_feature'],node['threshold'],pack(node['left_child']),pack(node['right_child'])]

def run(base):
    data=load(base)
    out=base/'model'
    out.mkdir(exist_ok=True)
    x,y,n=data['train']
    weights=np.repeat(1/np.sqrt(n),n)
    weights/=weights.mean()
    counts={part:dict(pacientes=len(lengths),cortes=len(cases),positivos=study(cases,lengths).sum(0).tolist())
            for part,(_,cases,lengths) in data.items()}
    print(counts,flush=True)
    result=dict(orden=CLASSES,muestra=counts,val={},test={})
    for j,name in enumerate(CLASSES):
        cfg=dict(objective='binary',metric='average_precision',boosting='gbdt',num_leaves=20,
                 learning_rate=.048,lambda_l2=8,min_data_in_leaf=48,feature_fraction=.65,
                 bagging_fraction=.85,bagging_freq=1,max_bin=63,seed=611+j,
                 deterministic=True,force_col_wise=True,num_threads=2,verbosity=-1)
        train=lgb.Dataset(x,label=y[:,j],weight=weights)
        valid=lgb.Dataset(data['val'][0],label=data['val'][1][:,j],reference=train)
        clf=lgb.train(cfg,train,num_boost_round=230,valid_sets=[valid],
                      callbacks=[lgb.early_stopping(32,verbose=False)])
        cut=None
        for part in ('val','test'):
            test,labels,lens=data[part]
            scores=clf.predict(test,num_threads=2)
            info=report(scores,labels[:,j],lens,cut)
            result[part][name]=info
            cut=info['umbral']
            np.save(out/(part+str(j)+'.npy'),scores)
        trees=[pack(t['tree_structure']) for t in clf.dump_model()['tree_info']]
        spec=dict(name=name,threshold=cut,trees=trees)
        (out/(name+'.json')).write_text(json.dumps(spec,separators=(',',':'),allow_nan=False)+'\n')
        print(name,len(trees),info['tp'],info['fp'],info['fn'],info['corte_coincidente'],flush=True)
    (out/'resultados.json').write_text(json.dumps(result,indent=2,allow_nan=False)+'\n')

if __name__=='__main__':
    run(Path(sys.argv[1]))
