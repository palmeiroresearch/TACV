"""Whole series evaluation of the 10 examples identified by GATUNet."""
import argparse
from io import BytesIO
import json
from pathlib import Path
from zipfile import ZipFile
import numpy as np
import torch
from PIL import Image

import isquemia
from preparar import verified

CASES='0021023 0041699 0072691 0072729 0072734 0072752 0072762 0072910 0072916 0073007'.split()


def run(images,masks,weights,out):
    verified(images,'abb4ea2000545ff9a5c414d42ec1c103b2b2bb891984dfb723c1856d93612493')
    verified(masks,'5c812964954db619123fc61ca88f4854e971dcdde057fd19fdf391bd47094867')
    out.mkdir(exist_ok=True)
    torch.set_num_threads(1)
    models=isquemia.load(weights)
    records=[]
    with ZipFile(images) as src,ZipFile(masks) as ref:
        for k in CASES:
            files=sorted(f for f in src.namelist() if f.startswith('image/'+k+'/') and f.endswith('.png'))
            if not files or {f.replace('image/','mask/') for f in files}!={f for f in ref.namelist() if f.startswith('mask/'+k+'/') and f.endswith('.png')}:
                raise ValueError('Referencia incompleta')
            rows=[]
            for f in files:
                x=np.array(Image.open(BytesIO(src.read(f))))
                if x.ndim==3:
                    x=x[...,0]
                pred=isquemia.predict(x,models)
                target=np.array(Image.open(BytesIO(ref.read(f.replace('image/','mask/')))))>0
                if pred is None or pred.shape!=target.shape:
                    raise ValueError('No evaluable '+f)
                rows.append((x,target,pred))
            x,y,p=map(np.stack,zip(*rows))
            np.savez_compressed(out/(k+'.npz'),image=x,reference=y,pred=p)
            hit=p&y
            a=y.any((1,2))
            b=p.any((1,2))
            records.append(dict(cortes=len(x),positivos=int(a.sum()),localizados=int(hit.any((1,2)).sum()),
                            falsos=int((b&~a).sum()),ref=int(y.sum()),pred=int(p.sum()),comunes=int(hit.sum()),
                            dice=round(2*int(hit.sum())/int(y.sum()+p.sum()),5)))
            print(len(records),len(x),records[-1]['dice'],flush=True)
    (out/'aisd.json').write_text(json.dumps(records,indent=2)+'\n')


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    for k in ['images','masks','weights','out']:
        parser.add_argument(k,type=Path)
    run(**vars(parser.parse_args()))
