"""BLAST-CT 2.1.0, 12-model ensemble. OpenVINO implementation for offline CPU research.
Adapted from Imperial College London, 2020 (Apache-2.0, LICENSE-BLAST.txt).
"""
import hashlib
import itertools
import time
from pathlib import Path
import numpy as np
import openvino as ov
import openvino.opset13 as op
import SimpleITK as sitk

SHA = 'fd73a38f4bdc84244af78115bd01e6a6c55f442af36cd81c142e98b15f284aef'
NAME = 'BLAST-CT-12.npz'


def check(path):
    with Path(path).open('rb') as f:
        if hashlib.file_digest(f, 'sha256').hexdigest() != SHA:
            raise ValueError('El archivo de pesos no coincide con BLAST-CT-12.')


def network(weights, index, width):
    # Width is a multiple of 15 to preserve phase across all three scales.
    if width < 15 or width % 15:
        raise ValueError('Se necesita un múltiplo de 15.')
    image = op.parameter([1, 1]+[width+80]*3, np.float32)
    axes = np.array([2, 3, 4], np.int64)

    def cut(x, margin, stride=1):
        if margin == 0 and stride == 1:
            return x
        n = x.get_output_shape(0)[-1]
        return op.slice(x, [margin]*3, [n-margin]*3, [stride]*3, axes)

    def layer(x, key):
        def weight(name):
            return op.constant(weights[f'{index}/{key}.{name}'])
        y = op.batch_norm_inference(x, weight('bn.weight'), weight('bn.bias'),
                                    weight('bn.running_mean'), weight('bn.running_var'), 1e-5)
        y = op.prelu(y, weight('prelu.weight'))
        y = op.convolution(y, weight('conv.weight'), [1]*3, [0]*3, [0]*3, [1]*3)
        if x.get_output_shape(0)[1] == y.get_output_shape(0)[1]:
            y = op.add(y, cut(x, (x.get_output_shape(0)[-1]-y.get_output_shape(0)[-1])//2))
        return y

    paths = []
    for i, scale in enumerate((5, 3, 1)):
        x = cut(image, 40-8*scale+scale//2, scale)
        for j in range(1, 9):
            x = layer(x, f'path{(scale,)*3}{i}.path.{j}')
        if scale != 1:
            x = op.interpolate(x, np.array([width]*3, np.int64), 'nearest', 'sizes',
                               coordinate_transformation_mode='asymmetric', nearest_mode='floor', axes=axes)
        paths.append(x)
    x = op.concat(paths, axis=1)
    for j in range(3):
        x = layer(x, f'fully_connected.{j}')
    return ov.Model([op.softmax(x, 1)], [image])


def prepare(image):
    if image.GetDimension()!=3 or image.GetNumberOfComponentsPerPixel()!=1:
        raise ValueError('Solo se admite un volumen escalar 3D.')
    spacing = np.array(image.GetSpacing())
    direction = np.array(image.GetDirection()).reshape(3,3)
    if not np.allclose(direction.T@direction, np.eye(3), atol=1e-4):
        raise ValueError('Geometría no ortogonal.')
    if not np.array_equal(np.abs(direction).argmax(axis=0), [0,1,2]) or not np.all((spacing>=.1)&(spacing<=8)):
        raise ValueError('Se requiere una serie de orientación predominantemente axial, en mm.')
    size = np.rint((np.array(image.GetSize())-1)*spacing+1).astype(int)
    if not (np.all(size >= 25) and np.all(size <= 385) and size.prod() <= 32000000):
        raise ValueError('Extensión física incompatible con TAC de cráneo.')
    a = sitk.GetArrayViewFromImage(image)
    if not np.isfinite(a).all() or a.min()>-200 or a.max()<300:
        raise ValueError('Comprobar intensidades. Se necesitan unidades Hounsfield originales.')
    # Preserve BLAST-CT's flip convention and return to the input grid in physical space.
    flip = np.diag(direction)<0
    origin = np.array(image.GetOrigin()) + direction@(np.array(image.GetSize())*spacing*flip)
    grid = direction@np.diag(np.where(flip,-1,1))
    aligned = sitk.Resample(image, image.GetSize(), sitk.Transform(), sitk.sitkLinear,
                            origin.tolist(), spacing.tolist(), grid.flatten().tolist(),
                            float(a.min()), sitk.sitkFloat32)
    ref = sitk.Resample(aligned, size.tolist(), sitk.Transform(), sitk.sitkLinear,
                        aligned.GetOrigin(), [1.]*3, aligned.GetDirection(),
                        float(sitk.GetArrayViewFromImage(aligned).min()), sitk.sitkFloat32)
    volume = sitk.GetArrayFromImage(ref)
    return ref, (2*volume.clip(-15,100)-85)/115


def predict(image, path, width=60, threads=4):
    check(path)
    ref, x = prepare(image)
    shape = x.shape
    starts = list(itertools.product(*(range(0,n,width) for n in shape)))
    padded = np.pad(x, [(40,40+(-n)%width) for n in shape], mode='edge')
    votes = np.zeros((5,*shape), np.float32)
    core = ov.Core()
    options = {'INFERENCE_NUM_THREADS':threads, 'NUM_STREAMS':1, 'INFERENCE_PRECISION_HINT':'f32'}
    start = time.monotonic()
    with np.load(path, allow_pickle=False) as data:
        for i in range(1,13):
            net = core.compile_model(network(data, i, width), 'CPU', options)
            for j, origin in enumerate(starts,1):
                patch = tuple(slice(a,a+width+80) for a in origin)
                dst = (slice(None),)+tuple(slice(a,a+width) for a in origin)
                cropped = tuple(slice(0,n) for n in votes[dst].shape)
                scores = net(padded[patch][None,None])[0][0]
                votes[dst] += scores[cropped]
                print(f'Red {i}/12 · bloque {j}/{len(starts)} · {time.monotonic()-start:.1f} s',flush=True)
            del net
    if not np.isfinite(votes).all() or not np.allclose(votes.sum(axis=0),12,atol=1e-4):
        raise ValueError('Predicción incompleta.')
    out = sitk.GetImageFromArray(votes.argmax(axis=0).astype(np.uint8))
    out.CopyInformation(ref)
    return sitk.Resample(out, image, sitk.Transform(), sitk.sitkNearestNeighbor, 0, sitk.sitkUInt8)
