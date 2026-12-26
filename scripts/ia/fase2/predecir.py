"""Cache local de predicciones de la versión web, antes de aplicar umbrales."""
from pathlib import Path
import hashlib
import json
import sys
import time
import numpy as np

BASE=Path(__file__).resolve().parents[1]/'especialistas'
sys.path.insert(0,str(BASE))
CONFIG=json.loads((BASE/'registro.json').read_text())


def partition(stroke):
    folder=Path('ischemia' if stroke else 'prepared')
    data=json.loads((folder/'cases.json').read_text())
    subjects={}
    for key,row in data.items():
        who=key if stroke else key.split('_')[1]
        group='train' if row['split']=='extra' else row['split']
        if subjects.setdefault(who,group)!=group:
            raise ValueError('Solapamiento entre particiones')
    return folder,data


def load(name):
    from evaluar import load_model
    path=Path(name+'.pt')
    if hashlib.sha256(path.read_bytes()).hexdigest()!=CONFIG[name]['sha256']:
        raise ValueError('Pesos no registrados')
    return load_model(path)[0]


def cache(name,group):
    from anatomia import stack,predict
    folder,rows=partition(name=='infarto')
    net=load(name)
    out=Path('fase2')/name
    out.mkdir(exist_ok=True,parents=True)
    start=time.monotonic()
    n=0
    for key,row in rows.items():
        if row['split']!=group:
            continue
        file=out/(key+'.npy')
        if file.exists():
            continue
        with np.load(folder/(key+'.npz')) as rec:
            probs=predict(net,stack(rec['image'])).numpy()
        tmp=file.with_suffix('.tmp.npy')
        np.save(tmp,probs)
        tmp.replace(file)
        n+=1
        if n==1 or n%10==0:
            print(name,group,n,round(time.monotonic()-start,1),flush=True)


if __name__=='__main__':
    for job in sys.argv[1:]:
        cache(*job.split('/'))
