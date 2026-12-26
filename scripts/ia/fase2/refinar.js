'use strict';
// Evaluación técnica aislada. No se importa desde la versión pública del visor.
globalThis.TACVRefine = (() => {
    const N=192, A=N*N;
    const clip=v=>Math.max(0,Math.min(N-1,v));
    function small(mask,min) {
        if (min<=1) return mask;
        const seen=new Uint8Array(A), queue=new Int32Array(A);
        for (let i=0;i<A;i++) {
            if (!mask[i] || seen[i]) continue;
            let head=0,tail=1;
            queue[0]=i;
            seen[i]=1;
            while(head<tail) {
                const j=queue[head++], y=Math.floor(j/N),x=j%N;
                for (let v=clip(y-1);v<=clip(y+1);v++)
                    for (let u=clip(x-1);u<=clip(x+1);u++) {
                        const k=v*N+u;
                        if (mask[k] && !seen[k]) {
                            seen[k]=1;
                            queue[tail++]=k;
                        }
                    }
            }
            if(tail<min) for(let j=0;j<tail;j++) mask[queue[j]]=0;
        }
        return mask;
    }

    // p es la media FP32 de ambas orientaciones para un corte [3,192,192].
    // hu contiene la serie ya normalizada a la ventana AISD, antes de estandarizar.
    function remote(p,hu,z,spec) {
        const depth=hu.length/A;
        if (p.length!==3*A || depth<2 || !Number.isInteger(depth) ||
            !Number.isInteger(z) || z<0 || z>=depth || spec.features!==35)
            throw Error('Entrada inválida para el especialista de patrón antiguo');
        const before=Math.max(z-1,0)*A, after=Math.min(z+1,depth-1)*A, offset=z*A;
        const output=new Uint8Array(A), f=new Float32Array(35);
        for(let i=0;i<A;i++) {
            if (p[2*A+i]<=Math.fround(spec.floor) || p[A+i]>.5) continue;
            const x=i%N,y=Math.floor(i/N);
            f.set([z/(depth-1),Math.abs(x-95.5),y,p[i],p[A+i],p[2*A+i],
                p[2*A+i]-p[A+i],p[2*A+i]/Math.fround(Math.fround(.02)+p[i]),hu[offset+i],
                (hu[before+i]+hu[after+i])/2,Math.abs(hu[before+i]-hu[after+i])]);
            let index=11;
            for(const r of [1,4,10]) {
                let sum=0,sq=0,other=0,prevNext=0,union=0,acute=0,old=0,peak=0;
                for(let row=y-r;row<=y+r;row++) {
                    const start=clip(row)*N;
                    for(let col=x-r;col<=x+r;col++) {
                        const j=start+clip(col), h=hu[offset+j];
                        sum+=h;
                        sq+=h*h;
                        other+=hu[offset+start+N-1-clip(col)];
                        prevNext+=hu[before+j]+hu[after+j];
                        union+=p[j];
                        acute+=p[A+j];
                        old+=p[2*A+j];
                        peak=Math.max(peak,p[2*A+j]);
                    }
                }
                const area=(2*r+1)**2, mean=sum/area;
                f.set([mean,Math.sqrt(Math.max(0,sq/area-mean*mean)),other/area-mean,
                    prevNext/(area*2)-mean,union/area,acute/area,old/area,peak],index);
                index+=8;
            }
            let logit=spec.bias;
            for(const tree of spec.trees) {
                let rule=tree[0];
                while(rule.length!==1) rule=tree[f[rule[0]]<=rule[1]?rule[2]:rule[3]];
                logit+=rule[0];
            }
            output[i]=Math.fround(1/(1+Math.exp(-logit)))>spec.threshold?1:0;
        }
        return small(output,spec.minimum);
    }

    function quantile(arr,q=.5) {
        const values=arr.slice().sort((a,b)=>a-b);
        const idx=(values.length-1)*q, lo=Math.floor(idx);
        return values[lo]+(idx-lo)*(values[Math.ceil(idx)]-values[lo]);
    }
    // Bits 1, 2 y 4 del formato TACV corresponden a ventrículos, línea y sangre.
    function geometry(labels) {
        const rows=[];
        for(let z=0;z<labels.length/A;z++) {
            const ys=[],xs=[],vent=[],blood=[];
            for (let y=0;y<N;y++) {
                const mid=[];
                for(let x=0;x<N;x++) {
                    const i=y*N+x, mask=labels[z*A+i];
                    if(mask&1) vent.push(i);
                    if(mask&2) mid.push(x);
                    if(mask&4) blood.push(i);
                }
                if(mid.length) {
                    ys.push(y);
                    xs.push(quantile(mid));
                }
            }
            if(ys.length<60 || ys[ys.length-1]-ys[0]<85) continue;
            const n=Math.max(6,Math.floor(ys.length/8));
            const y1=quantile(ys.slice(0,n)), y2=quantile(ys.slice(-n));
            const x1=quantile(xs.slice(0,n)), x2=quantile(xs.slice(-n));
            const a=(x2-x1)/(y2-y1), b=x1-a*y1;
            if(Math.abs(a)>.55) continue;
            const residual=[];
            ys.forEach((y,i)=>{
                if(y>y1+.2*(y2-y1) && y<y2-.2*(y2-y1)) residual.push(xs[i]-a*y-b);
            });
            if(residual.length<20) continue;
            const side=indices=>indices.reduce((s,i)=>s+Math.sign(i%N-a*Math.floor(i/N)-b),0);
            rows.push({z,d:quantile(residual),volume:vent.length,balance:side(vent),
                side:side(blood),total:blood.length});
        }
        if(rows.length<4 || rows.filter(r=>r.volume>=32).length<2) return null;
        const sum=key=>rows.reduce((s,r)=>s+r[key],0);
        const smooth=rows.map(({z})=>{
            const near=rows.filter(r=>Math.abs(r.z-z)<=1);
            return near.reduce((s,r)=>s+r.d,0)/near.length;
        });
        const weights=rows.map(r=>Math.min(r.volume,200)+10);
        const center=smooth.reduce((s,v,i)=>s+v*weights[i],0)/weights.reduce((a,b)=>a+b);
        const asym=sum('balance')/sum('volume'), side=sum('side'),total=sum('total');
        const laterality=side/(total+100);
        return [Math.log1p(quantile(smooth.map(Math.abs),.85)),Math.log1p(Math.abs(center)),
            -Math.asinh(center*laterality),Math.abs(asym),-asym*laterality,
            Math.log1p(Math.abs(side)/rows.length),Math.log1p(total/rows.length)];
    }
    function shift(labels,model) {
        const f=geometry(labels);
        if(!f) return null;
        const logit=f.reduce((s,x,i)=>s+(x-model.center[i])/model.scale[i]*model.weights[i+1],model.weights[0]);
        return 1/(1+Math.exp(-logit))>=model.threshold;
    }
    // Estados por vóxel: 0 fuera, 1 borde, 2 semilla. Solo conservar los conectados
    // a una semilla en el volumen. Memoria temporal máxima de cuatro bytes/vóxel.
    function grow(scores,{low,high}) {
        if (!scores.length || scores.length%A || !(0<low && low<=high && high<=1))
            throw Error('Volumen o umbrales no válidos');
        const depth=scores.length/A;
        const flags=new Uint8Array(scores.length),queue=new Int32Array(scores.length);
        let head=0,tail=0;
        low=Math.fround(low);
        high=Math.fround(high);
        for(let i=0;i<scores.length;i++) {
            if (!Number.isFinite(scores[i])) throw Error('Puntuación no válida');
            if (scores[i]>high) {
                flags[i]=2;
                queue[tail++]=i;
            } else if (scores[i]>low) flags[i]=1;
        }
        while(head<tail) {
            const i=queue[head++],z=Math.floor(i/A),y=Math.floor((i%A)/N),x=i%N;
            for(let slice=Math.max(0,z-1);slice<=Math.min(depth-1,z+1);slice++) {
                for(let v=clip(y-1);v<=clip(y+1);v++) {
                    let j=slice*A+v*N+clip(x-1);
                    const stop=slice*A+v*N+clip(x+1);
                    for(;j<=stop;j++) if(flags[j]===1) {
                        flags[j]=2;
                        queue[tail++]=j;
                    }
                }
            }
        }
        for(let i=0;i<flags.length;i++) flags[i]=flags[i]===2?1:0;
        return flags;
    }
    return {remote,geometry,shift,grow};
})();
