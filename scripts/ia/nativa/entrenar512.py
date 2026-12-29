"""Ajuste pareado. No sustituye pesos del visor ni consulta la prueba."""
import argparse,copy,fcntl,gc,hashlib,json,math,os,sys,time
from pathlib import Path
import torch
from red import Refine,objective
from lotes import Samples
from evaluar512 import evaluate,quality

STEPS=3600
SEED=836501
METHODS=('imagen','hibrido')
VALIDATE=(300,1200,2400,3600)


def save(obj,path):
    tmp=path.with_suffix('.tmp')
    torch.save(obj,tmp)
    os.replace(tmp,path)


def write(obj,path):
    temp=path.with_suffix('.tmp')
    temp.write_text(json.dumps(obj,indent=2,allow_nan=False)+'\n')
    os.replace(temp,path)


class Pair:
    def __init__(self,out,task,dev):
        self.dest=out/task
        self.task=task
        self.path=self.dest/'ultimo.pt'
        self.dev=dev
        self.config=(task,STEPS,SEED,hashlib.sha256((self.dest/'index.json').read_bytes()).hexdigest())
        torch.manual_seed(SEED)
        self.step=0
        self.best={k:-10. for k in METHODS}
        self.checked=[]
        self.models={}
        self.opt={}
        self.ema={}
        for k in METHODS:
            model=Refine(task,k=='hibrido').to(device=dev,memory_format=torch.channels_last)
            self.models[k]=model
            self.ema[k]=copy.deepcopy(model).requires_grad_(False).eval()
            self.opt[k]=torch.optim.AdamW(model.parameters(),lr=.0001,weight_decay=.003)
        if self.path.exists():
            state=torch.load(self.path,map_location='cpu',weights_only=True)
            if self.config!=state['config']:raise RuntimeError('No coincide la partición o la configuración.')
            self.step,self.best,self.checked=state['step'],state['best'],state['checked']
            for k in METHODS:
                self.models[k].load_state_dict(state[k]['net'])
                self.ema[k].load_state_dict(state[k]['ema'])
                self.opt[k].load_state_dict(state[k]['opt'])

    def checkpoint(self):
        state=dict(config=self.config,step=self.step,best=self.best,checked=self.checked)
        for k in METHODS:
            state[k]=dict(net=self.models[k].state_dict(),ema=self.ema[k].state_dict(),opt=self.opt[k].state_dict())
        save(state,self.path)
        write(dict(paso=self.step,total=STEPS,validaciones=self.checked,mejor=self.best,
                   actualizado_utc=time.strftime('%Y-%m-%dT%H:%M:%SZ',time.gmtime())),self.dest/'estado.json')

    def train(self,samples):
        # Al final también se usan planos completos en ambas variantes.
        n=512 if self.step%16==15 else (256 if self.step>=2400 else 192)
        x,p,y=samples.draw(self.step,self.dev,n)
        s=self.step/STEPS
        rate=.00085*(.1+.9*s/.05 if s<.05 else .025+.975*(1+math.cos(math.pi*(s-.05)/.95))/2)
        losses=[]
        for k,model in self.models.items():
            model.train()
            opt=self.opt[k]
            opt.param_groups[0]['lr']=rate
            opt.zero_grad(set_to_none=True)
            loss=objective(model(x,p),y,self.task=='infarto')
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(),3,error_if_nonfinite=True)
            opt.step()
            losses.append(round(loss.item(),5))
            with torch.no_grad():
                alpha=max(.02,2/(self.step+2))
                for dst,src in zip(self.ema[k].parameters(),model.parameters()):
                    dst.lerp_(src,alpha)
                for dst,src in zip(self.ema[k].buffers(),model.buffers()):dst.copy_(src)
        self.step+=1
        return losses

    def validate(self,out):
        print('Inicio validación',self.task,self.step,flush=True)
        stats=evaluate(out,self.task,self.dev,self.ema)
        scores={k:quality(stats[k],self.task) for k in ['base',*METHODS]}
        for k in METHODS:
            if scores[k]>self.best[k]:
                self.best[k]=scores[k]
                save(dict(config=self.config,step=self.step,score=scores[k],weights=self.ema[k].state_dict(),
                          method=k),self.dest/(k+'.pt'))
        write(dict(paso=self.step,comparacion=scores,medidas=stats),self.dest/f'validacion-{self.step}.json')
        self.checked.append(self.step)
        self.checkpoint()
        print('Validado',self.task,self.step,scores,flush=True)


def run(args):
    device='cuda' if torch.cuda.is_available() else 'cpu'
    torch.set_num_threads(args.threads)
    torch.set_num_interop_threads(1)
    begin=time.monotonic()
    deadline=begin+args.hours*3600
    print('Inicio UTC',time.asctime(time.gmtime()),'dispositivo',device,'hilos',args.threads,flush=True)
    phases=(25,100,200,*range(300,STEPS+1,300))
    for end in phases:
        for task in args.tasks:
            while not (args.out/task/'index.json').exists():
                if not args.wait or (args.out/'fallo-datos').exists():raise RuntimeError('Faltan datos de '+task)
                if time.monotonic()>=deadline:return
                time.sleep(15)
            pair=Pair(args.out,task,device)
            if pair.step>end or (pair.step==end and (end not in VALIDATE or end in pair.checked)):continue
            if pair.step<end:
                samples=Samples(args.out,task)
                print('Bloque',task,pair.step,'hasta',end,flush=True)
                while pair.step<end:
                    losses=pair.train(samples)
                    if pair.step in (1,2,5) or pair.step%10==0 or pair.step==end:
                        print(task,pair.step,'pérdida',*losses,'segundos',round(time.monotonic()-begin,1),flush=True)
                    if pair.step in (2,5) or pair.step%25==0:pair.checkpoint()
                    if time.monotonic()>=deadline or (args.out/'pausa').exists():
                        pair.checkpoint()
                        print('Pausa con guardado',task,pair.step,flush=True)
                        return
                del samples
                gc.collect()
            if end in VALIDATE and end not in pair.checked:
                pair.validate(args.out)
            del pair
            gc.collect()
            if time.monotonic()>=deadline:return
    print('Entrenamiento completo',flush=True)


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('out',type=Path)
    parser.add_argument('--hours',type=float,default=8)
    parser.add_argument('--threads',type=int,default=4)
    parser.add_argument('--tasks',nargs='+',choices=['sangre','infarto'],default=['sangre','infarto'])
    parser.add_argument('--wait',action='store_true')
    args=parser.parse_args()
    lock=(args.out/'tarea.lock').open('a')
    fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
    run(args)
