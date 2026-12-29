from pathlib import Path
import json,subprocess,sys
import numpy as np

base=Path(sys.argv[1])
out=base/'model'
report=json.loads((out/'resultados.json').read_text())
models=[out/(k+'.json') for k in report['orden']]
thresholds=np.array([json.loads(p.read_text())['threshold'] for p in models])
for part in ('val','test'):
    rows=[]
    for r in json.loads((base/'selected').read_text()):
        if r['part']!=part:continue
        with np.load(base/'features'/(r['patient']+'.npz')) as f:
            x=f['x']
        rows.extend([np.array([len(x)],'<f4').tobytes(),x.astype('<f4').tobytes()])
    buf=subprocess.check_output(['node',Path(__file__).with_suffix('.cjs'),*models],input=b''.join(rows))
    js=np.frombuffer(buf,'<f8').reshape(-1,5)
    ref=np.column_stack([np.load(out/(part+str(j)+'.npy')) for j in range(5)])
    print(part,len(js),np.abs(js-ref).max(),np.sum((js>=thresholds)!=(ref>=thresholds)))
    np.testing.assert_allclose(js,ref,atol=1e-10,rtol=0)
    np.testing.assert_array_equal(js>=thresholds,ref>=thresholds)
