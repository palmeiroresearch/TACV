"""Local research inference. Inputs must be de-identified noncontrast axial head CT in HU."""
import argparse
import hashlib
import json
from pathlib import Path
import numpy as np
import openvino as ov
import SimpleITK as sitk
from desviacion import masks,classify

ROOT=Path(__file__).resolve().parent
MANIFEST='cd71ceb54791c93af64d5655bfbf777df9fa6a4246efa5e12c5458a379a07667'


def verified(path,expected):
    data=path.read_bytes()
    if hashlib.sha256(data).hexdigest()!=expected:
        raise ValueError('Archivo incorrecto o incompleto '+path.name)
    return data


def resize(planes,size):
    # Same coordinates as scipy.ndimage.zoom(order=1,grid_mode=False).
    side=planes.shape[-1]
    axis=np.linspace(0,side-1,size)
    a=axis.astype(int)
    b=(a+1).clip(max=side-1)
    f=axis-a
    lines=planes[:,a,:]*(1-f[None,:,None])+planes[:,b,:]*f[None,:,None]
    return (lines[:,:,a]*(1-f)+lines[:,:,b]*f).astype(np.float32)


def prepare(volume,stroke):
    if stroke:
        grey=((volume.astype(np.float32)+10)*2.55).clip(0,255).astype('uint8')
        return np.rint(resize(grey,192)/2.55-10)
    return np.rint(resize(volume.clip(-20,120),192))


def scores(hu,net):
    x=(hu.astype(np.float32).clip(-15,110)-39)/27
    slices=[]
    for z in range(len(x)):
        v=x[[max(0,z-1),z,min(z+1,len(x)-1)]][None]
        probs=[]
        for block in [v,v[:,:,:,::-1]]:
            logits=net(np.ascontiguousarray(block))[0][0]
            probs.append(1/(1+np.exp(-np.clip(logits,-80,80))))
        slices.append((probs[0]+probs[1][:,:,::-1])/2)
    result=np.stack(slices)
    if not np.isfinite(result).all():
        raise ValueError('Resultado numérico inválido')
    return result


def compile_model(directory,name,config,threads):
    xml,weights=[verified(directory/(name+ext),config['files'][ext]) for ext in ('.xml','.bin')]
    core=ov.Core()
    model=core.read_model(xml,weights)
    return core.compile_model(model,'CPU',{'INFERENCE_NUM_THREADS':threads,'NUM_STREAMS':1,
                                           'INFERENCE_PRECISION_HINT':'f32'})


def inspect_image(image):
    if image.GetDimension()!=3 or image.GetNumberOfComponentsPerPixel()!=1:
        raise ValueError('Se requiere una serie axial escalar.')
    w,h,n=image.GetSize()
    sx,sy,sz=image.GetSpacing()
    d=np.asarray(image.GetDirection()).reshape(3,3)
    if (w!=512 or h!=512 or not (10<=n<=80) or abs(sx-sy)>.001 or not (.3<=sx<=.85)
            or not (2<=sz<=8) or not np.allclose(d.T@d,np.eye(3),atol=1e-4)
            or not np.array_equal(np.abs(d).argmax(axis=0),[0,1,2])):
        raise ValueError('Se requiere TAC axial 512 × 512 con píxel cuadrado y espaciado compatible.')
    volume=sitk.GetArrayViewFromImage(image)
    if not np.isfinite(volume).all() or volume.min()>-200 or volume.max()<300:
        raise ValueError('No se pudo verificar el rango de intensidades.')


def run(file,out,directory,threads,tasks):
    if not file.name.lower().endswith(('.nii','.nii.gz')) or out.exists() or threads<1:
        raise ValueError('Indica un NIfTI, una carpeta de salida nueva y un número positivo de hilos.')
    config=json.loads(verified(directory/'modelos.json',MANIFEST))
    image=sitk.ReadImage(str(file),sitk.sitkFloat32)
    inspect_image(image)
    axial=sitk.DICOMOrient(image,'LPS')
    volume=sitk.GetArrayFromImage(axial)
    summary=dict(uso='Solo investigación, sin validación clínica.',modelos=MANIFEST,
                 cortes='Desde 1 en orden axial LPS',capas={},desviacion='sin evaluar')
    layers={}
    for name in tasks:
        spec=config[name]
        print('Procesando',name,flush=True)
        net=compile_model(directory,name,spec,threads)
        stroke=name=='infarto'
        prob=scores(prepare(volume,stroke),net)
        label=masks(prob,spec['thresholds'],stroke)
        if not stroke:
            shift=classify(label,spec['shift'])
            summary['desviacion']='no evaluable' if shift is None else ('marca experimental' if shift else 'sin marca')
        idx=np.rint(np.linspace(0,191,512)).astype(int)
        for i,k in enumerate(spec['classes']):
            layer=label[:,i][:,idx,:][:,:,idx]
            layers[k]=layer
            summary['capas'][k]=(np.where(layer.any((1,2)))[0]+1).tolist()
        del net
    out.mkdir(parents=True,exist_ok=False)
    for k,layer in layers.items():
        result=sitk.GetImageFromArray(layer.astype(np.uint8))
        result.CopyInformation(axial)
        aligned=sitk.Resample(result,image,sitk.Transform(),sitk.sitkNearestNeighbor,0,sitk.sitkUInt8)
        sitk.WriteImage(aligned,str(out/(k+'.nii.gz')))
    (out/'resultado.json').write_text(json.dumps(summary,indent=2,ensure_ascii=False),encoding='utf8')
    from revision import review
    review(out/'revision.html',volume,layers,summary)
    print('Revisión terminada. El HTML contiene imágenes. Solo para investigación.')


if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('file',type=Path)
    p.add_argument('out',type=Path)
    p.add_argument('--pesos',type=Path,default=ROOT/'pesos')
    p.add_argument('--hilos',type=int,default=4)
    p.add_argument('--tareas',nargs='+',choices=['anatomia','infarto'],default=['anatomia','infarto'])
    a=p.parse_args()
    run(a.file,a.out,a.pesos,a.hilos,list(dict.fromkeys(a.tareas)))
