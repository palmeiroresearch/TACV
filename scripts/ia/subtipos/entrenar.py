"""Entrenamiento y prueba interna por sujeto. No modifica el visor ni el registro."""
import json
from pathlib import Path
import subprocess
import sys
import numpy as np
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.metrics import average_precision_score, roc_auc_score
from preparar_subtipos import HERE,partition

NAMES=['epidural','intraparenquimatosa','intraventricular','subaracnoidea','subdural']


def dataset(folder):
    _,rows=partition(False)
    records={'train':[],'val':[],'test':[]}
    for key,row in sorted(rows.items()):
        part=row['split']
        if part=='audit':
            continue
        path=folder/(key+'.npz')
        if not path.exists() and part=='train':
            continue
        with np.load(path) as f:
            x,y,ref=f['x'],f['y'],f['present']
        assert np.isfinite(x).all() and x.shape==(len(y),50) and y.shape[1]==5
        records['train' if part=='extra' else part].append((key.split('_')[1],x,y,ref))
    assert [len(group) for group in records.values()]==[138,10,39]
    return records


def export(clf,name):
    trees=[]
    for stage in clf._predictors:
        tree=[]
        for row in stage[0].nodes:
            if row['is_leaf']:
                tree.append([float(row['value'])])
            else:
                tree.append([int(row['feature_idx']),float(row['num_threshold']),
                             int(row['left']),int(row['right'])])
        trees.append(tree)
    return dict(name=name,bias=float(clf._baseline_prediction[0,0]),trees=trees)


def aggregate(group,pred):
    # Una fila por paciente. Los estudios sin propuestas reciben puntuación cero.
    result={}
    offset=0
    for patient,x,y,ref in group:
        values=pred[offset:offset+len(x)]
        offset+=len(x)
        best=values.max(axis=0,initial=0)
        matched=(values*y).max(axis=0,initial=0)
        row=np.stack([ref,best,matched,y.any(axis=0)])
        result[patient]=np.maximum(result.get(patient,0),row)
    assert offset==len(pred)
    return np.stack(list(result.values())).transpose(1,0,2)


def metrics(ref,score,matched,t):
    pos=ref>0
    hit=score>=t
    tp=int((pos&hit).sum())
    fp=int((~pos&hit).sum())
    fn=int((pos&~hit).sum())
    tn=int((~pos&~hit).sum())
    return dict(tp=tp,fp=fp,fn=fn,tn=tn,localizados=int((pos&(matched>=t)).sum()),
                sensibilidad=tp/max(1,tp+fn),vpp=tp/(tp+fp) if tp+fp else None,f1=2*tp/max(1,2*tp+fp+fn))


def report(group,scores,models,select=False):
    ref,score,matched,available=aggregate(group,scores)
    info=dict(series=len(group),pacientes=len(ref),componentes=len(scores),clases={})
    for i,m in enumerate(models):
        args=ref[:,i],score[:,i],matched[:,i]
        if select:
            # Una única selección en validación. En desempates, menos alertas.
            m['threshold']=max([.25,.35,.45,.55,.65,.75,.85],
                               key=lambda t:(metrics(*args,t)['f1'],t))
        res=metrics(*args,m['threshold'])
        res.update(con_propuesta=int(available[:,i].sum()),
                   umbral=m['threshold'],auc=roc_auc_score(*args[:2]),
                   ap=average_precision_score(*args[:2]))
        info['clases'][m['name']]=res
    return info


def run(folder,out):
    data=dataset(folder)
    out.mkdir(exist_ok=True)
    x=np.concatenate([r[1] for r in data['train']])
    y=np.concatenate([r[2] for r in data['train']])
    # Reducir el peso de pacientes con muchos componentes. Un mismo paciente
    # puede tener más de una serie, siempre dentro de la misma partición.
    ids=np.concatenate([np.repeat(r[0],len(r[1])) for r in data['train']])
    _,inverse,counts=np.unique(ids,return_inverse=True,return_counts=True)
    weights=1/np.sqrt(counts[inverse])
    weights/=weights.mean()
    train=dict(series=len(data['train']),pacientes=len(set(r[0] for r in data['train'])),
               componentes=len(x),positivos=y.sum(axis=0).tolist(),orden=NAMES,
               pacientes_con_propuesta=[len(set(ids[y[:,i]])) for i in range(5)])
    print(train,flush=True)
    all_x=np.concatenate([r[1] for group in data.values() for r in group])
    models,outputs=[],[]
    for i,name in enumerate(NAMES):
        assert 0<y[:,i].sum()<len(y)
        clf=HistGradientBoostingClassifier(max_iter=140,max_leaf_nodes=11,
            max_depth=5,min_samples_leaf=16,learning_rate=.06,l2_regularization=3,
            early_stopping=False,max_features=.8,random_state=1103+i)
        clf.fit(x,y[:,i],sample_weight=weights)
        models.append(export(clf,name))
        outputs.append(clf.predict_proba(all_x)[:,1])
    scores=np.stack(outputs,axis=1)
    nv=sum(len(r[1]) for r in data['val'])
    val=report(data['val'],scores[len(x):len(x)+nv],models,True)
    path=out/'subtipos.json'
    path.write_text(json.dumps(models,separators=(',',':'))+'\n')
    buf=subprocess.check_output(['node',HERE/'extraer.cjs',path],
        input=np.array([len(all_x)],'<u4').tobytes()+all_x.astype('<f4').tobytes())
    js=np.frombuffer(buf,'<f4').reshape(5,-1).T
    np.testing.assert_allclose(js,scores,rtol=0,atol=1e-7)
    cut=np.array([m['threshold'] for m in models])
    np.testing.assert_array_equal(js>=cut,scores>=cut)
    test=report(data['test'],js[len(x)+nv:],models)
    checks=dict(componentes=len(js),error_maximo=float(np.abs(js-scores).max()),
                decisiones_distintas=int(((js>=cut)!=(scores>=cut)).sum()))
    res=dict(entrenamiento=train,validacion=val,prueba=test,comparacion_js=checks)
    (out/'resultados.json').write_text(json.dumps(res,indent=2,allow_nan=False)+'\n')
    print(checks)
    for name,r in test['clases'].items():
        print(name,r['tp'],r['fp'],r['fn'],r['tn'],r['localizados'])


if __name__=='__main__':
    run(*map(Path,sys.argv[1:]))
