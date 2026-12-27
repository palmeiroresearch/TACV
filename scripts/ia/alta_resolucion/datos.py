"""AISD 320. Solo desarrollo, sin abrir imágenes de prueba o auditoría."""
from pathlib import Path
import json, sys, zipfile, hashlib
import numpy as np
from scipy.ndimage import zoom
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'especialistas'))
from preparar_aisd import IMG,MASK,verified,pixels,PREVIOUS

N=320
def partition():
    rows=json.loads(Path('ischemia/cases.json').read_text())
    test=set(json.loads((Path(__file__).resolve().parents[1]/'especialistas/aisd_test.json').read_text()))
    eligible=set(rows)-test-PREVIOUS
    val=set(sorted(eligible,key=lambda k:hashlib.sha256(('tacv-4731-'+k).encode()).digest())[:36])
    if len(eligible)!=337 or any(rows[k]['split']!=('val' if k in val else 'train') for k in eligible):
        raise ValueError('Partición incompatible')
    return [(k,rows[k]) for k in sorted(eligible)]


def prepare(out,images,masks):
    verified(images,IMG)
    verified(masks,MASK)
    out.mkdir(exist_ok=True,parents=True)
    with zipfile.ZipFile(images) as x,zipfile.ZipFile(masks) as y:
        for i,(k,row) in enumerate(partition()):
            file=out/(k+'.npz')
            if file.exists():
                continue
            names=[f'{k}/{j:03d}.png' for j in range(row['depth'])]
            gray=np.stack([pixels(x,'image/'+n) for n in names])
            labels=np.stack([pixels(y,'mask/'+n) for n in names])
            if np.bincount(labels.ravel(),minlength=6).tolist()!=row['counts']:
                raise ValueError('Anotaciones discordantes')
            size=(1,N/512,N/512)
            hu=np.rint(zoom(gray.astype('float32'),size,order=1,prefilter=False)/2.55-10).astype('int8')
            raw=zoom(labels,size,order=0,prefilter=False)
            temp=file.with_suffix('.tmp.npz')
            np.savez(temp,hu=hu,raw=raw)
            temp.replace(file)
            if not i or (i+1)%25==0: print('Series preparadas',i+1,flush=True)
    print('Datos listos',len(partition()),flush=True)

if __name__=='__main__':
    prepare(*map(Path,sys.argv[1:]))
