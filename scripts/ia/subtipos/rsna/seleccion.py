"""Muestra enriquecida de RSNA por paciente. Excluye todos los pacientes de BHSD."""
import csv,hashlib,json,sys,zipfile
from pathlib import Path
from collections import defaultdict
import numpy as np

SHA='72885546ba8f55fb9b6d5bb5fcae8332692a689c7fde07290ef7102667eed61e'
def select(labels,bhsd):
    with labels.open('rb') as f:
        assert hashlib.file_digest(f,'sha256').hexdigest()==SHA
    with zipfile.ZipFile(bhsd) as z:
        known={Path(n).name.split('_')[1] for n in z.namelist() if n.endswith('.nii.gz')}
    assert len(known)>=189
    data=defaultdict(list)
    with labels.open() as f:
        next(f)
        for line in f:
            p,k,s,name,_,*v=line.strip().split(',')
            if p[3:] in known:continue
            data[p,k,s].append([int(name[2:8]),name[9:-4],*map(int,v[:5])])
    # Una sola serie por paciente, seleccionada antes de ver sus etiquetas.
    eligible={}
    for (p,k,s),rows in sorted(data.items()):
        if p in eligible or not 10<=len(rows)<=80:continue
        rows.sort()
        if [r[0] for r in rows]!=list(range(1,len(rows)+1)):continue
        eligible[p]=(k,rows,np.max([r[2:] for r in rows],axis=0))
    rng=np.random.default_rng(15239)
    keys=list(eligible)
    rng.shuffle(keys)
    reserved=set()
    result=[]
    for part,n in [('val',20),('test',25),('train',140)]:
        for c in [0,4,3,2,1,-1]:
            take=0
            for p in keys:
                if p in reserved:continue
                k,rows,y=eligible[p]
                if not (y[c] if c>=0 else not y.any()):continue
                if take>=(350 if part=='train' and c==0 else n):break
                take+=1
                reserved.add(p)
                result.append(dict(part=part,patient=p,study=k,rows=rows))
        group=[i for i in result if i['part']==part]
        print(part,len(group),np.sum([eligible[i['patient']][2] for i in group],axis=0),flush=True)
    rng.shuffle(result)
    return result

if __name__=='__main__':
    labels,bhsd,dest=map(Path,sys.argv[1:])
    dest.write_text(json.dumps(select(labels,bhsd)))
