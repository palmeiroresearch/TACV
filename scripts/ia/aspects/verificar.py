"""Prueba de regresión del lector int16 y la orientación de las máscaras."""
from pathlib import Path
import subprocess,sys,json
import numpy as np
root=Path(sys.argv[1])
here=Path(__file__).resolve().parent
rows=json.loads(Path('ischemia/cases.json').read_text())
for group in ['train','val']:
    key=next(k for k,r in rows.items() if r['split']==group)
    with np.load(root/'datos'/(key+'.npz')) as f:
        hu=f['hu'].astype('<i2')
    reader=(here/'map.cjs').read_text()
    # Dos rutas independientes, bytes de la tubería y números JSON.
    via_bytes=subprocess.check_output(['node',here/'map.cjs'],input=hu.tobytes())
    assert len(via_bytes)==2*(102400+1)
    offset=reader.index('const bytes=')
    end=reader.index('const levels=')
    direct=reader[:offset]+'const hu=Int16Array.from(JSON.parse(fs.readFileSync(0,"utf8")));\n'+reader[end:]
    via_values=subprocess.check_output(['node','-e',direct],cwd=here,input=json.dumps(hu.ravel().tolist()).encode())
    assert via_bytes==via_values
    data=np.frombuffer(via_values,'uint8').reshape(2,-1)
    assert 0<=data[0,0]<data[1,0]<len(hu)
    print(group,'int16, geometría y orientación estables')
