"""Fixed protocol. No test images or test annotations loaded during fitting."""
from pathlib import Path
import argparse
import json
import time
import torch
import numpy as np
from torch.nn import functional as F
from anatomia import Anatomy, stack, normalize, predict

BASE=Path('prepared')
EPOCHS=20
STEPS=80
BATCH=10


def load(rows,part):
    data=[]
    for k,v in rows.items():
        if v['split']!=part:
            continue
        with np.load(BASE/(k+'.npz')) as item:
            if 'raw' in item:
                r=item['raw']
                # Any visible infarct, acute (clear or blurred), remote.
                # 4 is occult on CT. 5 has unspecified age.
                labels=np.stack([np.isin(r,[1,2,3,5]),np.isin(r,[2,3]),r==1],axis=1).astype('uint8')
            else:
                labels=item['labels']
            data.append((stack(item['image']),torch.from_numpy(labels)))
    return tuple(torch.cat(xs) for xs in zip(*data))


def augment(x,y):
    n=len(x)
    u=torch.rand(n,8)
    phi=(u[:,0]-.5)*.35
    scale=.93+.14*u[:,1]
    c=phi.cos()*scale
    s=phi.sin()*scale
    flip=torch.where(u[:,2]>.5,1.,-1.)
    mat=torch.stack((flip*c,-s,(u[:,3]-.5)*.09,flip*s,c,(u[:,4]-.5)*.09),1)
    grid=F.affine_grid(mat.view(n,2,3),x.size(),align_corners=False)
    x=F.grid_sample(x,grid,align_corners=False,padding_mode='border')
    y=F.grid_sample(y.float(),grid,align_corners=False)
    x=torch.where(u[:,5,None,None,None]>.5,x.flip(1),x)
    x=39+(x-39)*(.9+.2*u[:,6,None,None,None])+(u[:,7,None,None,None]-.5)*8
    return normalize(x),y


def component(logits,target,known):
    if logits.shape[-1]!=target.shape[-1]:
        target=F.adaptive_avg_pool2d(target,logits.shape[-2:])
        if known.shape[-1]!=1:
            known=F.adaptive_avg_pool2d(known,logits.shape[-2:])
    prob=logits.sigmoid()
    dims=(0,2,3)
    dice=(2*(prob*target*known).sum(dims)+1)/(((prob+target)*known).sum(dims)+1)
    ce=F.binary_cross_entropy_with_logits(logits,target,reduction='none')
    focal=((prob-target).abs().square()*ce*known).sum(dims)
    denom=(target*known).sum(dims).clamp_min(100)
    return (1-dice+.35*focal/denom).mean()


def train(stroke=False):
    global BASE
    if stroke:
        BASE=Path("ischemia")
    torch.manual_seed(4731)
    rows=json.loads((BASE/'cases.json').read_text())
    xv,yv=load(rows,'val')
    if stroke:
        x,y=load(rows,'train')
        count=len(x)
        idx=torch.arange(count)
        pools=[idx,idx[y[:,0].flatten(1).any(1).bool()],idx[y[:,1].flatten(1).any(1).bool()],
               idx[y[:,2].flatten(1).any(1).bool()]]
    else:
        a,b=load(rows,'train')
        c,d=load(rows,'extra')
        x,y=torch.cat((a,c)),torch.cat((b,d))
        count=len(a)
        del a,b,c,d
        idx=torch.arange(len(y))
        pools=[idx[:count],idx[:count][y[:count].flatten(1).any(1).bool()],
               idx[count:][y[count:,2].flatten(1).any(1).bool()],idx[count:]]
    torch.manual_seed(4731)
    net=Anatomy('resnet34.pth').to(memory_format=torch.channels_last)
    if stroke:
        state=torch.load('anatomia.pt',map_location='cpu',weights_only=True)['weights']
        shared={k:v for k,v in state.items() if k.startswith(('stem.','e1.','e2.','e3.','e4.'))}
        net.load_state_dict(shared,strict=False)
    for module in [net.stem,net.e1]:
        module.requires_grad_(False)
    encoder=[p for name,p in net.named_parameters() if p.requires_grad and name.startswith('e')]
    decoder=[p for name,p in net.named_parameters() if not name.startswith(('e','stem'))]
    opt=torch.optim.AdamW([dict(params=encoder),dict(params=decoder)],weight_decay=.001)
    sched=torch.optim.lr_scheduler.OneCycleLR(opt,max_lr=[.00025,.0015],epochs=EPOCHS,
                                              steps_per_epoch=STEPS,pct_start=.12)
    best=-1
    print('Slices',len(x),len(xv),'parameters',sum(p.numel() for p in net.parameters()),flush=True)
    for epoch in range(EPOCHS):
        net.train()
        net.stem.eval()
        net.e1.eval()
        start=time.monotonic()
        for step in range(STEPS):
            ids=torch.cat([pool[torch.randint(len(pool),(size,))] for pool,size in zip(pools,(3,4,2,1))])
            inp,tgt=augment(x[ids],y[ids])
            known=torch.ones((BATCH,3,1,1))
            if stroke:
                # Unspecified-age tissue contributes to the union loss only.
                known=known.expand_as(tgt).clone()
                ambiguous=(tgt[:,0]-tgt[:,1]-tgt[:,2])>.01
                known[:,1:]*=(~ambiguous[:,None])
            else:
                known[ids>=count,:2]=0
            opt.zero_grad(set_to_none=True)
            out=net(inp)
            loss=sum(w*component(l,tgt,known) for w,l in zip([1.,.35,.15],out))
            loss.backward()
            torch.nn.utils.clip_grad_norm_(net.parameters(),5.)
            opt.step()
            sched.step()
            if epoch==0 and step in (0,9):
                print('Step',step+1,float(loss.detach()),time.monotonic()-start,flush=True)
        pred=predict(net,xv,False)>.5
        dims=(0,2,3)
        if stroke:
            ambiguous=yv[:,0].bool()&~yv[:,1].bool()&~yv[:,2].bool()
            pred[:,1:]&=~ambiguous[:,None]
        dice=2*(pred*yv).sum(dims)/(pred.sum(dims)+yv.sum(dims)).clamp_min(1)
        quality=float(dice.mean())
        if quality>best:
            best=quality
            torch.save(dict(weights=net.state_dict(),epoch=epoch+1),'infarto.pt' if stroke else 'anatomia.pt')
        print(epoch+1,*[round(float(x),5) for x in dice],round(quality,5),round(time.monotonic()-start,1),flush=True)


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--infarto',action='store_true')
    train(parser.parse_args().infarto)
