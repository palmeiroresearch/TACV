"""Freeze segmentation cutoffs on validation, then evaluate each holdout once."""
import argparse
import hashlib
import json
from pathlib import Path

import numpy as np
import torch
from anatomia import Anatomy, predict, stack
from desviacion import features,fit,classify,masks


def load_model(path):
    state=torch.load(path,map_location='cpu',weights_only=True)
    net=Anatomy().to(memory_format=torch.channels_last)
    net.load_state_dict(state['weights'])
    return net.eval(),state['epoch']


def cases(net,folder,rows,group,stroke):
    for key,row in rows.items():
        if row['split']!=group:
            continue
        with np.load(folder/(key+'.npz')) as rec:
            probs=predict(net,stack(rec['image'])).numpy()
            if stroke:
                raw=rec['raw']
                y=np.stack([np.isin(raw,[1,2,3,5]),np.isin(raw,[2,3]),raw==1],1)
                unspecified=raw==5
            else:
                y=rec['labels'].astype(bool)
                unspecified=None
            yield key,row,probs,y,unspecified


def count(p,y):
    hit=p&y
    a,b=y.any((1,2)),p.any((1,2))
    return np.array([y.sum(),p.sum(),hit.sum(),len(a),a.sum(),hit.any((1,2)).sum(),
                     (~a&b).sum(),int(a.any()),int(hit.any()),int(not a.any() and b.any())],np.int64)


def summary(counts):
    r,p,h,n,pos,loc,false,affected,located,alerts=counts.sum(0).tolist()
    ind=counts[counts[:,0]>0]
    return dict(dice_global=round(2*h/(r+p),5) if r+p else None,
                dice_medio_positivos=round(float(np.mean(2*ind[:,2]/(ind[:,0]+ind[:,1]))),5) if len(ind) else None,
                cobertura=round(h/r,5) if r else None, precision=round(h/p,5) if p else None,
                series=len(counts),positivas=affected,con_interseccion=located,negativas_alertadas=alerts,
                cortes=n,cortes_positivos=pos,cortes_localizados=loc,cortes_negativos_alertados=false)


def run(stroke):
    folder=Path('ischemia' if stroke else 'prepared')
    name='infarto' if stroke else 'anatomia'
    model=Path(name+'.pt')
    net,epoch=load_model(model)
    rows=json.loads((folder/'cases.json').read_text())
    classes=['infarto_visible','agudo','remoto'] if stroke else ['ventriculos','linea_media','sangre']
    splits={s:{k.split('_')[1] if '_' in k else k for k,v in rows.items() if v['split']==s}
            for s in ['train','extra','val','test','audit']}
    if any(splits[s]&splits[t] for s in splits for t in splits if s!=t):
        raise ValueError('Solapamiento entre pacientes')
    if len(splits['test'])!=(52 if stroke else 39):
        raise ValueError('Prueba incompleta')
    grid=np.arange(3,8)/10
    totals=np.zeros((len(grid),3,3),np.int64)
    for _,_,probs,ref,unknown in cases(net,folder,rows,'val',stroke):
        for i,t in enumerate(grid):
            p=probs>t
            if stroke:
                p[:,1:]&=~unknown[:,None]
            for j in range(3):
                totals[i,j]+=count(p[:,j],ref[:,j])[:3]
    dices=2*totals[:,:,2]/totals[:,:,:2].sum(2).clip(1)
    thresholds=grid[dices.argmax(0)].tolist()
    manifest=dict(sha256=hashlib.sha256(model.read_bytes()).hexdigest(),epoch=epoch,
                  classes=classes,thresholds=thresholds)
    print('Validación',thresholds,dices.max(0),flush=True)
    if not stroke:
        x,y=[],[]
        for _,row,probs,_,_ in cases(net,folder,rows,'train',False):
            v=features(masks(probs,thresholds,False))
            if v is not None:
                x.append(v)
                y.append(row['shift'])
        manifest['shift']=fit(x,y)
        manifest['shift']['fit_cases']=len(x)
        print('Desviación',len(x),sum(y),flush=True)
    Path(name+'.json').write_text(json.dumps(manifest,indent=2)+'\n')
    report={}
    for group in ('test','audit'):
        counts,shift=[],{'tp':0,'fp':0,'tn':0,'fn':0,'omit_positive':0,'omit_negative':0}
        for key,row,probs,ref,unknown in cases(net,folder,rows,group,stroke):
            pred=masks(probs,thresholds,stroke)
            if stroke:
                pred[:,1:]&=~unknown[:,None]
            else:
                flag=classify(pred,manifest['shift'])
                actual=row['shift']
                if flag is None:
                    shift['omit_positive' if actual else 'omit_negative']+=1
                else:
                    shift[('t' if flag==actual else 'f')+('p' if flag else 'n')]+=1
            counts.append([count(pred[:,i],ref[:,i]) for i in range(3)])
        if not counts:
            continue
        report[group]={k:summary(np.array(counts)[:,i]) for i,k in enumerate(classes)}
        if not stroke:
            report[group]['desviacion']=shift
        print(group,report[group],flush=True)
    Path(name+'-resultados.json').write_text(json.dumps(report,indent=2)+'\n')


if __name__=='__main__':
    args=argparse.ArgumentParser()
    args.add_argument('--infarto',action='store_true')
    run(args.parse_args().infarto)
