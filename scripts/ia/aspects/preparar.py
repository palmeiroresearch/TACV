"""Proyecciones aproximadas sobre TC reales AISD. Ninguna etiqueta ASPECTS clínica."""
from pathlib import Path
import subprocess,sys,time,zipfile,json,hashlib
import numpy as np
from scipy.ndimage import zoom
import onnxruntime as ort
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'especialistas'))
from preparar_aisd import pixels,verified,IMG,MASK

HERE=Path(__file__).resolve().parent
SHA='52b27a401aa28657bfcc876c056276dc79828c334666240e33afe1766bbcdbb7'
high,sampled,out=map(Path,sys.argv[1:])
out.mkdir(exist_ok=True,parents=True)
model=high/'infarto320.onnx'
assert hashlib.sha256(model.read_bytes()).hexdigest()==SHA
opts=ort.SessionOptions()
opts.intra_op_num_threads=3
opts.add_session_config_entry('session.intra_op.allow_spinning','0')
net=ort.InferenceSession(str(model),opts,providers=['CPUExecutionProvider'])
rows=json.loads(Path('ischemia/cases.json').read_text())
maskzip='1d08fFpEvK4D6YTKfRlNuv_OlIxigZxl6.zip'
verified('images.zip',IMG)
verified(maskzip,MASK)
start=time.monotonic()
images=zipfile.ZipFile('images.zip')
masks=zipfile.ZipFile(maskzip)
for group,n in [('train',301),('val',36),('test',52)]:
    keys=[k for k,r in rows.items() if r['split']==group]
    assert len(keys)==n
    for j,k in enumerate(keys,1):
        dest=out/(k+'.npz')
        if dest.exists(): continue
        if group=='test':
            names=[f'{k}/{z:03d}.png' for z in range(rows[k]['depth'])]
            gray=np.stack([pixels(images,'image/'+s) for s in names])
            labels=np.stack([pixels(masks,'mask/'+s) for s in names])
            hu=np.rint(zoom(gray.astype('float32'),(1,.625,.625),order=1,prefilter=False)/2.55-10)
            raw=zoom(labels,(1,.625,.625),order=0,prefilter=False)
        else:
            with np.load(high/'datos'/(k+'.npz')) as f:
                hu,raw=f['hu'],f['raw']
        buf=subprocess.check_output(['node',HERE/'map.cjs'],input=hu.astype('<i2').tobytes())
        if buf:
            data=np.frombuffer(buf,'uint8').reshape(2,102401)
            ids=data[:,0].astype(int)
            maps=data[:,1:].reshape(2,320,320)
            probs=[]
            if group=='train':
                with np.load(sampled/(k+'.npz')) as f:
                    cache=dict(zip(f['ids'],f['scores']))
                x=(hu.astype('float32')-39)/27
                for z in ids:
                    if z in cache:
                        probs.append(cache[z])
                        continue
                    a=x[[max(0,z-1),z,min(z+1,len(x)-1)]][None]
                    scores=lambda v:net.run(['prob'],{'ct':v})[0][0]
                    probs.append((scores(a)+scores(a[:,:,:,::-1].copy())[:,:,::-1])*.5)
                probs=np.stack(probs)
            else:
                probs=np.load(high/SHA[:16]/(k+'.npy'),mmap_mode='r')[ids]
            values=dict(ids=ids,maps=maps,hu=hu[ids].astype('int16'),raw=raw[ids],p=probs)
        else:
            values=dict(ids=np.array([]))
        temp=dest.with_suffix('.tmp.npz')
        np.savez(temp,**values)
        temp.replace(dest)
        if j%20==0 or j in (1,n):print(group,j,round(time.monotonic()-start,1),flush=True)
