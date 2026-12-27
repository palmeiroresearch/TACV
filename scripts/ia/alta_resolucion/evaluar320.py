"""Comparación a 512 píxeles sobre las referencias originales, sin modificar el visor."""
import hashlib, json, sys, zipfile, time
from pathlib import Path
import numpy as np
import onnxruntime as ort
from datos import N,partition,zoom
from preparar_aisd import IMG,MASK,verified,pixels
from desviacion import masks

OUT=Path(sys.argv[1]).resolve()
BASE=Path(__file__).resolve().parents[1]/'especialistas'
META=json.loads((OUT/'exportacion.json').read_text())
CACHE=OUT/META['sha256'][:16]
CACHE.mkdir(exist_ok=True)
ORIGINAL=[.5,.5,.4]
MASKZIP='1d08fFpEvK4D6YTKfRlNuv_OlIxigZxl6.zip'


def infer(session,hu):
    x=(hu.astype('float32').clip(-15,110)-39)/27
    out=[]
    for z in range(len(x)):
        inp=x[[max(z-1,0),z,min(z+1,len(x)-1)]][None]
        a=session.run(['prob'],{'ct':inp})[0][0]
        b=session.run(['prob'],{'ct':inp[:,:,:,::-1].copy()})[0][0]
        out.append((a+b[:,:,::-1])*.5)
    p=np.stack(out)
    if not np.isfinite(p).all():
        raise ValueError('Predicción inválida')
    return p


def predict(group):
    model=OUT/'infarto320.onnx'
    if hashlib.sha256(model.read_bytes()).hexdigest()!=META['sha256']:
        raise ValueError('ONNX no registrado')
    opts=ort.SessionOptions()
    opts.intra_op_num_threads=4
    opts.add_session_config_entry('session.intra_op.allow_spinning','0')
    session=ort.InferenceSession(str(model),opts,providers=['CPUExecutionProvider'])
    start=time.monotonic()
    with zipfile.ZipFile('images.zip') as src:
        for i,(k,d) in enumerate(cases(group),1):
            path=CACHE/(k+'.npy')
            if path.exists():
                continue
            if group=='val':
                with np.load(OUT/'datos'/(k+'.npz')) as rec:
                    hu=rec['hu']
            else:
                gray=np.stack([pixels(src,f'image/{k}/{j:03d}.png') for j in range(d)])
                hu=np.rint(zoom(gray.astype('float32'),(1,N/512,N/512),order=1,prefilter=False)/2.55-10)
            scores=infer(session,hu)
            tmp=path.with_suffix('.tmp.npy')
            np.save(tmp,scores)
            tmp.replace(path)
            print(group,i,round(time.monotonic()-start,1),flush=True)


def cases(group):
    allrows=json.loads(Path('ischemia/cases.json').read_text())
    dev=dict(partition())
    test=set(json.loads((BASE/'aisd_test.json').read_text()))
    keys=sorted(k for k,row in allrows.items() if row['split']==group)
    if test.intersection(dev) or len(test)!=52 or (group=='val' and len(keys)!=36) or (group=='test' and set(keys)!=test):
        raise ValueError('Separación por paciente no válida')
    return [(k,allrows[k]['depth']) for k in keys]


if __name__=='__main__':
    verified('images.zip',IMG)
    verified(MASKZIP,MASK)
    predict('val')
    from comparar320 import calibrate,compare
    settings=calibrate(OUT,CACHE,cases('val'),MASKZIP)
    predict('test')
    compare(OUT,CACHE,cases('test'),MASKZIP,settings)
