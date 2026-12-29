"""Smoke test sin inferencia clínica, solo datos públicos de desarrollo."""
import json,sys
from pathlib import Path
import torch
from entrenar512 import Pair
from lotes import studies,batch,N
from red import targets,objective
from evaluar512 import thresholds,counts,summarize,quality,density,NAMES


def test(out,task):
    torch.set_num_threads(1)
    val=studies(out,task,'val')
    item=val[0].item(len(val[0].ids)//2)
    x,p,y=batch([item],task=='infarto','cpu',N)
    # Las probabilidades y la imagen deben describir la misma cuadrícula al recortar.
    x1,p1,y1=batch([val[0].item(len(val[0].ids)//2,80,154,192)],task=='infarto','cpu',192)
    for full,crop in [(x,x1),(p,p1),(y,y1)]:
        torch.testing.assert_close(full[:,:,80:272,154:346],crop,rtol=0,atol=1e-4)
    assert torch.equal(x[:,1],x[:,3].flip(-1))
    pair=Pair(out,task,'cpu')
    assert pair.step>=2 and all(opt.state for opt in pair.opt.values())
    truth,known=targets(y,task=='infarto')
    if task=='sangre':
        assert density(x).shape==(1,1,N,N)
        extra=next(study for study in studies(out,task,'train') if study.extra)
        raw=batch([extra.item(0)],False,'cpu',N)[2]
        _,visible=targets(raw,False)
        assert not visible[:,:2].any() and visible[:,2:].all()
    with torch.inference_mode():
        for name,net in pair.ema.items():
            logits=net(x,p)
            assert logits.shape==(1,len(NAMES[task]),N,N)
            assert torch.isfinite(logits).all()
            assert torch.isfinite(objective(logits,y,task=='infarto'))
            val_counts=counts(thresholds(task,logits.sigmoid()),truth,known)
            summary=summarize([val_counts],NAMES[task])
            json.dumps(quality(summary,task),allow_nan=False)
            print(task,name,'paso',pair.step,'restaurado, salida y métricas OK',list(logits.shape),flush=True)


if __name__=='__main__':
    test(Path(sys.argv[1]),sys.argv[2])
