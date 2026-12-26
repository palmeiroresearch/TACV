import hashlib,json,subprocess,concurrent.futures
from pathlib import Path
rev="8fa749a5086d46eadc432bc7cb26c42b8c6f1141"
repo='muschellij2/open_ct_sdh'
def get(url):
    return subprocess.check_output(['curl','-fsSL','--max-time','70','--retry','2',url])
def fetch(entry):
    path=entry['path']
    dest=Path('data')/Path(path).name
    data=dest.read_bytes() if dest.exists() else get(f'https://raw.githubusercontent.com/{repo}/{rev}/{path}')
    if hashlib.sha1(b'blob '+str(len(data)).encode()+b'\0'+data).hexdigest()!=entry['sha']:raise ValueError(path)
    dest.write_bytes(data)
if __name__=='__main__':
    Path('data').mkdir(exist_ok=True)
    listing=json.loads(get(f'https://api.github.com/repos/{repo}/git/trees/{rev}?recursive=1'))
    files=[e for e in listing['tree'] if '_brain_' in e['path'] or e['path'] in ('README.txt','LICENSE.txt','hemorrhage_diagnosis.csv','read_images.R')]
    with concurrent.futures.ThreadPoolExecutor(4) as pool:
        for i,_ in enumerate(pool.map(fetch,files),1):
            if i%10==0 or i==len(files):print(i,len(files),flush=True)
