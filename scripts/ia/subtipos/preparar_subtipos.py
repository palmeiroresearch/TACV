"""Extraer descriptores de regiones sin exponer las anotaciones al motor JS."""
from pathlib import Path
import subprocess
import sys
import zipfile
import numpy as np

HERE=Path(__file__).resolve().parent
sys.path.insert(0,str(HERE.parent/'fase2'))
from predecir import partition
from preparar import read,shrink,verified,IMAGE_SHA


def regions(hu,ids,p,truth):
    assert p.shape==(len(ids),3,192,192) and np.isfinite(p).all()
    payload=[np.array([len(hu),len(ids)],'<u4').tobytes(),hu.astype('<i2').tobytes()]
    for z,scores in zip(ids,p):
        payload.extend([np.array([z],'<u4').tobytes(),scores.astype('<f4').tobytes()])
    out=subprocess.check_output(['node',HERE/'extraer.cjs'],input=b''.join(payload))
    pos=0

    def take(n=1,dtype='<u4'):
        nonlocal pos
        values=np.frombuffer(out,dtype,n,pos)
        pos+=4*n
        return values

    x,y=[],[]
    for z in ids:
        for _ in range(take()[0]):
            size=int(take()[0])
            pixels=take(size)
            x.append(take(50,'<f4'))
            overlap=np.bincount(truth[z].ravel()[pixels],minlength=6)[1:]
            y.append((overlap>=3)&(overlap*10>=size))
    assert pos==len(out)
    return np.asarray(x,np.float32).reshape(-1,50),np.asarray(y,bool).reshape(-1,5)


def main(source,extra,out):
    verified(source,IMAGE_SHA)
    folder,rows=partition(False)
    out.mkdir(exist_ok=False)
    with zipfile.ZipFile(source) as archive:
        for i,(key,r) in enumerate(rows.items()):
            if r['split']=='audit':
                continue
            name=key+'.nii.gz'
            ref,aff=read(archive,'label_192/ground truths/'+name)
            ct,geom=read(archive,'label_192/images/'+name)
            if ref.shape!=ct.shape or not np.allclose(aff,geom,atol=1e-3):
                assert r['split']=='train'
                continue
            assert np.isin(ref,np.arange(6)).all()
            # Presencia en el volumen original, incluso si el remuestreo pierde un foco.
            present=np.bincount(ref.astype(np.uint8).ravel(),minlength=6)[1:]>0
            if len(ref)!=r['depth']:
                ct,ref=ct[::2],ref[::2]
            if r['flip']:
                ct,ref=ct[:,::-1],ref[:,::-1]
            with np.load(folder/(key+'.npz')) as f:
                hu=f['image']
            np.testing.assert_array_equal(shrink(ct.clip(-20,120)).round(),hu)
            truth=shrink(ref,0).astype(np.uint8)
            if r['split']=='extra':
                with np.load(extra/(key+'.npz')) as f:
                    ids,p=f['ids'],f['scores']
            else:
                ids=np.arange(len(hu))
                p=np.load(Path('fase2/anatomia')/(key+'.npy'))
            x,y=regions(hu,ids,p,truth)
            np.savez(out/(key+'.npz'),x=x,y=y,present=present)
            if i%20==0:
                print(i,r['split'],flush=True)


if __name__=='__main__':
    main(*map(Path,sys.argv[1:]))
