"""Máscara de control del patrón agudo desde la serie DICOM preparada por referencia.py."""
import json
import sys
from pathlib import Path
import numpy as np
from entrenar_contexto import bridge,describe
from anatomia import predict,stack
from evaluar import load_model

out,high,volume=map(Path,sys.argv[1:])
if out.resolve().is_relative_to(Path(__file__).resolve().parents[3]):
    raise ValueError('Guardar fuera del repositorio')
settings=json.loads((out/'agudo-val.json').read_text())
hu=np.fromfile(volume,'<i2').reshape(-1,320,320)
p=predict(load_model(high/'mejor.pt')[0],stack(hu)).numpy()
ch=p[:,1].reshape(len(hu),-1).astype(float)
idx=np.where(ch>settings['gate'])
with bridge(out/'agudo.json') as proc:
    v=describe(proc,hu,np.arange(len(hu)),p,idx).ravel().astype(float)
mask=np.zeros_like(ch,dtype=bool)
mask[idx]=v>settings['threshold']
mask[mask.sum(1)<settings['minimum']]=False
mask.astype('uint8').tofile(out/'acute.bin')
print('Píxeles marcados',mask.sum())
