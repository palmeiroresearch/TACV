"""2.5D ResNet34, gated skip connections and multi-scale deep supervision."""
from pathlib import Path
import hashlib
import numpy as np
import torch
from torch import nn
from torch.nn import functional as F
from torchvision.models import resnet34

BACKBONE_SHA='b627a593bcbe140c234610266fe4f8ae95ea42fc881d091c9b6052e6b1d0590f'
CLASSES=('ventriculos','linea_media','sangre')


def conv(a,b,k=3):
    return nn.Sequential(nn.Conv2d(a,b,k,padding=k//2,bias=False),
                         nn.BatchNorm2d(b),nn.SiLU())


class Fuse(nn.Module):
    def __init__(self,deep,skip,out):
        super().__init__()
        self.reduce=conv(deep,out,1)
        self.gate=nn.Sequential(conv(out+skip,out//2,1),nn.Conv2d(out//2,1,1),nn.Sigmoid())
        self.block=nn.Sequential(conv(skip+out,out),conv(out,out))

    def forward(self,x,skip):
        u=F.interpolate(self.reduce(x),size=skip.shape[-2:],mode='bilinear',align_corners=False)
        gated=skip*self.gate(torch.cat((u,skip),1))
        return u+self.block(torch.cat((u,gated),1))


class Anatomy(nn.Module):
    def __init__(self,initial=None):
        super().__init__()
        base=resnet34(weights=None)
        if initial:
            with Path(initial).open('rb') as f:
                if hashlib.file_digest(f,'sha256').hexdigest()!=BACKBONE_SHA:
                    raise ValueError('Pesos de inicialización incorrectos.')
            base.load_state_dict(torch.load(initial,weights_only=True,map_location='cpu'))
        self.stem=nn.Sequential(base.conv1,base.bn1,base.relu)
        self.e1=nn.Sequential(base.maxpool,base.layer1)
        self.e2=base.layer2
        self.e3=base.layer3
        self.e4=base.layer4
        self.d3=Fuse(512,256,128)
        self.d2=Fuse(128,128,80)
        self.d1=Fuse(80,64,48)
        self.d0=Fuse(48,64,32)
        self.head=nn.Sequential(nn.Conv2d(32,12,1),nn.PixelShuffle(2))
        self.aux1=nn.Conv2d(48,3,1)
        self.aux2=nn.Conv2d(80,3,1)

    def forward(self,x):
        a=self.stem(x)
        b=self.e1(a)
        c=self.e2(b)
        d=self.e3(c)
        e=self.e4(d)
        u=self.d2(self.d3(e,d),c)
        v=self.d1(u,b)
        result=self.head(self.d0(v,a))
        return (result,self.aux1(v),self.aux2(u)) if self.training else result


def stack(hu):
    x=torch.from_numpy(hu.astype(np.float32))
    idx=torch.arange(len(x))
    return torch.stack([x[(idx+j).clamp(0,len(x)-1)] for j in (-1,0,1)],dim=1)


def normalize(x):
    return ((x.clamp(-15,110)-39)/27).contiguous(memory_format=torch.channels_last)


@torch.inference_mode()
def predict(net,x,mirror=True):
    net.eval()
    parts=[]
    for chunk in x.split(10):
        a=normalize(chunk)
        result=net(a).sigmoid()
        if mirror:
            result=(result+net(a.flip(-1)).sigmoid().flip(-1))/2
        parts.append(result)
    return torch.cat(parts)
