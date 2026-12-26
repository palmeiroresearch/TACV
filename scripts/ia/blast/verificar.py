"""Check the exported CPU engine against BLAST-CT on real CT patches."""
import argparse
from pathlib import Path
import torch
from blast_ct.models.deepmedic import DeepMedic
from blast_ct.nifti.rescale import reorient_image, rescale
from motor import NAME, check, network, prepare, ov, sitk, np


@torch.inference_mode()
def verify(folder, filename, package):
    check(package)
    image = sitk.ReadImage(str(filename), sitk.sitkFloat32)
    ref, x = prepare(image)
    official = rescale((1.,1.,1.), reorient_image(image, False))
    hu = sitk.GetArrayFromImage(official)
    np.testing.assert_allclose(ref.GetOrigin(), official.GetOrigin())
    np.testing.assert_allclose(ref.GetDirection(), official.GetDirection())
    np.testing.assert_allclose(x, (2*hu.clip(-15,100)-85)/115, atol=1e-6)
    origin = [max(0, (n-110)//2) for n in x.shape]
    patch = x[tuple(slice(i,i+110) for i in origin)].copy()[None,None]
    core = ov.Core()
    maximum = 0.
    left = np.zeros((5,30,30,30),np.float32)
    right = np.zeros_like(left)
    with np.load(package, allow_pickle=False) as weights:
        for i in range(1,13):
            net = DeepMedic(1,5).eval().to(memory_format=torch.channels_last_3d)
            net.load_state_dict(torch.load(folder/f'model_{i}.torch_model', map_location='cpu', weights_only=True))
            a = net(torch.from_numpy(patch))[0].softmax(1).numpy()[0]
            cpu = core.compile_model(network(weights,i,30),'CPU',
                                     {'INFERENCE_PRECISION_HINT':'f32','INFERENCE_NUM_THREADS':1,'NUM_STREAMS':1})
            b = cpu(patch)[0][0]
            maximum = max(maximum, float(np.abs(a-b).max()))
            np.testing.assert_allclose(a,b,atol=1e-4,rtol=1e-4)
            left += a
            right += b
            print(i, maximum, flush=True)
    np.testing.assert_array_equal(left.argmax(0),right.argmax(0))
    print('Coincidencia en 27000 vóxeles, error máximo por red',maximum)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('folder',type=Path)
    parser.add_argument('image',type=Path)
    parser.add_argument('--modelo',default=NAME)
    args = parser.parse_args()
    verify(args.folder,args.image,args.modelo)
