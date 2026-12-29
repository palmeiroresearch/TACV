"""Muestreo equilibrado y ventanas sobre cortes originales. Nada se interpola entre series."""
import json
from pathlib import Path
import numpy as np
import torch
from torch.nn import functional as F
from red import N


class Study:
    def __init__(self,folder,extra,stroke):
        self.x,self.y,self.ids,self.p=[np.load(folder/(f+'.npy'),mmap_mode='c') for f in ['x','y','ids','p']]
        assert len(self.p)==len(self.y)==len(self.ids) and len(self.x)>max(self.ids)
        self.extra=extra
        self.stroke=stroke

    def item(self,j,top=0,left=0,n=N):
        z=int(self.ids[j])
        r=slice(top,top+n)
        c=slice(left,left+n)
        mirror=self.x[z,r,N-left-n:N-left][:,::-1]
        planes=np.stack((self.x[max(z-1,0),r,c],self.x[z,r,c],self.x[min(z+1,len(self.x)-1),r,c],mirror))
        y=self.y[j,:,r,c].copy()
        if self.extra:y[0]+=128
        return planes,self.p[j],y,(top,left)

    def point(self,j,kind,rng):
        main,sub=self.y[j]
        if kind=='random':return rng.integers(0,N,2)
        if kind=='negative':
            prior=self.p[j,0 if self.stroke else 2]
            q=np.array(np.unravel_index(prior.argmax(),prior.shape))
            return np.rint(q*(N-1)/(prior.shape[0]-1)).astype(int)
        if self.stroke:
            hit=main==kind
        elif kind in ('blood','small'):
            hit=main==3
        else:
            hit=sub==kind
        ix=np.flatnonzero(hit)
        return divmod(int(rng.choice(ix)),N)


def studies(out,task,part):
    folder=out/task
    rows=json.loads((folder/'index.json').read_text())
    extra=set()
    if task=='sangre':
        # Identificadores locales de los estudios con solo anotaciones de sangre.
        record=folder/'sin_anatomia.json'
        if not record.exists():
            source=json.loads(Path('prepared/cases.json').read_text())
            keys=[k for g,k,n in rows if source[k]['split']=='extra']
            assert len(keys)==89
            tmp=record.with_suffix('.part')
            tmp.write_text(json.dumps(keys))
            tmp.replace(record)
        extra=set(json.loads(record.read_text()))
        assert len(extra)==89
    cases=[]
    for g,k,count in rows:
        if g!=part:continue
        item=Study(folder/g/k,k in extra,task=='infarto')
        assert len(item.p)==count
        cases.append(item)
    assert len(cases)==({'sangre':{'train':139,'val':10},'infarto':{'train':301,'val':36}}[task][part])
    return cases


def batch(items,stroke,device,n):
    planes,priors,labels,coords=zip(*items)
    x,p,y=[torch.from_numpy(np.stack(arr)).to(device) for arr in (planes,priors,labels)]
    x=x.float()
    if stroke:x=x/2.55-10
    p=p.float()
    if n==N:
        prior=F.interpolate(p,(N,N),mode='bilinear',align_corners=True)
    else:
        a=torch.arange(n,device=device,dtype=torch.float32)
        ij=torch.tensor(coords,device=device)
        grid=torch.stack([(a[None,None,:]+ij[:,1,None,None]).expand(-1,n,-1),
                          (a[None,:,None]+ij[:,0,None,None]).expand(-1,-1,n)],-1)
        prior=F.grid_sample(p,grid*(2/(N-1))-1,align_corners=True)
    return x,prior,y


class Samples:
    def __init__(self,out,task):
        self.cases=studies(out,task,'train')
        self.stroke=task=='infarto'
        cache=out/task/'pools.json'
        if not cache.exists():
            by={}
            for i,s in enumerate(self.cases):
                for j,(main,sub) in enumerate(s.y):
                    kinds=['random']
                    if self.stroke:
                        kinds.extend(label for label in (1,2,3) if (main==label).any())
                        if not np.isin(main,[1,2,3,5]).any():kinds.append('negative')
                    else:
                        size=int(np.count_nonzero(main==3))
                        if size:
                            kinds.append('blood')
                            if size<=900:kinds.append('small')
                        else:kinds.append('negative')
                        if sub[0,0]!=255:
                            kinds.extend(label for label in range(1,6) if (sub==label).any())
                    for k in kinds:by.setdefault(str(k),[]).append([i,j])
            tmp=cache.with_suffix('.part')
            tmp.write_text(json.dumps(by))
            tmp.replace(cache)
        self.pools=json.loads(cache.read_text())
        print(task,'grupos', {k:len(v) for k,v in self.pools.items()},flush=True)

    def draw(self,step,device,n=192):
        rng=np.random.default_rng(610723+step)
        # Los dos candidatos reciben exactamente los mismos recortes.
        if self.stroke:
            focus=[2,3,1,(1,2,3)[step%3]]
        else:
            focus=['blood','small',(1,2,3,4,5)[step%5],(1,4,5)[step%3]]
        kinds=['random','negative',focus[(step//2)%2],focus[2+step%2]]
        data=[]
        for k in kinds:
            pool=self.pools[str(k)]
            i,j=pool[rng.integers(len(pool))]
            s=self.cases[i]
            y,x=s.point(j,k,rng)
            r,c=(int(np.clip(u-rng.integers(n//4,3*n//4),0,N-n)) for u in (y,x))
            data.append(s.item(j,r,c,n))
        x,p,y=batch(data,self.stroke,device,n)
        if rng.random()<.5:x,p,y=(v.flip(-1) for v in (x,p,y))
        if rng.random()<.5:x=x[:,[2,1,0,3]]
        # Variación limitada de calibración, común a los tres cortes y el espejo.
        x=x+float(rng.uniform(-2,2))
        if rng.random()<.20:
            p=F.avg_pool2d(p,5,stride=1,padding=2,count_include_pad=False)
        return x,p,y
