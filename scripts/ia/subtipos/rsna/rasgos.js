'use strict';
// Descriptores de investigación. Entrada 512 x 512, cerebro en 81 niveles.
// No mezclar con los descriptores de los componentes de Anatomía.
globalThis.RSNABrain=(()=>{
    const n=128,area=n*n;
    const x=new Uint8Array(area), dist=new Uint8Array(area), smooth=new Float32Array(area);
    const ids=new Int32Array(area), seen=new Uint8Array(area), neighbors=[1,-1,n,-n];
    function describe(raw) {
        if (raw.length!==512*512) throw Error('Se necesita un plano 512 × 512');
        for(let i=0;i<area;i++) {
            const a=(i%128)*4+(i>>7)*2048;
            let v=0,bone=0;
            for(let j=a;j<a+2048;j+=512) {
                for(let k=j;k<j+4;k++) {
                    v+=raw[k];
                    if(raw[k]===255) bone++;
                }
            }
            x[i]=Math.round(v/51);
            dist[i]=i<n||i>=area-n||i%128===0||i%128===127||bone>=4||x[i]<=2?0:127;
        }
        // Distancia Manhattan al borde de tejido. Un valor saturado no identifica hueso.
        for(let i=n;i<area-n;i++) {
            if(dist[i]) dist[i]=Math.min(dist[i-1],dist[i-n])+1;
            smooth[i]=(x[i]*4+x[i-1]+x[i+1]+x[i-n]+x[i+n])/8;
        }
        for(let i=area-n-1;i>=n;i--)
            if(dist[i]) dist[i]=Math.min(dist[i],dist[i+1]+1,dist[i+n]+1);
        const out=[];
        for(const lo of [1,4,12]) {
            const hist=new Uint32Array(13);
            let count=0,sum=0,sq=0,asym=0;
            for(let i=0;i<area;i++) {
                if(dist[i]<lo) continue;
                const v=smooth[i];
                count++; sum+=v; sq+=v*v;
                hist[Math.max(0,Math.min(12,Math.floor((v-15)/4)))]++;
                asym+=Math.abs(v-smooth[i^127]);
            }
            out.push(count,sum/(count||1),sq/(count||1),asym/(count||1),...hist);
        }
        for(const cut of [44,50,56]) {
            seen.fill(0);
            let total=0,components=0;
            const largest=[];
            for(let i=n;i<area-n;i++) {
                if(seen[i]||!dist[i]||x[i]<cut||x[i]>=79) continue;
                seen[i]=1;ids[0]=i;
                let m=1;
                for(let j=0;j<m;j++) {
                    for(const d of neighbors) {
                        const k=ids[j]+d;
                        if(dist[k]&&!seen[k]&&x[k]>=cut&&x[k]<79) {
                            seen[k]=1; ids[m++]=k;
                        }
                    }
                }
                if(m<4) continue;
                let u=0,v=0,xx=0,yy=0,xy=0,edge=0,touch=0,deep=0,peak=0,sum=0,other=0,maxD=0,depth=0;
                for(let j=0;j<m;j++) {
                    const k=ids[j],h=k%128,w=k>>7;
                    u+=h;v+=w;xx+=h*h;yy+=w*w;xy+=h*w;
                    sum+=x[k];other+=x[k^127];peak=Math.max(peak,x[k]);
                    depth+=dist[k];maxD=Math.max(maxD,dist[k]);
                    if(dist[k]===1) touch++;
                    if(dist[k]>=3) deep++;
                    for(const d of neighbors) if(!dist[k+d]||x[k+d]<cut||x[k+d]>=79) edge++;
                }
                if(!deep) continue;
                total+=m;components++;
                const vx=xx/m-(u/m)**2,vy=yy/m-(v/m)**2,cov=xy/m-u*v/m/m;
                const score=deep+Math.sqrt(m);
                const values=[m,deep,Math.abs(u/m-63.5),v/m,vx,vy,Math.hypot(vx-vy,2*cov)/(vx+vy),
                    edge/m,edge**2/m,touch/m,sum/m,(sum-other)/m,peak,depth/m,maxD];
                if(!largest.length||score>largest[0].score) largest.unshift({score,values});
                else if(largest.length<2||score>largest[1].score) largest[1]={score,values};
                largest.length=Math.min(largest.length,2);
            }
            out.push(components,total);
            for(let j=0;j<2;j++) out.push(...(largest[j]?.values||Array(15).fill(0)));
        }
        return Float32Array.from(out);
    }
    return {describe};
})();
