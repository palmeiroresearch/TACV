"""Preparación privada de TAC y mapas congelados. No accede a casos de prueba."""
import argparse,hashlib,json,sys,zipfile
from pathlib import Path
import numpy as np
import pyzipper
from scipy.ndimage import zoom

HERE=Path(__file__).resolve().parent
sys.path[:0]=[str(HERE.parent/d) for d in ('fase2','alta_resolucion','especialistas')]
from predecir import partition
from preparar import read,shrink,verified,IMAGE_SHA,SCENE_SHA
from preparar_aisd import IMG,MASK,pixels
from datos import partition as aisd_partition
from nibabel import aff2axcodes

ALTA='52b27a401aa28657bfcc876c056276dc79828c334666240e33afe1766bbcdbb7'
N=512

def atomic(path,data):
    temp=path.with_suffix('.part')
    with temp.open('wb') as f:
        np.save(f,data,allow_pickle=False)
    temp.replace(path)


def emit(folder,r,x,y,ids,scores):
    n=320 if x.dtype==np.uint8 else 192
    assert x.shape==(r['depth'],N,N) and y.shape==(len(ids),2,N,N)
    assert scores.shape==(len(ids),3,n,n) and len(ids)>0 and np.isfinite(scores).all()
    assert scores.min()>=0 and scores.max()<=1
    assert np.array_equal(np.unique(ids),ids) and ids.min()>=0 and ids.max()<len(x)
    if r['split']=='val':assert np.array_equal(ids,np.arange(len(x)))
    atomic(folder/'x.npy',x)
    atomic(folder/'y.npy',y.astype(np.uint8))
    atomic(folder/'p.npy',scores.astype(np.float16))
    atomic(folder/'ids.npy',ids.astype('int32'))


def maps(args,k,r,stroke):
    g=r['split']
    if g=='extra' or (stroke and g=='train'):
        with np.load(args.refine/('muestra' if stroke else 'extra')/(k+'.npz')) as f:
            return f['ids'],f['scores']
    path=args.high/ALTA[:16] if stroke else Path('fase2/anatomia')
    return np.arange(r['depth']),np.load(path/(k+'.npy'))


def blood(args,ct,seg,k,r,dest):
    file=k+'.nii.gz'
    hu,a=read(ct,'label_192/images/'+file)
    sub,b=read(ct,'label_192/ground truths/'+file)
    assert hu.shape[1:]==(512,512) and aff2axcodes(a) in [('L','A','S'),('L','P','S')]
    assert r['flip']==(aff2axcodes(a)[1]=='A')
    if sub.shape!=hu.shape or not np.allclose(a,b,rtol=0,atol=.001):
        assert r['split']=='train'
        sub=np.full(hu.shape,255,np.uint8)
    else:
        assert np.isin(sub,range(6)).all()
    if r['split']=='extra':
        mask=np.where(sub>0,3,0).astype('uint8')
    else:
        mask,c=read(seg,'raw/BHSD/labels/'+file)
        if mask.shape!=hu.shape or not np.allclose(a,c,atol=.001):
            assert np.allclose(np.linalg.solve(a,c),np.diag([1,1,2,1]),atol=.001)
            hu,sub=hu[::2],sub[::2]
            mask=mask[:len(hu)]
    assert mask.shape==hu.shape==sub.shape and np.isin(mask,[0,1,2,3]).all()
    if r['flip']:hu,mask,sub=hu[:,::-1],mask[:,::-1],sub[:,::-1]
    with np.load(Path('prepared')/(k+'.npz')) as f:
        np.testing.assert_array_equal(f['image'],shrink(hu.clip(-20,120)).round())
        np.testing.assert_array_equal(f['labels'][:,2],shrink(mask==3,0))
    ids,scores=maps(args,k,r,False)
    y=np.stack([mask[ids],sub[ids]],axis=1)
    emit(dest,r,hu.clip(-1024,3071).round().astype('int16'),y,ids,scores)


def stroke(args,images,masks,k,r,dest):
    names=[f'{k}/{j:03d}.png' for j in range(r['depth'])]
    x=np.stack([pixels(images,'image/'+s) for s in names])
    label=np.stack([pixels(masks,'mask/'+s) for s in names])
    assert np.bincount(label.ravel(),minlength=6).tolist()==r['counts']
    with np.load(args.high/'datos'/(k+'.npz')) as f:
        np.testing.assert_array_equal(f['raw'],zoom(label,(1,320/512,320/512),order=0,prefilter=False))
        np.testing.assert_array_equal(f['hu'],np.rint(zoom(x.astype('float32'),(1,320/512,320/512),
                                      order=1,prefilter=False)/2.55-10))
    ids,scores=maps(args,k,r,True)
    raw=label[ids]
    emit(dest,r,x,np.stack([raw,np.zeros_like(raw)],axis=1),ids,scores)


def prepare(args):
    out=args.out/args.task
    out.mkdir(parents=True,exist_ok=True)
    is_stroke=args.task=='infarto'
    if is_stroke:
        verified(args.high/'infarto320.onnx',ALTA)
        img=Path('images.zip')
        ann=Path('1d08fFpEvK4D6YTKfRlNuv_OlIxigZxl6.zip')
        verified(img,IMG)
        verified(ann,MASK)
        records=aisd_partition()
        labels=zipfile.ZipFile(ann)
        assert len(records)==337
    else:
        img=args.bhsd
        verified(img,IMAGE_SHA)
        verified(Path('scene.zip'),SCENE_SHA)
        with zipfile.ZipFile('scene.zip') as scene:
            assert hashlib.sha256(scene.read('BleedScene3D/raw.zip')).digest()==hashlib.sha256(Path('prepared/raw.zip').read_bytes()).digest()
        labels=pyzipper.AESZipFile('prepared/raw.zip')
        labels.setpassword(b'BleedScene3D')
        _,rows=partition(False)
        records=[(k,r) for k,r in rows.items() if r['split'] in ('train','extra','val')]
        assert len(records)==149
    index=[]
    with zipfile.ZipFile(img) as images, labels:
        for j,(k,r) in enumerate(records):
            part='val' if r['split']=='val' else 'train'
            dest=out/part/k
            dest.mkdir(parents=True,exist_ok=True)
            if not (dest/'ids.npy').exists():
                (stroke if is_stroke else blood)(args,images,labels,k,r,dest)
            index.append([part,k,len(np.load(dest/'ids.npy'))])
            if j%20==0:print(args.task,j+1,len(records),flush=True)
    tmp=out/'index.part'
    tmp.write_text(json.dumps(index))
    tmp.replace(out/'index.json')
    print(args.task,'listo',[(part,sum(g==part for g,k,n in index),sum(n for g,k,n in index if g==part))
                            for part in ['train','val']],flush=True)


if __name__=='__main__':
    p=argparse.ArgumentParser()
    p.add_argument('task',choices=['sangre','infarto'])
    for name in ['out','bhsd','refine','high']:p.add_argument(name,type=Path)
    prepare(p.parse_args())
