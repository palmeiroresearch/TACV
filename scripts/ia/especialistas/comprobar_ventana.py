"""Check AISD DICOM conversion without copying identifying headers."""
from io import BytesIO
from pathlib import Path
import argparse
import re
import tarfile
import zipfile
from collections import Counter

import numpy as np
from PIL import Image
import pydicom


def members(path):
    if path.suffix=='.zip':
        with zipfile.ZipFile(path) as z:
            for f in z.infolist():
                if f.file_size>2048:
                    yield f.filename,z.read(f)
    else:
        with tarfile.open(path,'r|gz') as z:
            for f in z:
                if f.isfile() and f.size>2048:
                    yield f.name,z.extractfile(f).read()


def window(hu):
    return np.clip((hu.astype(np.float32)+10)*2.55,0,255).astype(np.uint8)


def check(images,archives):
    c=Counter()
    tags=['Modality','InstanceNumber','Rows','Columns','BitsAllocated','BitsStored','HighBit',
          'PixelRepresentation','SamplesPerPixel','PhotometricInterpretation','RescaleSlope',
          'RescaleIntercept','PixelData']
    with zipfile.ZipFile(images) as ref:
        keys=set(ref.namelist())
        for file in archives:
            for name,raw in members(file):
                case=re.search(r'/(\d{7})/',name)
                if not case or raw[128:132]!=b'DICM':
                    continue
                ds=pydicom.dcmread(BytesIO(raw),specific_tags=tags)
                if ds.get('Modality')!='CT':
                    continue
                c['ct']+=1
                if 'InstanceNumber' not in ds or 'RescaleIntercept' not in ds or 'RescaleSlope' not in ds:
                    c['missing_metadata']+=1
                    continue
                entry=f'image/{case[1]}/{int(ds.InstanceNumber)-1:03}.png'
                if entry not in keys:
                    c['missing_png']+=1
                    continue
                ct=ds.pixel_array.astype('float32')*float(ds.RescaleSlope)+float(ds.RescaleIntercept)
                image=np.asarray(Image.open(BytesIO(ref.read(entry))))
                if image.ndim==3:
                    image=image[...,0]
                if image.shape!=ct.shape:
                    c['shape']+=1
                    continue
                diff=np.abs(image.astype(np.int16)-window(ct))
                c['exact' if diff.max()==0 else 'within_one' if diff.max()<=1 else 'different']+=1
            print(dict(c),flush=True)


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('images',type=Path)
    parser.add_argument('archives',nargs='+',type=Path)
    check(**vars(parser.parse_args()))
