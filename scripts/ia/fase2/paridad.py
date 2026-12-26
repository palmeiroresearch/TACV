"""Prueba real de paridad del posprocesamiento, mismos tensores de entrada en ambos motores."""
import argparse
from pathlib import Path
import json
import subprocess
import numpy as np
from predecir import CONFIG,partition
from desviacion import masks
from desplazamiento import geometry,score

NODE=Path(__file__).with_suffix('.cjs')


def run(name,group):
    stroke=name=='infarto'
    folder,rows=partition(stroke)
    specfile=Path('fase2')/('remoto.json' if stroke else 'shift.json')
    spec=json.loads(specfile.read_text())
    if stroke:
        from remoto import studies,remove_small
        references=studies(group,spec)
    else:
        model=spec['coeficientes']
    n=0
    depth=0
    delta=0
    for key,row in rows.items():
        if row['split']!=group:
            continue
        pred=np.load(Path('fase2')/name/(key+'.npy'))
        if stroke:
            with np.load(folder/(key+'.npz')) as rec:
                data=rec['image'].astype('<i2').tobytes()+pred.astype('<f4').tobytes()
        else:
            m=masks(pred,CONFIG[name]['thresholds'],False)
            data=(m[:,0]+2*m[:,1]+4*m[:,2]).astype('uint8').tobytes()
        out=subprocess.check_output(['node',NODE,name,specfile],input=data)
        n+=1
        depth+=len(pred)
        if stroke:
            actual=np.frombuffer(out,dtype='uint8').reshape(-1,192,192)
            ref=remove_small(next(references)[0]>spec['threshold'],spec['minimum'])
            delta+=int((ref!=actual).sum())
        else:
            vec,flag=json.loads(out)
            target=geometry(m)
            if target is None:
                assert vec is None and flag is None
            else:
                np.testing.assert_allclose(target,vec,atol=1e-9,rtol=0)
                delta+=int(flag!=(score(model,target)>=model['threshold']))
    assert n=={True:{'val':36,'test':52},False:{'val':10,'test':39}}[stroke][group]
    print(name,group,n,depth,delta,flush=True)
    if delta:
        raise ValueError('Salidas distintas')


if __name__=='__main__':
    p=argparse.ArgumentParser()
    p.add_argument('name',choices=['anatomia','infarto'])
    p.add_argument('group',choices=['val','test'])
    a=p.parse_args()
    run(a.name,a.group)
    from continuidad import cases,grow
    source=Path('fase2')/('continuidad-'+a.name+'.json')
    settings=json.loads(source.read_text())
    if settings['candidato']:
        n=0
        for scores,_,_ in cases(a.name,a.group):
            out=subprocess.check_output(['node',NODE,'continuidad',source],input=scores.astype('<f4').tobytes())
            expected=next(grow(scores,settings['low'],[settings['high']]))
            np.testing.assert_array_equal(np.frombuffer(out,'uint8'),expected.ravel())
            n+=1
        print('Continuidad 3D',a.name,n,'OK')
