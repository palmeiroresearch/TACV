"""ONNX FP32 para investigación. Compara ambos motores en una serie real de validación."""
import json,sys,hashlib
from pathlib import Path
import numpy as np
import torch,onnx,onnxruntime as ort
from datos import N,partition
from anatomia import Anatomy,normalize,stack
from desviacion import masks

def export(out):
    state=torch.load(out/'mejor.pt',map_location='cpu',weights_only=True)
    model=Anatomy().to(memory_format=torch.channels_last)
    model.load_state_dict(state['weights'])
    net=torch.nn.Sequential(model,torch.nn.Sigmoid()).eval()
    name=next(k for k,row in partition() if row['split']=='val')
    with np.load(out/'datos'/(name+'.npz')) as val:
        x=normalize(stack(val['hu']))
    tmp=out/'candidato.tmp.onnx'
    torch.onnx.export(net,x[:1],tmp,opset_version=17,input_names=['ct'],output_names=['prob'],dynamo=False)
    onnx.checker.check_model(str(tmp))
    opts=ort.SessionOptions()
    opts.intra_op_num_threads=4
    opts.add_session_config_entry('session.intra_op.allow_spinning','0')
    rt=ort.InferenceSession(str(tmp),sess_options=opts,providers=['CPUExecutionProvider'])
    def run(a):
        return rt.run(['prob'],{'ct':np.ascontiguousarray(a.numpy())})[0]
    with torch.inference_mode():
        ref=np.concatenate([((net(a)+net(a.flip(-1)).flip(-1))/2).numpy() for a in x.split(4)])
        actual=np.concatenate([(run(a)+run(a.flip(-1))[:,:,:,::-1])/2 for a in x.split(1)])
    cutoff=[.5,.5,.4]
    diff=float(np.max(abs(ref-actual)))
    delta=int(np.count_nonzero(masks(ref,cutoff,True)!=masks(actual,cutoff,True)))
    if not np.isfinite(diff) or diff>1e-4 or delta>ref.size*1e-5:
        raise ValueError((diff,delta))
    info=dict(epoch=state['epoch'],step=state['step'],shape=[1,3,N,N],
              classes=['infarto_visible','agudo','remoto'],opset=17,
              sha256=hashlib.sha256(tmp.read_bytes()).hexdigest(),
              parity=dict(slices=len(x),max_error=diff,mask_differences=delta,thresholds=cutoff))
    tmp.replace(out/'infarto320.onnx')
    (out/'exportacion.json').write_text(json.dumps(info,indent=2)+'\n')
    print(info,flush=True)

if __name__=='__main__':
    export(Path(sys.argv[1]))
