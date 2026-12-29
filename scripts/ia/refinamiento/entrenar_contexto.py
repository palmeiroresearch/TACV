"""Segunda etapa para tres objetivos. Los datos, cachés y predicciones son locales."""
import argparse
from contextlib import contextmanager
import hashlib
import json
from pathlib import Path
import subprocess
import time
import numpy as np
from predecir import partition

# (canal, mínimo para procesar, máximo por clase y serie)
CONFIG={'sangre':(2,.04,1600),'agudo':(1,.105,1000),'antiguo':(2,.055,750)}
HERE=Path(__file__).resolve().parent


@contextmanager
def bridge(model=None):
    proc=subprocess.Popen(['node',HERE/'descriptores.cjs',*([model] if model else [])],stdin=subprocess.PIPE,stdout=subprocess.PIPE)
    proc.cols=1 if model else 50
    try:
        yield proc
        proc.stdin.write(bytes(12))
        proc.stdin.close()
        if proc.wait()!=0:
            raise RuntimeError('Proceso de descriptores interrumpido')
    finally:
        if proc.poll() is None:
            proc.kill()
            proc.wait()
        proc.stdout.close()


def describe(proc,hu,ids,p,idx):
    # Los índices se agrupan por plano para acotar la memoria del worker.
    z,flat=idx
    planes,cuts=np.unique(z,return_index=True)
    if not len(planes):
        return np.empty((0,proc.cols),np.float32)
    assert (np.diff(z)>=0).all() and np.isfinite(p).all()
    write=proc.stdin.write
    write(np.array([hu.shape[-1],len(hu),len(planes)],'<u4').tobytes())
    write(hu.astype('<i2',copy=False).tobytes())
    x=[]
    for plane,begin,end in zip(planes,cuts,[*cuts[1:],len(z)]):
        write(np.array([ids[plane],end-begin],'<u4').tobytes())
        write(p[plane].astype('<f4',copy=False).tobytes())
        write(flat[begin:end].astype('<u4').tobytes())
        proc.stdin.flush()
        count=(end-begin)*proc.cols
        buf=proc.stdout.read(4*count)
        if len(buf)!=4*count:
            raise ValueError('Datos incompletos')
        x.append(np.frombuffer(buf,'<f4').reshape(-1,proc.cols))
    return np.concatenate(x)


def training_series(key,group,stroke,out,high):
    if stroke:
        with np.load(high/'datos'/(key+'.npz')) as f:
            hu,truth=f['hu'],f['raw']
        cache=out/'muestra'
    else:
        with np.load(Path('prepared')/(key+'.npz')) as f:
            hu,truth=f['image'],f['labels'][:,2]
        if group=='train':
            p=np.load(Path('fase2/anatomia')/(key+'.npy'))
            return hu,truth,np.arange(len(hu)),p
        cache=out/'extra'
    with np.load(cache/(key+'.npz')) as f:
        return hu,truth,f['ids'],f['scores']


def sample(proc,task,key,hu,truth,ids,p):
    ch,floor,limit=CONFIG[task]
    raw=truth[ids].reshape(len(ids),-1)
    positive=np.isin(raw,[2,3]) if task=='agudo' else raw==1
    available=(p[:,ch].reshape(len(ids),-1)>floor)&(raw!=5)
    rng=np.random.default_rng(int(hashlib.sha256((task+key).encode()).hexdigest()[:16],16))
    # Muestreo por paciente, con refuerzo de las áreas pequeñas y del patrón borroso.
    take=[]
    for target in (positive,~positive):
        voxel=np.flatnonzero(available&target)
        if len(voxel)>limit:
            z=voxel//raw.shape[1]
            w=1/np.sqrt((available&target).sum(1)[z])
            if task=='agudo':
                w*=np.where(raw.ravel()[voxel]==3,2.,1.)
            voxel=rng.choice(voxel,limit,replace=False,p=w/w.sum())
        take.append(voxel)
    idx=np.unravel_index(np.sort(np.concatenate(take)),raw.shape)
    return describe(proc,hu,ids,p,idx),positive[idx]


def extract(stroke,out,high):
    folder,rows=partition(stroke)
    tasks=['agudo','antiguo'] if stroke else ['sangre']
    keys=[k for k,r in rows.items() if r['split'] in ('train','extra')]
    assert len(keys)==(301 if stroke else 139)
    dest=out/('x-alta' if stroke else 'x-sangre')
    dest.mkdir(parents=True,exist_ok=True)
    with bridge() as proc:
        for i,key in enumerate(sorted(keys,key=lambda k:rows[k]['split']=='extra'),1):
            path=dest/(key+'.npz')
            if path.exists():
                continue
            data=training_series(key,rows[key]['split'],stroke,out,high)
            values={}
            for task in tasks:
                x,y=sample(proc,task,key,*data)
                values[task]=x
                values[task+'_y']=y
            tmp=path.with_suffix('.tmp.npz')
            np.savez(tmp,**values)
            tmp.replace(path)
            if i==1 or i%25==0:
                print('Descriptores',i,flush=True)
    return [dest/(k+'.npz') for k in keys]


def fit(task,paths,out):
    from sklearn.ensemble import HistGradientBoostingClassifier
    from remoto import score
    inputs=[]
    for path in paths:
        with np.load(path) as f:
            inputs.append((f[task],f[task+'_y']))
    x,y=map(np.concatenate,zip(*inputs))
    del inputs
    assert np.isfinite(x).all() and x.shape==(len(y),50)
    print('Ajustando',task,len(y),int(y.sum()),flush=True)
    clf=HistGradientBoostingClassifier(max_iter=135,max_leaf_nodes=13,max_depth=5,
        max_features=.82,learning_rate=.055,l2_regularization=45,min_samples_leaf=160,
        early_stopping=False,random_state=8127)
    clf.fit(x,y)
    trees=[]
    for stage in clf._predictors:
        tree=[]
        for n in stage[0].nodes:
            if n['is_leaf']:
                tree.append([float(n['value'])])
            else:
                tree.append([int(n['feature_idx']),float(n['num_threshold']),int(n['left']),int(n['right'])])
        trees.append(tree)
    ch,floor,_=CONFIG[task]
    spec=dict(bias=float(clf._baseline_prediction[0,0]),trees=trees,channel=ch,floor=floor,
              samples=len(y),positive=int(y.sum()),series=len(paths))
    # Comparar con la representación sin scikit-learn que se carga en el visor.
    ref=x[::7].astype(np.float64)
    np.testing.assert_allclose(score(spec,ref),clf.predict_proba(ref)[:,1],atol=1e-12,rtol=0)
    (out/(task+'.json')).write_text(json.dumps(spec,separators=(',',':'))+'\n')
    print('Ajustado y verificado',task,flush=True)


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('mode',choices=['sangre','alta'])
    parser.add_argument('out',type=Path)
    parser.add_argument('high',type=Path)
    args=parser.parse_args()
    stroke=args.mode=='alta'
    paths=extract(stroke,args.out,args.high)
    for task in (['agudo','antiguo'] if stroke else ['sangre']):
        fit(task,paths,args.out)
