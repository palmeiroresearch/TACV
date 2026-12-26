"""Create a local HTML review of axial images and masks. Contains image data."""
import base64
import json
from pathlib import Path
import struct
import zlib

import numpy as np



def png(pixels):
    def chunk(tag, data):
        return struct.pack('>I',len(data))+tag+data+struct.pack('>I',zlib.crc32(tag+data))
    h,w = pixels.shape[:2]
    header = struct.pack('>IIBBBBB',w,h,8,2,0,0,0)
    raw = b''.join(b'\0'+row.tobytes() for row in pixels)
    image = (b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',header)+chunk(b'IDAT',zlib.compress(raw,3))
             +chunk(b'IEND',b''))
    return base64.b64encode(image).decode('ascii')



NAMES={'ventriculos':'Ventrículos','linea_media':'Línea media','sangre':'Hemorragia',
       'infarto_visible':'Infarto visible, cualquier antigüedad','agudo':'Patrón agudo','remoto':'Patrón antiguo · baja sensibilidad'}


def review(file,volume,layers,summary,reference=None):
    grey = np.clip((volume+10)*2.55,0,255).astype(np.uint8)
    code = np.zeros_like(grey)
    target = np.zeros_like(grey)
    data = dict(ref=reference is not None,slices=[],flags=[],annotated=[],
                names=[NAMES[k] for k in layers], keys=list(layers), shift=summary['desviacion'])
    for i,(key,mask) in enumerate(layers.items()):
        code[mask]|=1<<i
        if reference is not None and key in reference:
            target[reference[key].astype(bool)]|=1<<i
    for g,p,r in zip(grey,code,target):
        data['slices'].append(png(np.stack([g,p,r],axis=2)))
        data['flags'].append([i+1 for i in range(len(layers)) if np.any(p&(1<<i))])
        data['annotated'].append(int(np.bitwise_or.reduce(r.ravel())))
    template = Path(__file__).with_name('revision.tpl').read_text(encoding='utf8')
    file.write_text(template.replace('/*PAYLOAD*/null',json.dumps(data,separators=(',',':'))),encoding='utf8')
