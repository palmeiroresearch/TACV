"""Prepare BHSD and BleedScene3D, keeping subjects separated by partition."""
import argparse
import gzip
import hashlib
import json
import zipfile
from pathlib import Path
import nibabel as nib
import numpy as np
import pyzipper
from scipy.ndimage import zoom

EXTERNAL = 'ID_05331dc6_ID_47213b7e2e'
IMAGE_SHA = '582bf184af993541a4958a4d209a6a44e3bbe702a5daefaf9fb1733a4e7a6e39'
SCENE_SHA = '41cb9dec79a4c795b806ac4524e6f56b369ae9aeb2a81d459afccd2030d36035'


def verified(path, expected):
    with open(path,'rb') as f:
        if hashlib.file_digest(f,'sha256').hexdigest()!=expected:
            raise ValueError('Archivo de referencia distinto del previsto')


def read(archive, name):
    obj=nib.Nifti1Image.from_bytes(gzip.decompress(archive.read(name)))
    data=np.asarray(obj.dataobj)
    if data.ndim!=3 or not np.isfinite(data).all():
        raise ValueError(name)
    return data.transpose(2,1,0), obj.affine


def shrink(a, order=1):
    return zoom(a.astype(np.float32),(1,192/a.shape[1],192/a.shape[2]),order=order,prefilter=False)


def prepare(images, annotations, out):
    verified(images,IMAGE_SHA)
    verified(annotations,SCENE_SHA)
    out.mkdir(exist_ok=True)
    with zipfile.ZipFile(annotations) as pack:
        raw=out/'raw.zip'
        raw.write_bytes(pack.read('BleedScene3D/raw.zip'))
    with pyzipper.AESZipFile(raw) as z,zipfile.ZipFile(images) as ct:
        z.setpassword(b'BleedScene3D')  # Published with the dataset.
        base='raw/BHSD/'
        split=json.loads(z.read(base+'split.json'))
        split['train'].remove(EXTERNAL)
        split['audit']=[EXTERNAL]
        ids={x.split('/')[-1][:-7] for x in ct.namelist() if x.startswith('label_192/images/ID') and x.endswith('.nii.gz')}
        assigned={x for group in split.values() for x in group}
        if len(ids)!=192 or len(assigned)!=100 or not assigned<=ids:
            raise ValueError('Identificadores de volumen incompatibles')
        split['extra']=sorted(ids-assigned)
        subjects={}
        records={}
        for group,keys in split.items():
            for k in keys:
                subject=k.split('_')[1]
                part='train' if group=='extra' else group
                if k in records or subjects.setdefault(subject,part)!=part:
                    raise ValueError('Solapamiento entre particiones')
                file=k+'.nii.gz'
                hu,aff=read(ct,'label_192/images/'+file)
                ref,aff2=read(ct,'label_192/ground truths/'+file)
                if hu.shape!=ref.shape or not np.allclose(aff,aff2,atol=1e-3):
                    if group=='extra':
                        print('Excluded unmatched geometry',k,flush=True)
                        continue
                    # For annotated cases the three targets all come from BleedScene3D.
                orientation=nib.aff2axcodes(aff)
                if orientation not in [('L','A','S'),('L','P','S')]:
                    raise ValueError(f'Orientación {orientation} en {k}')
                y=np.zeros((len(hu),3,192,192),np.uint8)
                shift=None
                if group!='extra':
                    labels,aff3=read(z,base+'labels/'+file)
                    if labels.shape!=hu.shape or not np.allclose(aff,aff3,atol=1e-3):
                        # Six volumes have been sampled at twice the original z spacing.
                        transform = np.linalg.solve(aff,aff3)
                        if not np.allclose(transform,np.diag([1,1,2,1]),atol=1e-3):
                            raise ValueError('Geometría de BleedScene3D '+k+' '+str(transform))
                        labels=labels[:len(hu[::2])]
                        hu=hu[::2]
                        aff=aff3
                        y=y[:len(hu)]
                    for i in (1,2):
                        y[:,i-1]=shrink(labels==i,0)
                    ref=labels==3
                    ann=json.loads(z.read(base+'psgg/'+k+'.json'))
                    shift=int(any(r['id']==1 for r in ann['relations']))
                y[:,2]=shrink(ref>0,0)
                if orientation[1]=='A':
                    hu,y=hu[:,::-1],y[:,:,::-1]
                x=shrink(hu.clip(-20,120)).round().astype(np.int16)
                np.savez(out/(k+'.npz'),image=x,labels=y)
                records[k]=dict(split=group,shift=shift,depth=len(x),spacing=nib.affines.voxel_sizes(aff).tolist(),flip=orientation[1]=='A')
            print(group,len(keys),flush=True)
        (out/'cases.json').write_text(json.dumps(records,indent=2))


if __name__=='__main__':
    p=argparse.ArgumentParser()
    for arg in ['images','annotations','out']:
        p.add_argument(arg,type=Path)
    a=p.parse_args()
    prepare(a.images,a.annotations,a.out)
