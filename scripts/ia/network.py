"""Compact 2.5D U-Net for the CT-ICH brain-window arrays only."""
import json
from pathlib import Path
import numpy as np
import torch
from torch import nn
from torch.nn import functional as F

SPLIT = json.loads(Path('split.json').read_text())
groups = [SPLIT[k] for k in ('train','validation','test')]
if [len(g) for g in groups] != [53,13,16] or set().union(*groups) != set(range(49,131)):
    raise ValueError('División incompleta o con pacientes repetidos')

def block(a,b):
    return nn.Sequential(nn.Conv2d(a,b,3,padding=1,bias=False),nn.BatchNorm2d(b),nn.ReLU(),
                         nn.Conv2d(b,b,3,padding=1,bias=False),nn.BatchNorm2d(b),nn.ReLU())

class Network(nn.Module):
    def __init__(self):
        super().__init__()
        self.layers=nn.ModuleList([block(3,8),block(8,16),block(16,32),block(32,64),
                                  block(96,32),block(48,16),block(24,8)])
        self.out=nn.Conv2d(8,1,1)
    def forward(self,x):
        skip=[]
        for j,layer in enumerate(self.layers):
            if j>=4:
                x=torch.cat([F.interpolate(x,scale_factor=2,mode='nearest'),skip.pop()],dim=1)
            x=layer(x)
            if j<3:
                skip.append(x)
                x=F.max_pool2d(x,2)
        return self.out(x)

def load(i):
    with np.load(f'small/{i}.npz') as f:
        a=torch.from_numpy(f['img'][:,1:129,1:129]).float()
        b=torch.from_numpy(f['roi'][:,None,1:129,1:129]).float()/25
    seq=torch.arange(len(a))
    stack=torch.stack([a[(seq+j).clamp(0,len(a)-1)] for j in (-1,0,1)],1)
    return ((stack-110)/65).contiguous(memory_format=torch.channels_last),b

@torch.no_grad()
def infer(m,x):
    m.eval()
    return torch.cat([m(b).sigmoid() for b in x.split(12)])
