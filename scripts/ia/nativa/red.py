"""Refinador 2.5D sobre la cuadrícula original. Sin reescalar el plano central."""
import torch
from torch import nn
from torch.nn import functional as F

N=512
NAMES={
    'sangre':['ventriculos','linea','sangre','epidural','intraparenquimatosa',
              'intraventricular','subaracnoidea','subdural'],
    'infarto':['visible','agudo','antiguo']
}
THRESHOLDS={'sangre':[.4,.5,.3],'infarto':[.55,.45,.6]}


def block(a,b,stride=1):
    return nn.Sequential(nn.Conv2d(a,b,3,stride,1,bias=False),nn.BatchNorm2d(b),nn.SiLU())


class Residual(nn.Module):
    def __init__(self,n,dilation=1):
        super().__init__()
        self.seq=nn.Sequential(block(n,n),nn.Conv2d(n,n,3,padding=dilation,dilation=dilation,
                                                    bias=False),nn.BatchNorm2d(n))
    def forward(self,x):
        return F.silu(self.seq(x)+x)


def channels(planes,prior,stroke,hybrid):
    # 3 planos, espejo aproximado del central y 3 probabilidades congeladas.
    a=planes[:,1:2]
    raw=(planes[:,:3].clamp(-15,110)-39)/27
    basic=[raw,2*prior-1]
    if hybrid:
        # En AISD solo hay intensidades de ventana convertidas, sin canal óseo.
        win=a.clamp(0,85)
        def avg(x,k):
            return F.avg_pool2d(x,k,stride=1,padding=k//2,count_include_pad=False)
        m=avg(win,7)
        side=planes[:,3:4].clamp(0,85)
        spread=(avg(win.square(),7)-m.square()).clamp_min(.01).sqrt()
        additions=[(win-m)/10,spread/12,(m-avg(side,7))/12,
                   ((win-36)/12).clamp(-3,3),
                   ((m-avg(win,17))/8).clamp(-3,3)]
        if not stroke:
            additions.extend([avg(((a-100)/150).clamp(0,1),11),
                              ((a>=45)&(a<=95)).float()])
        basic.extend(additions)
    return torch.cat(basic,1)


class Refine(nn.Module):
    def __init__(self,task,hybrid):
        super().__init__()
        self.task=task
        self.hybrid=hybrid
        self.stroke=task=='infarto'
        self.nc=len(NAMES[task])
        inputs=6+((5 if self.stroke else 7) if hybrid else 0)
        # Reordenación reversible de 2×2 antes de las convoluciones.
        self.first=nn.Sequential(nn.PixelUnshuffle(2),block(inputs*4,24),Residual(24))
        self.down=nn.Sequential(block(24,40,2),Residual(40))
        self.deep=nn.Sequential(block(40,64,2),Residual(64),Residual(64,2),Residual(64,3))
        self.up1=nn.Sequential(block(104,40),Residual(40))
        self.up2=nn.Sequential(block(64,24),Residual(24))
        self.last=nn.Conv2d(24,self.nc*4,1)
        nn.init.normal_(self.last.weight,std=.01)
        nn.init.zeros_(self.last.bias)

    def forward(self,planes,prior):
        x=channels(planes,prior,self.stroke,self.hybrid)
        a=self.first(x.contiguous(memory_format=torch.channels_last))
        b=self.down(a)
        def up(t,skip):
            return torch.cat([F.interpolate(t,scale_factor=2,mode='bilinear',align_corners=False),skip],1)
        h=self.up1(up(self.deep(b),b))
        delta=F.pixel_shuffle(self.last(self.up2(up(h,a))),2)
        p=prior.clamp(.003,.997)
        base=torch.log(p/(1-p))
        if not self.stroke:
            base=torch.cat([base,(base[:,2:3]-2).expand(-1,5,-1,-1)],1)
        return delta+base


def targets(raw,stroke):
    main,sub=raw[:,0],raw[:,1]
    if stroke:
        acute=(main==2)|(main==3)
        old=main==1
        y=torch.stack([acute|old|(main==5),acute,old],1)
        mask=torch.ones_like(y)
        mask[:,1:]&=(main!=5)[:,None]
    else:
        y=torch.stack([(main%128)==j for j in [1,2,3]]+[sub==j for j in range(1,6)],1)
        mask=torch.ones_like(y)
        # El bit superior indica ausencia de etiquetas de anatomía.
        mask[:,:2]&=(main<128)[:,None]
        mask[:,3:]&=(sub!=255)[:,None]
    return y,mask


def objective(logits,raw,stroke):
    y,mask=targets(raw,stroke)
    y=y.float()
    p=logits.sigmoid()
    weights=mask.float()
    axes=(0,2,3)
    hit=(p*y*weights).sum(axes)
    den=((p+y)*weights).sum(axes)
    global_loss=1-(2*hit+1)/(den+1)
    valid=(y*weights).sum((2,3))>0
    local=(2*(p*y*weights).sum((2,3))+1)/(((p+y)*weights).sum((2,3))+1)
    per=((1-local)*valid).sum(0)/valid.sum(0).clamp_min(1)
    ce=F.binary_cross_entropy_with_logits(logits,y,reduction='none')
    focal=(weights*(p-y).square()*ce).sum(axes)/(y*weights).sum(axes).clamp_min(200)
    active=weights.sum(axes)>0
    loss=.55*global_loss+.45*per+.18*torch.log1p(focal)
    w=logits.new_tensor([.8,1.,1.2] if stroke else [.3,.2,1.6,.35,.25,.25,.35,.35])*active
    return (loss*w).sum()/w.sum().clamp_min(.1)
