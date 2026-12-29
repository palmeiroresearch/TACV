'use strict';
// Investigación. Requiere ia-contexto.js y mapas sin refinar de Anatomía a 192.
globalThis.Subtipos=(()=>{
    const side=192, area=side*side;
    function regions(hu,z,p) {
        if (p.length!==3*area || hu.length%area || !Number.isInteger(z) || z<0 || z>=hu.length/area)
            throw Error('Geometría de subtipos inválida');
        const mask=new Uint8Array(area), indices=[], groups=[];
        for(let i=0;i<area;i++) mask[i]=p[2*area+i]>.30;
        for(let i=0;i<area;i++) {
            if(!mask[i]) continue;
            const row=[i];
            mask[i]=0;
            for(const j of row) {
                const x=j%side;
                for(let dy=-side;dy<=side;dy+=side) {
                    for(let dx=x? -1:0;dx<=(x===side-1?0:1);dx++) {
                        const k=j+dx+dy;
                        if(mask[k]) { mask[k]=0; row.push(k); }
                    }
                }
            }
            if(row.length>=3) {
                groups.push({pixels:row,start:indices.length});
                indices.push(...row);
            }
        }
        const raw=IAContexto.features(hu,z,side,p,indices);
        return groups.map(({pixels,start})=>{
            const n=pixels.length, sum=new Float64Array(50);
            let xx=0,xy=0,yy=0,x=0,y=0,bones=0,edge=0,maxP=0,maxV=0,hu2=0;
            const set=new Set(pixels);
            for(let j=0;j<n;j++) {
                const i=pixels[j], k=(start+j)*50, u=i%side,v=(i-u)/side;
                x+=u; y+=v; xx+=u*u; yy+=v*v; xy+=u*v;
                for(let t=0;t<50;t++) sum[t]+=raw[k+t];
                maxP=Math.max(maxP,raw[k+2]); maxV=Math.max(maxV,raw[k]);
                hu2+=raw[k+3]**2;
                let touch=false;
                for(const d of [-side,side,-1,1]) {
                    const a=i+d;
                    if(a<0||a>=area||Math.abs(a%side-u)>1) { edge++; continue; }
                    if(!set.has(a)) edge++;
                    if(hu[z*area+a]>100) touch=true;
                }
                if(touch) bones++;
            }
            for(let j=0;j<50;j++) sum[j]/=n;
            const vx=xx/n-(x/n)**2,vy=yy/n-(y/n)**2,cov=xy/n-x*y/n/n;
            const values=[n,edge/n,edge**2/n,bones/n,vx,vy,
                Math.hypot(vx-vy,2*cov)/(vx+vy),maxP,maxV,Math.sqrt(Math.max(0,hu2/n-sum[3]**2)),
                ...sum.slice(0,9),sum[10]];
            for(const o of [11,24,37]) {
                for(const j of [0,1,3,4,5,6,7,9,11,12]) values.push(sum[o+j]);
            }
            return {pixels,features:Float32Array.from(values)};
        });
    }
    function classify(models,features) {
        if(features.length%50) throw Error('Descriptores incompletos');
        return models.map(m=>IAContexto.scores(m,features));
    }
    return {regions,classify};
})();
