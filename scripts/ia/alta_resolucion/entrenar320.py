"""Ajuste de la red AISD a resolución superior. Trabajar fuera del repo."""
import copy,fcntl,hashlib,json,math,os,sys,time
from pathlib import Path
import numpy as np
import torch
from torch.nn import functional as F
from datos import N,partition
from anatomia import Anatomy,normalize
from entrenar import augment
from desviacion import masks
from evaluar import count,summary

OUT=Path(sys.argv[1]).resolve()
STEPS=96
EPOCHS=18
TOTAL=STEPS*EPOCHS
SEED=94173
BUDGET=3.65*3600
OLD=json.loads((Path(__file__).resolve().parents[1]/'especialistas/registro.json').read_text())['infarto']


def save(obj,path):
    tmp=path.with_suffix('.tmp')
    torch.save(obj,tmp)
    os.replace(tmp,path)


def load_data(split):
    parts=[(k,row['depth']) for k,row in partition() if row['split']==split]
    size=sum(d for k,d in parts)
    x=torch.empty((size,N,N),dtype=torch.int8)
    y=torch.empty_like(x,dtype=torch.uint8)
    indices=[]
    ranges=[]
    start=0
    for k,d in parts:
        with np.load(OUT/'datos'/(k+'.npz')) as rec:
            x[start:start+d]=torch.from_numpy(rec['hu'])
            y[start:start+d]=torch.from_numpy(rec['raw'])
        z=torch.arange(d)
        indices.append(torch.stack([(z+i).clamp(0,d-1)+start for i in (-1,0,1)],1))
        ranges.append(slice(start,start+d))
        start+=d
    return x,y,torch.cat(indices),ranges


def target(raw):
    acute=(raw==2)|(raw==3)
    old=raw==1
    return torch.stack((acute|old|(raw==5),acute,old),1)


def pools(raw):
    rows=[]
    for chunk in raw.split(48):
        labels=target(chunk)
        rows.append(labels.sum((2,3)))
    u,a,o=torch.cat(rows).T
    ix=torch.arange(len(raw))
    return [ix,ix[u==0],ix[u>0],ix[a>0],ix[o>0],ix[(o>0)&(o<=o[o>0].float().median())]]


def loss(out,tgt,known):
    if out.shape[-1]!=N:
        tgt=F.adaptive_avg_pool2d(tgt,out.shape[-2:])
        known=F.adaptive_avg_pool2d(known,out.shape[-2:])
    p=out.sigmoid()
    dims=(0,2,3)
    hit=(p*tgt*known).sum(dims)
    denom=((p+tgt)*known).sum(dims)
    dice=(2*hit+1)/(denom+1)
    # Ponderación por corte para limitar el dominio de las regiones grandes.
    support=(tgt*known).sum((2,3))
    local=(2*(p*tgt*known).sum((2,3))+1)/(((p+tgt)*known).sum((2,3))+1)
    valid=support>1
    per=((1-local)*valid).sum(0)/valid.sum(0).clamp_min(1)
    ce=F.binary_cross_entropy_with_logits(out,tgt,reduction='none')
    focal=((p-tgt).square()*ce*known).sum(dims)/support.sum(0).clamp_min(100)
    terms=.65*(1-dice)+.35*per+.3*focal
    return (terms[0]+terms[1]+1.5*terms[2])/3.5


@torch.inference_mode()
def validation(net,data,mirror=False):
    x,raw,ids,ranges=data
    net.eval()
    counts=[]
    thresholds=OLD['thresholds']
    for r in ranges:
        scores=[]
        for batch in ids[r].split(6):
            inp=normalize(x[batch].float())
            p=net(inp).sigmoid()
            if mirror:
                p=(p+net(inp.flip(-1)).sigmoid().flip(-1))/2
            scores.append(p)
        scores=torch.cat(scores).numpy()
        if not np.isfinite(scores).all():
            raise RuntimeError('Salida no finita')
        pred=masks(scores,thresholds,True)
        pred[:,1:]&=(raw[r].numpy()!=5)[:,None]
        ref=target(raw[r]).numpy()
        counts.append([count(pred[:,j],ref[:,j]) for j in range(3)])
    stats=[summary(np.array(counts)[:,j]) for j in range(3)]
    def quality(s):
        neg=s['cortes']-s['cortes_positivos']
        return (.45*s['dice_medio_positivos']+.30*s['dice_global']+
                .25*(s['precision'] or 0)-.15*s['cortes_negativos_alertados']/max(neg,1))
    return sum(w*quality(s) for w,s in zip([.35,.30,.35],stats)),stats


def train():
    torch.manual_seed(SEED)
    torch.set_num_threads(4)
    torch.set_num_interop_threads(1)
    if hashlib.sha256(Path('infarto.pt').read_bytes()).hexdigest()!=OLD['sha256']:
        raise ValueError('Checkpoint de partida incorrecto')
    net=Anatomy().to(memory_format=torch.channels_last)
    net.load_state_dict(torch.load('infarto.pt',map_location='cpu',weights_only=True)['weights'])
    for module in [net.stem,net.e1]:
        module.requires_grad_(False)
    ema=copy.deepcopy(net).requires_grad_(False).eval()
    groups=[[p for n,p in net.named_parameters() if p.requires_grad and n.startswith('e')==enc]
            for enc in (True,False)]
    opt=torch.optim.AdamW([dict(params=v) for v in groups],weight_decay=.002)
    step=0
    best=-1.
    spent=0.
    last=OUT/'ultimo.pt'
    if last.exists():
        st=torch.load(last,map_location='cpu',weights_only=True)
        if st['config']!=(N,SEED,TOTAL):
            raise ValueError('Configuración incompatible')
        net.load_state_dict(st['net'])
        ema.load_state_dict(st['ema'])
        opt.load_state_dict(st['opt'])
        step,best,spent=st['step'],st['best'],st['spent']
        torch.set_rng_state(st['rng'])
        del st
    print('Cargando datos, paso',step,'de',TOTAL,flush=True)
    x,y,indices,_=load_data('train')
    val=load_data('val')
    pool=pools(y)
    print('Cortes',len(x),len(val[0]),'grupos',list(map(len,pool)),flush=True)
    start=time.monotonic()
    def elapsed():
        return spent+time.monotonic()-start
    def checkpoint():
        save(dict(config=(N,SEED,TOTAL),net=net.state_dict(),ema=ema.state_dict(),
                  opt=opt.state_dict(),step=step,best=best,spent=elapsed(),rng=torch.get_rng_state()),last)
    if step==0:
        checkpoint()
    while step<TOTAL and (elapsed()<BUDGET or best<0):
        net.train()
        net.stem.eval()
        net.e1.eval()
        for _ in range(STEPS-step%STEPS):
            s=step/TOTAL
            scale=.1+.9*s/.06 if s<.06 else .03+.97*(1+math.cos(math.pi*(s-.06)/.94))/2
            for group,rate in zip(opt.param_groups,[5e-5,2.5e-4]):
                group['lr']=rate*scale
            ix=torch.cat([v[torch.randint(len(v),(1,))] for v in pool])
            inp,tgt=augment(x[indices[ix]].float(),target(y[ix]))
            known=torch.ones_like(tgt)
            known[:,1:]*=((tgt[:,0]-tgt[:,1]-tgt[:,2])<=.01)[:,None]
            opt.zero_grad(set_to_none=True)
            obj=sum(w*loss(h,tgt,known) for w,h in zip((1.,.3,.1),net(inp)))
            obj.backward()
            torch.nn.utils.clip_grad_norm_(net.parameters(),5.,error_if_nonfinite=True)
            opt.step()
            step+=1
            with torch.no_grad():
                alpha=max(.018,2/(step+2))
                for dst,src in zip(ema.parameters(),net.parameters()):
                    dst.lerp_(src,alpha)
                for dst,src in zip(ema.buffers(),net.buffers()):
                    dst.copy_(src)
            if step in [1,2,5] or step%12==0:
                print('Paso',step,'pérdida',round(obj.item(),5),'segundos',round(elapsed(),1),flush=True)
            if step%24==0 or step==2:
                checkpoint()
            if elapsed()>=BUDGET and best>=0:
                break
        epoch=step//STEPS
        if step%STEPS==0 and (epoch==1 or epoch%3==0):
            quality,stats=validation(ema,val)
            record=dict(epoch=epoch,step=step,quality=quality,stats=stats)
            if quality>best:
                best=quality
                save(dict(weights=ema.state_dict(),**record),OUT/'mejor.pt')
            with (OUT/'validacion.jsonl').open('a') as f:
                print(json.dumps(record),file=f)
            print('Validación',epoch,round(quality,5),'mejor',round(best,5),flush=True)
        checkpoint()
    print('Ajuste terminado',step,best,flush=True)


if __name__=='__main__':
    guard=(OUT/'lock').open('a')
    fcntl.flock(guard,fcntl.LOCK_EX|fcntl.LOCK_NB)
    train()
