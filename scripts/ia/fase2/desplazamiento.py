"""Desviación binaria exploratoria. Validación separada por sujeto."""
import argparse
import json
from pathlib import Path
import numpy as np
from predecir import CONFIG,partition
from desviacion import classify,fit,masks

OLD=CONFIG['anatomia']
ROOT=Path('fase2/anatomia')


def geometry(labels):
    # Eje de referencia estimado en los dos extremos de la hoz de cada corte.
    # Se conservan los signos para exigir concordancia entre cortes y hemisferios.
    samples=[]
    for z,(vent,mid,blood) in enumerate(labels):
        rows=np.flatnonzero(mid.any(1))
        if len(rows)<60 or np.ptp(rows)<85:
            continue
        x=np.array([np.median(np.flatnonzero(mid[y])) for y in rows])
        n=max(6,len(rows)//8)
        y1,y2=np.median(rows[:n]),np.median(rows[-n:])
        x1,x2=np.median(x[:n]),np.median(x[-n:])
        a=(x2-x1)/(y2-y1)
        b=x1-a*y1
        if abs(a)>.55:
            continue
        region=(rows>y1+.20*(y2-y1)) & (rows<y2-.20*(y2-y1))
        if region.sum()<20:
            continue
        residual=x[region]-a*rows[region]-b
        # Estimación central robusta frente a islotes de segmentación.
        deflection=np.median(residual)
        vy,vx=np.where(vent)
        bias=vx-vy*a-b
        by,bx=np.where(blood)
        side=np.sign(bx-a*by-b).sum()
        samples.append((z,deflection,len(vx),np.sum(np.sign(bias)),side,len(bx)))
    if len(samples)<4:
        return None
    z,curve,volume,balance,side,total=np.array(samples).T
    # Promedios locales sobre cortes vecinos físicos, sin interpolar huecos.
    band=np.abs(z[:,None]-z)<=1
    smooth=(band@curve)/band.sum(1)
    if (volume>=32).sum()<2:
        return None
    peak=np.percentile(np.abs(smooth),85)
    center=np.average(smooth,weights=np.minimum(volume,200)+10)
    asym=balance.sum()/volume.sum()
    laterality=side.sum()/(total.sum()+100)
    return np.array([np.log1p(peak),np.log1p(abs(center)),
                     -np.arcsinh(center*laterality), abs(asym), -asym*laterality,
                     np.log1p(abs(side.sum())/len(samples)),
                     np.log1p(total.sum()/len(samples))])


def rows_for(group,truth=False):
    folder,rows=partition(False)
    out=[]
    if truth and group!='train':
        raise ValueError('Las máscaras manuales solo sirven para el control de entrenamiento')
    for key,row in rows.items():
        if row['split']!=group:
            continue
        if truth:
            with np.load(folder/(key+'.npz')) as data:
                m=data['labels'].astype(bool)
        else:
            m=masks(np.load(ROOT/(key+'.npy')),OLD['thresholds'],False)
        out.append((key.split('_')[1],geometry(m),row['shift'],classify(m,OLD['shift'])))
    return out


def score(model,x):
    if x is None:
        return None
    w=model['weights']
    logit=((x-model['center'])/model['scale'])@w[1:]+w[0]
    return float(1/(1+np.exp(-logit)))


def metrics(y,p):
    bins=dict(tp=0,fn=0,fp=0,tn=0,omit_positive=0,omit_negative=0)
    for truth,flag in zip(y,p,strict=True):
        if flag is None:
            bins['omit_positive' if truth else 'omit_negative']+=1
        else:
            bins[('t' if truth==flag else 'f')+('p' if flag else 'n')]+=1
    return bins


def train(rows):
    x,y=zip(*[(x,y) for _,x,y,_ in rows if x is not None])
    return fit(x,y)


def evaluate(rows,model=None):
    p=[]
    for patient,x,_,_ in rows:
        # Solo el clasificador se vuelve a ajustar en cada pliegue.
        fitted=model or train([s for s in rows if s[0]!=patient])
        value=score(fitted,x)
        p.append(None if value is None else value>=fitted['threshold'])
    _,_,y,old=zip(*rows)
    return dict(anterior=metrics(y,old),candidato=metrics(y,p))


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('stage',choices=['control','fit','test'])
    stage=parser.parse_args().stage
    file=Path('fase2/shift.json')
    if stage=='control':
        print(evaluate(rows_for('train',truth=True))['candidato'])
    elif stage=='fit':
        rows=rows_for('train')
        model=train(rows)
        report=dict(coeficientes=model,entrenamiento_exclusion_por_sujeto=evaluate(rows),
                    validacion=evaluate(rows_for('val'),model))
        file.write_text(json.dumps(report,indent=2)+'\n')
        print(report)
    else:
        model=json.loads(file.read_text())['coeficientes']
        report=evaluate(rows_for('test'),model)
        Path('fase2/shift-test.json').write_text(json.dumps(report,indent=2)+'\n')
        print(report)
