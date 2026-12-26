"""TACV offline research pipeline. Only for de-identified noncontrast head CT."""
import argparse
import json
import os
from pathlib import Path
import numpy as np
import SimpleITK as sitk
from motor import NAME, SHA, predict

CLASSES = {1:'intraparenquimatosa',2:'extraaxial',3:'edema_perilesional',4:'intraventricular'}


def reference(path, image, schema):
    ref = sitk.ReadImage(str(path))
    if (ref.GetNumberOfComponentsPerPixel()!=1 or ref.GetSize()!=image.GetSize()
            or not ref.IsSameImageGeometryAs(image, 1e-4, 1e-5)):
        raise ValueError('La geometría de la referencia no coincide con el TAC.')
    arr = sitk.GetArrayFromImage(ref)
    labels = [0,1,2,3,4] if schema == 'blast' else [0,1,2,3,4,5]
    if not np.isin(arr,labels).all():
        raise ValueError('Etiquetas inesperadas en la referencia.')
    return arr.astype(np.uint8)


def measure(mask, truth, voxel_ml):
    p, r = int(mask.sum()), int(truth.sum())
    overlap = int((mask & truth).sum())
    marked = mask.any(axis=(1,2))
    positive = truth.any(axis=(1,2))
    return dict(pred_ml=round(p*voxel_ml,3), ref_ml=round(r*voxel_ml,3),
                dice=round(2*overlap/(r+p),5) if r+p else None,
                sensibilidad_voxel=round(overlap/r,5) if r else None,
                precision_voxel=round(overlap/p,5) if p else None,
                cortes_ref=int(positive.sum()), cortes_marcados=int(marked.sum()),
                cortes_con_interseccion=int((mask&truth).any(axis=(1,2)).sum()),
                cortes_negativos_marcados=int((marked&~positive).sum()))


def report(pred, ref, schema, spacing):
    voxel_ml = np.prod(spacing)/1000
    summary = dict(modelo='BLAST-CT 2.1.0 × 12', sha256=SHA, uso='Solo investigación',
                   referencia=schema if ref is not None else None, clases={})
    for label, name in CLASSES.items():
        mask = pred==label
        summary['clases'][name] = dict(ml=round(mask.sum()*voxel_ml,3),
                                        cortes=(np.flatnonzero(mask.any(axis=(1,2)))+1).tolist())
    if ref is not None:
        hemorrhage = np.isin(pred,[1,2,4])
        truth = np.isin(ref,[1,2,4]) if schema=='blast' else ref>0
        metrics = {'sangre_total':measure(hemorrhage,truth,voxel_ml)}
        # BHSD separates epidural, subarachnoid and subdural. Do not score
        # them individually against a single extra-axial output channel.
        match = {1:1,2:2,3:3,4:4} if schema=='blast' else {1:2,4:3}
        for k,v in match.items():
            metrics[CLASSES[k]] = measure(pred==k,ref==v,voxel_ml)
        summary['comparacion'] = metrics
    return summary


def write_results(out, image, result, ref, schema):
    pred = sitk.GetArrayFromImage(result)
    if not image.IsSameImageGeometryAs(result) or not np.isin(pred,[0,1,2,3,4]).all():
        raise ValueError('Máscara incompatible con el TAC.')
    summary = report(pred, ref, schema, image.GetSpacing())
    out.mkdir(parents=True, exist_ok=False)
    sitk.WriteImage(result,str(out/'segmentacion.nii.gz'))
    (out/'resultado.json').write_text(json.dumps(summary,indent=2,ensure_ascii=False,
                                                 allow_nan=False)+'\n',encoding='utf8')
    return summary


if __name__=='__main__':
    parser = argparse.ArgumentParser(description='TACV · Solo investigación con TAC craneal sin contraste anonimizado en UH.')
    parser.add_argument('imagen',type=Path)
    parser.add_argument('salida',type=Path)
    parser.add_argument('--visor',action='store_true',help='Incluir un HTML local que contiene imágenes del estudio')
    parser.add_argument('--modelo',type=Path,default=Path(__file__).with_name(NAME))
    parser.add_argument('--referencia',type=Path)
    parser.add_argument('--etiquetas',choices=['blast','bhsd'])
    parser.add_argument('--hilos',type=int,default=min(os.cpu_count() or 1,4))
    parser.add_argument('--bloque',type=int,choices=[30,45,60,75,90],default=60)
    args = parser.parse_args()
    if bool(args.referencia)!=bool(args.etiquetas):
        parser.error('Indica la referencia y su esquema de etiquetas juntos.')
    if args.salida.exists() or args.hilos<1:
        parser.error('Usa una carpeta de salida nueva y un número de hilos positivo.')
    if any(p and not p.name.lower().endswith(('.nii','.nii.gz')) for p in (args.imagen,args.referencia)):
        parser.error('Se necesitan archivos NIfTI.')
    volume = sitk.ReadImage(str(args.imagen),sitk.sitkFloat32)
    target = reference(args.referencia,volume,args.etiquetas) if args.referencia else None
    result = predict(volume,args.modelo,args.bloque,args.hilos)
    write_results(args.salida, volume, result, target, args.etiquetas)
    if args.visor:
        from revision import review
        review(args.salida/'revision.html',volume,result,target,args.etiquetas)
    print('Análisis terminado. Solo investigación. La ausencia de marcas no descarta lesiones.')
