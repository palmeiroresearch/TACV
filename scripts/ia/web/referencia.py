"""Referencia local de PyTorch para la prueba web. Nunca guardar salidas en el repositorio."""
from pathlib import Path
import argparse
import hashlib
import json
import sys
import numpy as np
import pydicom

ROOT=Path(__file__).resolve().parents[3]
sys.path.insert(0,str(ROOT/'scripts/ia/especialistas'))
from motor import prepare
from anatomia import stack,predict
from evaluar import load_model,masks
from desviacion import classify


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('dicom',type=Path)
    parser.add_argument('output',type=Path)
    parser.add_argument('--alta',type=Path,help='Checkpoint de 320 en vez de las dos redes de 192')
    parser.add_argument('--guardar-hu',type=Path,help='Volumen privado para la prueba adicional de 320')
    args=parser.parse_args()
    if args.guardar_hu and (not args.alta or args.guardar_hu.resolve().is_relative_to(ROOT)):
        raise ValueError('Requiere --alta y una ruta privada externa.')
    if args.output.resolve().is_relative_to(ROOT):
        raise ValueError('Guardar fuera del repositorio.')
    series=sorted((pydicom.dcmread(p) for p in args.dicom.glob('*.dcm')),
                  key=lambda d:float(d.ImagePositionPatient[2]))
    if not 10<=len(series)<=80 or len({d.SeriesInstanceUID for d in series})!=1:
        raise ValueError('Se requiere una sola serie compatible.')
    if not all(np.allclose(d.ImageOrientationPatient,[1,0,0,0,1,0]) and d.Modality=='CT'
               and not d.get('ContrastBolusAgent') and d.Rows==d.Columns==512 for d in series):
        raise ValueError('Usar una serie axial LPS sin contraste.')
    volume=np.stack([d.pixel_array.astype(np.float32)*float(d.RescaleSlope)+float(d.RescaleIntercept)
                     for d in series])
    registry=json.loads((ROOT/'scripts/ia/especialistas/registro.json').read_text())
    side=320 if args.alta else 192
    if args.alta:
        from alta import CHECKPOINT, THRESHOLDS
        registry={'infarto':dict(sha256=CHECKPOINT,thresholds=THRESHOLDS)}
    out=np.zeros((len(series),side,side),dtype=np.uint8)
    for name,spec in registry.items():
        stroke=name=='infarto'
        source=args.alta or Path(name+'.pt')
        if hashlib.sha256(source.read_bytes()).hexdigest()!=spec['sha256']:
            raise ValueError('Checkpoint no registrado')
        model,_=load_model(source)
        if args.alta:
            from scipy.ndimage import zoom
            grey=((volume+10)*2.55).clip(0,255).astype('uint8')
            scaled=zoom(grey.astype('float32'),(1,side/512,side/512),order=1,prefilter=False)
            hu=np.rint(scaled/2.55-10)
            if args.guardar_hu:
                with args.guardar_hu.open('xb') as private:
                    private.write(hu.astype('<i2').tobytes())
        else:
            hu=prepare(volume,stroke)
        scores=predict(model,stack(hu)).numpy()
        binary=masks(scores,spec['thresholds'],stroke)
        if not stroke:
            print('Desviación',classify(binary,spec['shift']))
        for i in range(3):
            out|=binary[:,i].astype('uint8')<<(3*stroke+i)
    with args.output.open('xb') as file:
        file.write(out.tobytes())


if __name__=='__main__':
    main()
