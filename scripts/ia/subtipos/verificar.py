"""Comprobar con SciPy las regiones de la red base en todas las series completas."""
from pathlib import Path
import sys
import numpy as np
from scipy.ndimage import label
from preparar_subtipos import partition


def check(folder):
    _,rows=partition(False)
    n=0
    for key,r in rows.items():
        if r['split'] not in ('val','test'):
            continue
        p=np.load(Path('fase2/anatomia')/(key+'.npy'),mmap_mode='r')
        sizes=[]
        for plane in p[:,2]:
            labels,_=label(plane.astype(float)>.30,np.ones((3,3)))
            sizes.extend(s for s in np.bincount(labels.ravel())[1:] if s>=3)
        with np.load(folder/(key+'.npz')) as f:
            np.testing.assert_array_equal(f['x'][:,0],sizes)
        n+=1
    assert n==49
    print(f'{n} series completas verificadas')


if __name__=='__main__':
    check(Path(sys.argv[1]))
