"""Parity test on the full audit volume and one held-out AISD series."""
import json
from pathlib import Path
import numpy as np
import torch
from anatomia import predict,stack
from evaluar import load_model
from motor import MANIFEST,compile_model,verified,scores,masks,prepare,sitk


def run(image,weights):
    torch.set_num_threads(2)
    meta=json.loads(verified(weights/'modelos.json',MANIFEST))
    vol=sitk.DICOMOrient(sitk.ReadImage(str(image),sitk.sitkFloat32),'LPS')
    audit=sitk.GetArrayFromImage(vol)
    for name,folder,group in [('anatomia','prepared','audit'),('infarto','ischemia','test')]:
        data=Path(folder)
        case=next(k for k,v in json.loads((data/'cases.json').read_text()).items() if v['split']==group)
        x=np.load(data/(case+'.npz'))['image']
        if group=='audit':
            np.testing.assert_allclose(prepare(audit,False),x,atol=1)
        net,epoch=load_model(name+'.pt')
        cpu=compile_model(weights,name,meta[name],2)
        a=predict(net,stack(x)).numpy()
        b=scores(x,cpu)
        threshold=meta[name]['thresholds']
        mismatches=np.count_nonzero(masks(a,threshold,name=='infarto')!=masks(b,threshold,name=='infarto'))
        error=np.abs(a-b).max()
        print(name,epoch,len(x),'max_abs',float(error),'mask_differences',mismatches,'of',a.size,flush=True)
        if error>0.0001 or mismatches/a.size>1e-5:
            raise ValueError(name+' no alcanzó la paridad de exportación')


if __name__=='__main__':
    import argparse
    parser=argparse.ArgumentParser()
    parser.add_argument('audit',type=Path)
    args=parser.parse_args()
    run(args.audit,Path('pesos'))
