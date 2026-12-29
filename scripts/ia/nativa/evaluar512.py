"""Comparación a 512 en series de validación completas. No modifica los umbrales."""
import numpy as np
import torch
from torch.nn import functional as F
from lotes import studies,batch
from red import N,NAMES,THRESHOLDS,targets


def thresholds(task,p):
    cut=p.new_tensor(THRESHOLDS[task]+[.5]*(p.shape[1]-3))[None,:,None,None]
    hit=p>cut
    if task=='infarto':
        overlap=hit[:,1]&hit[:,2]
        hit[:,1:]&=~overlap[:,None]
        hit[:,0]|=hit[:,1]|hit[:,2]
    return hit


def density(x):
    # Comparador exploratorio, nunca se aplica al PNG de AISD.
    # La reflexión alrededor de la columna central no es registro anatómico.
    cur=x[:,1:2]
    m=F.avg_pool2d(cur.clamp(0,100),5,1,2)
    mirror=F.avg_pool2d(x[:,3:4].clamp(0,100),5,1,2)
    bone=F.max_pool2d(cur,7,1,3)>110
    return (cur>=45)&(cur<=95)&(m>=46)&(m-mirror>=8)&~bone


def counts(pred,ref,mask):
    pred=pred&mask
    ref=ref&mask
    area=ref.sum((2,3))
    size=pred.sum((2,3))
    intersection=(pred&ref).sum((2,3))
    small=(area>0)&(area<=900)
    return torch.stack([area,size,intersection,((area==0)&(size>0)),area==0,
                        (area>0)&(intersection>0),area>0,area*small,intersection*small],2).sum(0).cpu().numpy()


def summarize(count,names):
    result={}
    for i,k in enumerate(names):
        rows=np.stack(count)[:,i]
        a,p,h,fp,neg,hit,pos,small,hs=map(int,rows.sum(0))
        positives=rows[:,0]>0
        dice=2*rows[:,2]/(rows[:,0]+rows[:,1]).clip(1)
        result[k]=dict(dice_global=2*h/max(a+p,1),
                       dice_serie=float(dice[positives].mean()) if positives.any() else None,
                       cobertura=h/max(a,1),precision=h/max(p,1),cortes_con_marca_sin_referencia=fp,
                       cortes_negativos=neg,cortes_positivos=pos,cortes_con_interseccion=hit,
                       series_positivas=int(positives.sum()),series_negativas_alertadas=int(((rows[:,1]>0)&~positives).sum()),
                       cobertura_pequenos=hs/small if small else None)
    return result


def quality(stats,task):
    def term(d):
        return (.35*d['dice_global']+.35*(d['dice_serie'] or 0)+.20*d['precision']+
                .10*(d['cobertura_pequenos'] or 0)-.3*d['cortes_con_marca_sin_referencia']/max(d['cortes_negativos'],1))
    weights=[.15,.05,.80] if task=='sangre' else [.30,.40,.30]
    return sum(term(stats[k])*w for k,w in zip(NAMES[task],weights))


@torch.inference_mode()
def evaluate(out,task,device,models):
    stroke=task=='infarto'
    cases=studies(out,task,'val')
    names=NAMES[task]
    for net in models.values():net.eval()
    totals={k:[] for k in ['base',*models]}
    if not stroke:totals['uh']=[]
    for no,case in enumerate(cases):
        total={k:0 for k in totals}
        for start in range(0,len(case.ids),4):
            batch_ids=range(start,min(len(case.ids),start+4))
            x,p,raw=batch([case.item(j) for j in batch_ids],stroke,device,N)
            y,mask=targets(raw,stroke)
            # Proyección al tamaño original por vecino más próximo como en el visor.
            source=torch.from_numpy(case.p[start:start+len(x)]).to(device).float()
            axis=torch.round(torch.arange(N,device=device,dtype=torch.float64)*(source.shape[-1]-1)/(N-1)).long()
            pred=thresholds(task,source[:,:,axis][:,:,:,axis])
            total['base']+=counts(pred,y[:,:3],mask[:,:3])
            if not stroke:total['uh']+=counts(density(x),y[:,2:3],mask[:,2:3])
            for k,model in models.items():
                probs=model(x,p).sigmoid()
                if not torch.isfinite(probs).all():raise ValueError('Salida no finita')
                total[k]+=counts(thresholds(task,probs),y,mask)
        for k in totals:totals[k].append(total[k])
        if (no+1)%5==0:print('Validación',task,no+1,len(cases),flush=True)
    return {k:summarize(v,names[:3] if k=='base' else ['sangre'] if k=='uh' else names)
            for k,v in totals.items()}
