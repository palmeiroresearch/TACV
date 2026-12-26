import torch,time,random,math,sys
from torch.nn import functional as F
from network import Network,load,infer,SPLIT
import numpy as np
def augment(x,y):
    n=len(x)
    v=torch.rand(n,8)
    rad=(v[:,0]-.5)*.50
    sc=.91+.18*v[:,1]
    c=rad.cos()*sc
    s=rad.sin()*sc
    side=torch.where(v[:,2]>.5,1.,-1.)
    theta=torch.stack([c*side,-s,(v[:,3]-.5)*.12,s*side,c,(v[:,4]-.5)*.12],1).reshape(n,2,3)
    grid=F.affine_grid(theta,x.shape,align_corners=False)
    x=F.grid_sample(x,grid,padding_mode='border',align_corners=False)
    y=F.grid_sample(y,grid,align_corners=False)
    x=torch.where(v[:,5,None,None,None]>.5,x.flip(1),x)
    x=x*(.9+v[:,6,None,None,None]*.2)+(v[:,7,None,None,None]-.5)*.21
    return (x+.032*torch.randn_like(x)).contiguous(memory_format=torch.channels_last),y

def train(seed,epochs,steps):
    torch.manual_seed(seed)
    m=Network().to(memory_format=torch.channels_last)
    x,y=[torch.cat(v) for v in zip(*(load(i) for i in SPLIT['train']))]
    xv,yv=[torch.cat(v) for v in zip(*(load(i) for i in SPLIT['validation']))]
    pos=torch.where(y.flatten(1).sum(1)>0)[0]
    neg=torch.where(y.flatten(1).sum(1)==0)[0]
    opt=torch.optim.AdamW(m.parameters(),lr=.003,weight_decay=.0001)
    scheduler=torch.optim.lr_scheduler.CosineAnnealingLR(opt,epochs*steps,eta_min=.0002)
    best=-1
    print('train/val',len(x),len(xv),'positive slices',len(pos),'params',sum(p.numel() for p in m.parameters()))
    for ep in range(epochs):
        m.train()
        t=time.time()
        for step in range(steps):
            idx=torch.cat([pos[torch.randint(len(pos),(6,))],neg[torch.randint(len(neg),(4,))]])
            a,b=augment(x[idx],y[idx])
            opt.zero_grad(set_to_none=True)
            z=m(a)
            p=z.sigmoid()
            # Soft Dice plus weighted BCE. Preserve fractional occupancy of a block.
            dice=(2*(p*b).sum()+1)/(p.sum()+b.sum()+1)
            loss=1-dice+3*F.binary_cross_entropy_with_logits(z,b,pos_weight=torch.tensor(5.))
            loss.backward()
            torch.nn.utils.clip_grad_norm_(m.parameters(),5.)
            opt.step()
            scheduler.step()
        v=infer(m,xv)
        h=(v>.5).float()
        score=float(2*(h*yv).sum()/(h.sum()+yv.sum()))
        if score>best:
            best=score
            torch.save(dict(state=m.state_dict(),epoch=ep+1,score=score),f'best-{seed}.pt')
        print(ep+1,round(float(loss.detach()),3),round(score,4),round(best,4),round(time.time()-t,2),flush=True)
if __name__=='__main__':
    train(*map(int,sys.argv[1:]))
