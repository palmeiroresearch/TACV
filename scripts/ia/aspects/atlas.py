"""Sun et al., ASPECTS-281 v1, CC BY 4.0. Convert the two 50–69 templates to 2 mm."""
import base64,json,hashlib,sys
from pathlib import Path
import nibabel as nib
import numpy as np

root=Path(sys.argv[1])
files={i['id']:i for i in json.loads((root/'details').read_text())['files']}


def grid(key,labels):
    file=root/f'{key}.nii.gz'
    if hashlib.md5(file.read_bytes()).hexdigest()!=files[key]['computed_md5']:
        raise ValueError('Archivo de atlas inesperado')
    image=nib.load(file)
    assert nib.aff2axcodes(image.affine)==('L','P','S') and image.shape==(460,460)
    x=image.get_fdata().T
    values=x[2::4,2::4] if labels else np.rint(x.reshape(115,4,115,4).mean((1,3)))
    return base64.b64encode(values.astype('uint8').tobytes()).decode()


data=[dict(hu=grid(a,False),regions=grid(b,True)) for a,b in [(48742015,48742027),(48742039,48742051)]]
print("""'use strict';
// Sun et al. ASPECTS-281, 50–69 years, images and labels resampled to 2 mm.
// https://doi.org/10.6084/m9.figshare.26819290.v1 · https://creativecommons.org/licenses/by/4.0/
globalThis.AspectsAtlas="""+json.dumps(data,separators=(',',':'))+';')
