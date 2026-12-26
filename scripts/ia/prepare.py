from pathlib import Path
import csv,hashlib,json
import nibabel as nb
import numpy as np
from concurrent.futures import ThreadPoolExecutor
data=Path('data')
dest=Path('small')
dest.mkdir(exist_ok=True)
rows=list(csv.DictReader((data/'hemorrhage_diagnosis.csv').open(encoding='utf-8-sig')))
def readvol(path):
    return np.asarray(nb.load(path).dataobj).transpose(2,1,0)
def run(i):
    vol=readvol(data/f'{i:03}_brain_CT.nii.gz')
    assert vol.shape[1:]==(650,650) and np.isfinite(vol).all()
    # Invertir el min-max del repositorio. NO interpretar como UH.
    img=np.rint((vol+1024)*(255/4095)).clip(0,255).astype('uint8')
    h=hashlib.sha256(img).hexdigest()
    del vol
    maskfile=data/f'{i:03}_brain_ROI.nii.gz'
    mask=readvol(maskfile) if maskfile.exists() else np.zeros_like(img)
    assert mask.shape==img.shape and mask.max()<=1
    actual=set(np.flatnonzero(mask.any(axis=(1,2)))+1)
    labels=set(int(row['SliceNumber']) for row in rows if int(row['PatientNumber'])==i and int(row['No_Hemorrhage'])==0)
    if actual!=labels:
        raise ValueError(f'Máscara y etiquetas incompatibles en CT-ICH {i}')
    reduced=img.reshape(len(img),130,5,130,5).mean(axis=(2,4)).round().astype('uint8')
    roi=mask.reshape(len(mask),130,5,130,5).sum(axis=(2,4)).astype('uint8')
    np.savez(dest/f'{i}.npz',img=reduced,roi=roi)
    return dict(id=i,slices=len(img),positive=len(actual),labels=len(labels),mismatch=len(actual^labels),sha=h)
if __name__=='__main__':
    with ThreadPoolExecutor(3) as p: patients=list(p.map(run,range(49,131)))
    assert len(set(p['sha'] for p in patients))==82
    Path('cases.json').write_text(json.dumps(patients))
    print(len(patients),sum(p['slices'] for p in patients),sum(p['positive'] for p in patients),sum(p['positive']>0 for p in patients))
