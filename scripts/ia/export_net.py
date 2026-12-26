import torch, numpy as np
from network import Network,load,infer,SPLIT
from pathlib import Path
def restore(seed):
    ck=torch.load(f'best-{seed}.pt',map_location='cpu',weights_only=True)
    m=Network()
    m.load_state_dict(ck['state'])
    print('Restored',seed,ck['epoch'],ck['score'])
    m.eval()
    return m
def export(m):
    weights=[]
    for layer in m.layers:
        for j in (0,3):
            op=torch.nn.utils.fusion.fuse_conv_bn_eval(layer[j],layer[j+1])
            weights.extend([op.bias,op.weight.permute(2,3,1,0)])
    weights.extend([m.out.bias,m.out.weight])
    raw=torch.cat([w.detach().flatten() for w in weights]).numpy().astype('<f4')
    assert raw.size==122113 and np.isfinite(raw).all()
    raw.tofile('weights.f32')
if __name__=='__main__':
    m=restore(412)
    export(m)
    i=SPLIT['validation'][0]
    images=load(i)[0]
    np.load(f'small/{i}.npz')['img'].tofile('input.bin')
    infer(m,images).numpy().tofile('expected.bin')
