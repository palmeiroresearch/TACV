"""Original AISD image/mask pairs. The official test set is never used for fitting."""
import argparse
import hashlib
from io import BytesIO
import json
from pathlib import Path
import zipfile
import numpy as np
from PIL import Image
from scipy.ndimage import zoom
from preparar import verified

IMG='abb4ea2000545ff9a5c414d42ec1c103b2b2bb891984dfb723c1856d93612493'
MASK='5c812964954db619123fc61ca88f4854e971dcdde057fd19fdf391bd47094867'
PREVIOUS=set('0021023 0041699 0072691 0072729 0072734 0072752 0072762 0072910 0072916 0073007'.split())


def pixels(archive,name):
    a=np.asarray(Image.open(BytesIO(archive.read(name))))
    if a.ndim==3 and (a[...,0]==a[...,1]).all() and (a[...,0]==a[...,2]).all():
        a=a[...,0]
    if a.shape!=(512,512) or a.dtype!=np.uint8:
        raise ValueError((name,a.shape,a.dtype))
    return a


def prepare(images,masks,out):
    verified(images,IMG)
    verified(masks,MASK)
    out.mkdir(exist_ok=True)
    test=set(json.loads(Path(__file__).with_name('aisd_test.json').read_text()))
    records={}
    seen={}
    with zipfile.ZipFile(images) as src,zipfile.ZipFile(masks) as ref:
        names=sorted(f for f in src.namelist() if f.endswith('.png'))
        if {f.replace('image/','mask/') for f in names}!={f for f in ref.namelist() if f.endswith('.png')}:
            raise ValueError('Imágenes y referencias distintas')
        ids={n.split('/')[1] for n in names}
        if not test<=ids or len(test)!=52:
            raise ValueError('Partición de prueba no reconocida')
        val=set(sorted(ids-test-PREVIOUS,key=lambda k:hashlib.sha256(('tacv-4731-'+k).encode()).digest())[:36])
        for k in sorted(ids):
            files=[f for f in names if f.startswith('image/'+k+'/')]
            if [int(Path(f).stem) for f in files]!=list(range(len(files))):
                print('Excluida serie no consecutiva',k,flush=True)
                continue
            x=np.stack([pixels(src,f) for f in files])
            raw=np.stack([pixels(ref,f.replace('image/','mask/')) for f in files])
            if raw.max()>5:
                raise ValueError('Etiqueta inesperada')
            digest=hashlib.sha256(x).hexdigest()
            if digest in seen:
                raise ValueError('Serie duplicada '+k+' '+seen[digest])
            seen[digest]=k
            y=zoom(raw,(1,.375,.375),order=0,prefilter=False)
            # Grayscale published by AISD, corresponding to clip((HU+10)*2.55).
            a=zoom(x.astype(np.float32),(1,.375,.375),order=1,prefilter=False)
            hu=np.rint(a/2.55-10).astype(np.int16)
            group='test' if k in test else 'audit' if k in PREVIOUS else 'val' if k in val else 'train'
            records[k]=dict(split=group,depth=len(hu),counts=np.bincount(raw.ravel(),minlength=6).tolist())
            np.savez(out/(k+'.npz'),image=hu,raw=y)
            if len(records)%50==0:print(len(records),flush=True)
    (out/'cases.json').write_text(json.dumps(records,indent=2))


if __name__=='__main__':
    p=argparse.ArgumentParser()
    for a in ('images','masks','out'):
        p.add_argument(a,type=Path)
    prepare(**vars(p.parse_args()))
