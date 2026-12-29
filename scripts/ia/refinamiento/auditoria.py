"""Genera dos archivos privados para verificar el worker de Chromium con un BHSD real."""
import sys
import json
from pathlib import Path
import numpy as np
from predecir import partition,load
from anatomia import predict,stack
from entrenar_contexto import bridge,describe
from evaluar import count,summary

folder,rows=partition(False)
key,=[k for k,r in rows.items() if r['split']=='audit']
out=Path(sys.argv[1])
if out.resolve().is_relative_to(Path(__file__).resolve().parents[3]):
    raise ValueError('Guardar fuera del repositorio')
settings=json.loads((out/'sangre-val.json').read_text())
with np.load(folder/(key+'.npz')) as f:
    hu=f['image']
    truth=f['labels'][:,2].astype(bool)
p=predict(load('anatomia'),stack(hu)).numpy()
ch=p[:,2].reshape(len(hu),-1).astype(float)
idx=np.where((ch>0.04)&(ch.max(1)[:,None]>settings['gate']))
with bridge(out/'sangre.json') as proc:
    y=describe(proc,hu,np.arange(len(hu)),p,idx).ravel().astype(float)
mask=np.zeros_like(ch,dtype=bool)
mask[idx]=y>settings['threshold']
mask[mask.sum(1)<settings['minimum']]=False
assert mask.any()
hu.astype('<i2').tofile(out/'audit.hu')
mask.astype('uint8').tofile(out/'audit.bin')
for layer in (ch>.3,mask):
    print(summary(np.stack([count(layer.reshape(hu.shape),truth)])))
