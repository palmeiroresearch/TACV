'use strict';
// Compartido entre el visor y el worker. Ejes del modelo en LPS, de inferior a superior.
globalThis.IACore = (function forSide(N) {
    if (N!==192 && N!==320) throw Error('Resolución de IA no admitida.');
    const area=N*N;
    const clamp = (v,a,b) => Math.max(a, Math.min(v,b));
    const vector = (v,n) => v?.length === n && v.every(Number.isFinite);
    function inspect(series) { return check(series,false); }
    // Revisión por plano. Nunca se entrega esta geometría al worker de IA.
    function inspectManual(series) { return check(series,true); }
    function check(series,manual) {
        let uncertain=false,tilted=false;
        if (!series?.length) throw Error('Abre una serie DICOM para analizarla.');
        if (series.length<10 || series.length>80) throw Error('Se requieren entre 10 y 80 cortes.');
        const ref=series[0], seen=new Set();
        const order=series.map((f,i)=>{
            if (f.modality!=='CT' || f.sopClassUID!=='1.2.840.10008.5.1.4.1.1.2' ||
                f.rows!==512 || f.cols!==512 || f.bitsAllocated!==16 || f.pixelData?.length!==512*512 ||
                f.localizer || /LOCALIZER|SCOUT|DERIVED|MIP|ANGIO/.test(f.imageType))
                throw Error('Se requiere TC axial original de 512 × 512 y 16 bits.');
            if (f.bodyPart && !['HEAD','BRAIN','SKULL','CRANIUM'].includes(f.bodyPart))
                throw Error('La región DICOM no corresponde a una TC de cráneo.');
            if (f.contrastVolume!=null && f.contrastVolume!==0)
                throw Error('Volumen de contraste positivo o inválido. Solo se admite TC sin contraste.');
            if (f.contrastAgentPresent) {
                if (f.contrastVolume!==0) throw Error('DICOM indica un agente de contraste. Solo se admite TC sin contraste.');
                if (!manual) throw Error('Agente de contraste con volumen 0 ml. No se puede verificar la ausencia de contraste.');
                uncertain=true;
            }
            if (!f.studyInstanceUID || !f.seriesInstanceUID || !f.sopInstanceUID || seen.has(f.sopInstanceUID) ||
                ['studyInstanceUID','seriesInstanceUID','frameOfReferenceUID','patientID','patientName','patientDOB']
                    .some(k=>f[k]!==ref[k])) throw Error('Hay identificadores ausentes, repetidos o de series distintas.');
            seen.add(f.sopInstanceUID);
            if (f.rescaleSlopeMissing || f.rescaleInterceptMissing || !Number.isFinite(f.rescaleSlope) ||
                f.rescaleSlope<=0 || !Number.isFinite(f.rescaleIntercept) || (f.rescaleType && f.rescaleType!=='HU'))
                throw Error('No se puede comprobar la calibración en UH.');
            const p=f.imagePosition, a=f.imageOrientation, s=f.pixelSpacing;
            if (!vector(s,2) || s.some((v,j)=>v<.3 || v>.85 || Math.abs(v-ref.pixelSpacing[j])>.001) ||
                Math.abs(s[0]-s[1])>.001) throw Error('El píxel debe ser cuadrado, entre 0,3 y 0,85 mm.');
            if (!vector(p,3) || !vector(a,6) ||
                a.some((v,j)=>Math.abs(v-ref.imageOrientation[j])>.0001))
                throw Error('Falta geometría axial válida o cambia la orientación entre cortes.');
            const drift=Math.hypot(p[0]-ref.imagePosition[0],p[1]-ref.imagePosition[1]);
            if (a.some((v,j)=>Math.abs(Math.abs(v)-(j===0||j===4?1:0))>.001) || drift>.5) {
                // Solo rotación en torno al eje izquierda-derecha. No se
                // interpolan cortes entre sí ni se transfieren sondas entre niveles.
                if (!manual || drift>2 || Math.abs(Math.abs(a[0])-1)>.001 ||
                    Math.max(Math.abs(a[1]),Math.abs(a[2]),Math.abs(a[3]))>.001 ||
                    Math.abs(Math.hypot(a[4],a[5])-1)>.001 || Math.abs(a[5])>Math.sin(Math.PI/18))
                    throw Error('Inclinación o desplazamiento entre cortes incompatible.');
                tilted=true;
            }
            return i;
        }).sort((i,j)=>series[i].imagePosition[2]-series[j].imagePosition[2]);
        const [, , , , cy,cz]=ref.imageOrientation;
        const steps=order.slice(1).map((i,j)=>{
            const a=series[i].imagePosition,b=series[order[j]].imagePosition;
            const dz=a[2]-b[2];
            return tilted ? Math.sign(cy)*(cy*dz-cz*(a[1]-b[1])) : dz;
        });
        const dz=steps.reduce((a,b)=>a+b)/steps.length;
        if (dz<1.999 || dz>8.001 || steps.some(d=>Math.abs(d-dz)>.03*dz))
            throw Error('Se requiere separación regular de 2 a 8 mm. Revisa cortes ausentes o duplicados.');
        const geo={order, flipX:ref.imageOrientation[0]<0,flipY:ref.imageOrientation[4]<0};
        if (manual) Object.assign(geo,{spacing:dz,uncertain,tilted,manualOnly:uncertain||tilted});
        return geo;
    }
    const f32=Math.fround, scale=f32(2.55);
    const axis=Array.from({length:N},(_,i)=>i*511/(N-1));
    function nearestEven(x) {
        const lo=Math.floor(x);
        return x-lo===.5 ? lo+(lo&1) : Math.round(x);
    }
    // Igual que motor.py: ventana por especialista antes de interpolar, extremos alineados.
    async function prepare(series,{order,flipX,flipY},stroke,signal) {
        const out=new Int16Array(order.length*area);
        let min=Infinity,max=-Infinity;
        for (let z=0;z<order.length;z++) {
            signal.throwIfAborted();
            const f=series[order[z]], pixels=f.pixelData;
            const sample=(x,y)=>{
                const raw=pixels[(flipY?511-y:y)*512+(flipX?511-x:x)];
                const hu=f32(raw*f.rescaleSlope+f.rescaleIntercept);
                if (raw!==f.pixelPaddingValue) { min=Math.min(min,hu); max=Math.max(max,hu); }
                return stroke ? Math.trunc(clamp(f32(f32(hu+10)*scale),0,255)) : clamp(hu,-20,120);
            };
            let k=z*area;
            for (const y of axis) {
                const a=Math.floor(y), b=Math.min(a+1,511), dy=y-a;
                const col=x=>sample(x,a)*(1-dy)+sample(x,b)*dy;
                for (const x of axis) {
                    const l=Math.floor(x), dx=x-l;
                    const v=f32(col(l)*(1-dx)+col(Math.min(l+1,511))*dx);
                    out[k++]=nearestEven(stroke?f32(f32(v/scale)-10):v);
                }
            }
            await new Promise(resolve=>setTimeout(resolve,0));
        }
        if (!Number.isFinite(min+max) || min>-200 || max<300) throw Error('Rango de UH incompatible.');
        return out;
    }
    function input(hu,z,mirror,x=new Float32Array(3*area)) {
        for (let c=0;c<3;c++) {
            const start=clamp(z+c-1,0,hu.length/area-1)*area;
            for (let j=0;j<area;j++) x[c*area+j]=(clamp(hu[start+(mirror?j+(N-1)-2*(j%N):j)],-15,110)-39)/27;
        }
        return x;
    }
    function mask(a,b,thresholds,stroke,result=new Uint8Array(area),scores=null) {
        for (let i=0;i<area;i++) {
            let bits=0;
            for (let c=0;c<3;c++) {
                const k=i+c*area, p=f32((a[k]+b[k+(N-1)-2*(i%N)])/2);
                if (!Number.isFinite(p)) throw Error('Resultado numérico inválido.');
                if (scores) scores[k]=p;
                if (p>thresholds[c]) bits|=1<<c;
            }
            if (stroke) {
                if ((bits&6)===6) bits&=1;
                if (bits&6) bits|=1;
                bits<<=3;
            }
            result[i]=bits;
        }
        return result;
    }
    // Clasificador de desviación
    function quantile(values,q=.5) {
        values.sort((a,b)=>a-b);
        const i=(values.length-1)*q, k=Math.floor(i);
        return values[k]+(i-k)*(values[Math.ceil(i)]-values[k]);
    }
    // Replica especialistas/desviacion.py. Salida binaria exploratoria, sin distancia.
    function shift(m,{weights,center,scale,threshold}) {
        const curves=[], offsets=[], sides=[0,0];
        for(let start=0;start<m.length;start+=area) {
            const ys=[], xs=[], vent=[];
            for(let y=0;y<N;y++) {
                const mid=[];
                for(let x=0;x<N;x++) {
                    const bits=m[start+y*N+x];
                    if (bits&1) vent.push(y*N+x);
                    if (bits&2) mid.push(x);
                    if (bits&4) sides[x<96?0:1]++;
                }
                if (mid.length) { ys.push(y); xs.push(quantile(mid)); }
            }
            const length=ys.length;
            if (length<42 || ys[length-1]-ys[0]<60) continue;
            const n=Math.max(6,Math.floor(length/6));
            let sx=0,sy=0,sxy=0,syy=0;
            for(let i=0;i<length;i++) if(i<n || i>=length-n) {
                sx+=xs[i]; sy+=ys[i]; sxy+=xs[i]*ys[i]; syy+=ys[i]*ys[i];
            }
            const a=(2*n*sxy-sx*sy)/(2*n*syy-sy*sy), b=(sx-a*sy)/(2*n);
            curves.push(quantile(xs.map((x,i)=>Math.abs(x-a*ys[i]-b)).slice(n,-n),.85));
            if(vent.length>=32) offsets.push(Math.abs(quantile(vent.map(i=>i%N-a*Math.floor(i/N)-b))));
        }
        if (curves.length<3 || offsets.length<2) return null;
        const features=[quantile(curves),quantile(curves,.9),quantile(offsets),quantile(offsets,.9),
            Math.log1p((sides[0]+sides[1])*1000/m.length),Math.log1p(Math.abs(sides[0]-sides[1])*1000/m.length)];
        const score=features.reduce((sum,x,i)=>sum+(x-center[i])/scale[i]*weights[i+1],weights[0]);
        return 1/(1+Math.exp(-score))>=threshold;
    }
    return {inspect,inspectManual,prepare,input,mask,area,forSide,shift:N===192?shift:undefined};
})(192);
