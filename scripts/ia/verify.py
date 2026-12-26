"""Check deployed WASM outputs against the PyTorch outputs saved by evaluate.py."""
from evaluate import masks,split
from pathlib import Path
import json,numpy as np,subprocess
best=json.loads(Path('selection.json').read_text())
count=0
err=0
for i in split['test']:
    image=np.load(f'small/{i}.npz')['img']
    reference=np.load(f'small/{i}_v2.npz')['score']
    js=subprocess.run(['node',Path(__file__).with_suffix('.cjs')],input=image.tobytes(),stdout=subprocess.PIPE,check=True)
    scores=np.frombuffer(js.stdout,dtype=np.dtype([('probs','<f4',(130,130)),('mask','u1',(130,130))]))
    error=np.abs(reference-scores['probs']).max()
    err=max(error,err)
    assert np.all(scores['mask']==masks(reference,best['threshold'],best['minCells'])),i
    count+=len(image)
    print(i,count,float(error),flush=True)
print(count,'cortes con máscaras idénticas. Máxima diferencia entre puntuaciones',float(err))
