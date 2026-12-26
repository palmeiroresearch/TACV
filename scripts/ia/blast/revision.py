"""Create a local HTML review of axial images and masks. Contains image data."""
import base64
import json
from pathlib import Path
import struct
import zlib

import numpy as np
import SimpleITK as sitk


def png(pixels):
    def chunk(tag, data):
        return struct.pack('>I',len(data))+tag+data+struct.pack('>I',zlib.crc32(tag+data))
    h,w = pixels.shape[:2]
    header = struct.pack('>IIBBBBB',w,h,8,2,0,0,0)
    raw = b''.join(b'\0'+row.tobytes() for row in pixels)
    image = (b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',header)+chunk(b'IDAT',zlib.compress(raw,3))
             +chunk(b'IEND',b''))
    return base64.b64encode(image).decode('ascii')


def review(file, image, result, truth, schema):
    def axial(volume):
        return sitk.GetArrayFromImage(sitk.DICOMOrient(volume,'LPS'))
    grey = np.clip((axial(image)+10)*255/100,0,255).astype('uint8')
    masks = axial(result)
    if truth is None:
        target = np.zeros_like(masks)
    else:
        label = sitk.GetImageFromArray(truth)
        label.CopyInformation(image)
        target = axial(label)
    data = dict(ref=schema, slices=[], flags=[], annotated=[])
    for g,p,r in zip(grey,masks,target):
        data['slices'].append(png(np.stack([g,p,r],axis=2)))
        data['flags'].append(np.unique(p[p>0]).tolist())
        data['annotated'].append(bool(np.any(r)))
    template = Path(__file__).with_name('revision.tpl').read_text(encoding='utf8')
    file.write_text(template.replace('/*PAYLOAD*/null',json.dumps(data,separators=(',',':'))),encoding='utf8')
