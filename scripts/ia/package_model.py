"""Run in the training directory after evaluate.py. No runtime code in the pack."""
import hashlib,zlib,struct
from prepare import readvol
from pathlib import Path
from PIL import Image
import numpy as np, json,io,base64
def encode(data):return base64.b64encode(data).decode()
def png(im,mode='L'):
    buf=io.BytesIO()
    Image.fromarray(im).convert(mode).save(buf,format='PNG')
    return 'data:image/png;base64,'+encode(buf.getvalue())
def example(i,start):
    v=readvol(f'data/{i:03}_brain_CT.nii.gz')
    # Display at half resolution. Run the classifier on the original 5 x 5 block means.
    a=np.rint((v+1024)*(255/4095)).clip(0,255).astype('uint8')
    del v
    small=np.load(f'small/{i}.npz')['img']
    assert np.array_equal(small,a.reshape(len(a),130,5,130,5).mean(axis=(2,4)).round())
    mask=Path(f'data/{i:03}_brain_ROI.nii.gz')
    reference=readvol(mask) if mask.exists() else np.zeros_like(a)
    return dict(id=i,start=start-1,images=[png(x.reshape(325,2,325,2).mean(axis=(1,3)).round().astype('uint8')) for x in a],
        inputs=[encode(im.tobytes()) for im in small],
        refs=[png(m*255,'1') if m.any() else None for m in reference])
if __name__=='__main__':
    selection=json.loads(Path('selection.json').read_text())
    split=json.loads(Path('split.json').read_text())
    examples=[(97,21),(86,12),(99,16),(100,16)]
    assert all(i in split['test'] for i,z in examples)
    header={key:selection[key] for key in ['threshold','minCells','mirror']}
    header.update(version='ct-ich-02',examples=[example(i,z) for i,z in examples])
    info=json.dumps(header,separators=(',',':')).encode()
    raw=Path('weights.f32').read_bytes()
    assert len(raw)==122113*4
    pack=zlib.compress(struct.pack('<I',len(raw))+raw+info,9)
    Path('ct-ich-02.tacvia').write_bytes(pack)
    print('bytes',len(pack),'sha256',hashlib.sha256(pack).hexdigest())
