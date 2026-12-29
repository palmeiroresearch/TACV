"""Reproducir desde una copia local autorizada de RSNA ICH Original Size PNGs."""
from pathlib import Path
import json,sys,zipfile,io
import numpy as np
from PIL import Image


def build(base,path):
    dest=base/'cases'
    dest.mkdir(exist_ok=True)
    cases=json.loads((base/'selected').read_text())
    with zipfile.ZipFile(path) as src:
        items={i.filename.split('-')[-1][:-4]:i for i in src.filelist if i.filename.endswith('.png')}
        for record in cases:
            out=dest/(record['patient']+'.npz')
            if out.exists():
                continue
            files=[items[r[1]] for r in record['rows']]
            root='/'+record['patient']+'/'+record['study']+'/'
            assert all(root in f.filename for f in files)
            data=np.stack([np.asarray(Image.open(io.BytesIO(src.read(i)))) for i in files])
            assert data.dtype==np.uint8 and data.shape==(len(files),512,512)
            tmp=out.with_suffix('.tmp.npz')
            np.savez_compressed(tmp,v=data)
            tmp.replace(out)


if __name__=='__main__':
    build(*map(Path,sys.argv[1:]))
