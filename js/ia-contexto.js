'use strict';
// Los mismos descriptores se calculan al entrenar y en el worker, en coordenadas LPS.
// Solo se procesan candidatos de la red. Las puntuaciones no son probabilidades clínicas.
globalThis.IAContexto=(()=>{
    const columns=50;
    function features(hu,z,side,p,indices) {
        const area=side*side, stride=side+1;
        if(p.length!==3*area || !Number.isInteger(hu.length/area) || z<0 || z>=hu.length/area)
            throw Error('Geometría de contexto incorrecta.');
        const rows=new Float32Array(indices.length*columns);
        if(!indices.length) return rows;
        const offset=z*area, prev=Math.max(0,offset-area), next=Math.min(hu.length-area,offset+area);
        const tables=Array.from({length:7},()=>new Float64Array(stride*stride));
        const [a,b,c,h,h2,lo,hi]=tables;
        // Las sumas de área son enteras exactas. Se cuantizan únicamente los
        // descriptores de la segunda etapa, sin alterar las máscaras de la red.
        for(let y=0;y<side;y++) {
            let sa=0,sb=0,sc=0,sh=0,sq=0,sl=0,sr=0;
            for(let x=0;x<side;x++) {
                const i=y*side+x, k=i+y+stride+1, top=k-stride, v=hu[offset+i];
                a[k]=a[top]+(sa+=Math.round(p[i]*4096));
                b[k]=b[top]+(sb+=Math.round(p[area+i]*4096));
                c[k]=c[top]+(sc+=Math.round(p[2*area+i]*4096));
                h[k]=h[top]+(sh+=v);
                h2[k]=h2[top]+(sq+=v*v);
                lo[k]=lo[top]+(sl+=hu[prev+i]);
                hi[k]=hi[top]+(sr+=hu[next+i]);
            }
        }
        const radii=side===192?[1,4,10]:[2,7,17];
        let j=0;
        for(const i of indices) {
            const x=i%side, y=Math.floor(i/side), v=hu[offset+i];
            rows[j++]=p[i]; rows[j++]=p[area+i]; rows[j++]=p[2*area+i];
            rows[j++]=v;
            rows[j++]=hu[prev+i]; rows[j++]=hu[next+i];
            rows[j++]=Math.abs(x-(side-1)/2);
            rows[j++]=y;
            rows[j++]=z/Math.max(1,hu.length/area-1);
            rows[j++]=p[2*area+i]-p[area+i];
            rows[j++]=p[2*area+i]/(.02+p[i]);
            for(const r of radii) {
                const l=Math.max(0,x-r), right=Math.min(side,x+r+1);
                const t=Math.max(0,y-r)*stride, end=Math.min(side,y+r+1)*stride;
                const n=(end-t)/stride*(right-l);
                const mean=table=>(table[end+right]-table[end+l]-table[t+right]+table[t+l])/n;
                const m=mean(h), prevM=mean(lo), nextM=mean(hi);
                const leftM=side-right,rightM=side-l;
                const other=(h[end+rightM]-h[end+leftM]-h[t+rightM]+h[t+leftM])/n;
                rows[j++]=m;
                rows[j++]=Math.sqrt(Math.max(0,mean(h2)-m*m));
                rows[j++]=v-m;
                rows[j++]=other-m;
                rows[j++]=prevM-m;
                rows[j++]=nextM-m;
                rows[j++]=Math.abs(prevM-nextM);
                for(let channel=0;channel<3;channel++) {
                    const avg=mean(tables[channel])/4096;
                    rows[j++]=avg;
                    rows[j++]=p[channel*area+i]-avg;
                }
            }
        }
        if(j!==rows.length) throw Error('Longitud de descriptores incorrecta.');
        return rows;
    }
    // Convertir los árboles en tablas contiguas una vez por worker.
    const compiled=new WeakMap();
    function compile(model) {
        if(compiled.has(model)) return compiled.get(model);
        const n=model.trees.reduce((sum,t)=>sum+t.length,0);
        const value=new Float64Array(n), col=new Int16Array(n);
        const left=new Uint32Array(n), right=new Uint32Array(n), roots=[];
        let i=0;
        for(const tree of model.trees) {
            const base=i;
            roots.push(base);
            for(const row of tree) {
                if(row.length===1) { col[i]=-1; value[i]=row[0]; }
                else {
                    col[i]=row[0]; value[i]=row[1];
                    left[i]=base+row[2]; right[i]=base+row[3];
                }
                i++;
            }
        }
        const forest={value,col,left,right,roots};
        compiled.set(model,forest);
        return forest;
    }
    function scores(model,rows) {
        const {value,col,left,right,roots}=compile(model);
        const out=new Float32Array(rows.length/columns);
        for(let k=0;k<out.length;k++) {
            let total=model.bias;
            for(let t=0;t<roots.length;t++) {
                let i=roots[t];
                while(col[i]>=0) i=rows[k*columns+col[i]]<=value[i]?left[i]:right[i];
                total+=value[i];
            }
            out[k]=1/(1+Math.exp(-total));
        }
        return out;
    }
    function refine(model,hu,z,side,p) {
        const area=side*side, offset=model.channel*area;
        const indices=[];
        let peak=0;
        for(let i=0;i<area;i++) {
            const v=p[offset+i];
            if(v>model.floor) indices.push(i);
            if(v>peak) peak=v;
        }
        if(peak<=model.gate) return [];
        const y=scores(model,features(hu,z,side,p,indices));
        const marks=[];
        for(let i=0;i<y.length;i++) if(y[i]>model.threshold) marks.push(indices[i]);
        return marks.length>=model.minimum?marks:[];
    }
    return {features,scores,refine,columns};
})();
