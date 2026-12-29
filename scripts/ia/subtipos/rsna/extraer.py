from pathlib import Path
import sys,json,subprocess
import numpy as np

HERE=Path(__file__).resolve().parent

def extract(base):
    records=json.loads((base/'selected').read_text())
    out=base/'features'
    out.mkdir(exist_ok=True)
    with subprocess.Popen(['node',HERE/'procesar.cjs'],stdin=subprocess.PIPE,stdout=subprocess.PIPE) as proc:
        count=0
        for i,r in enumerate(records):
            src=base/'cases'/(r['patient']+'.npz')
            dst=out/src.name
            if dst.exists() or not src.exists():continue
            with np.load(src) as inp:
                raw=inp['v']
            assert raw.dtype==np.uint8 and raw.shape==(len(r['rows']),512,512)
            x=[]
            for plane in raw:
                proc.stdin.write(plane.tobytes())
                proc.stdin.flush()
                row=np.frombuffer(proc.stdout.read(4*147),'<f4')
                assert row.shape==(147,) and np.isfinite(row).all()
                x.append(row)
            np.savez(dst,x=np.stack(x))
            count+=1
            if count%100==0:print(i,count,flush=True)
        proc.stdin.close()
        assert proc.wait()==0
    print('Total',len(list(out.glob('*.npz'))),flush=True)

if __name__=='__main__':
    extract(Path(sys.argv[1]))
