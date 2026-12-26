'use strict';

// Red fija. El paquete aporta pesos y datos, nunca código ejecutable.
function createIAEngine(instance, weights) {
    const { memory, input, weights: offset, infer } = instance.exports;
    new Uint8Array(memory.buffer, offset(), weights.length).set(weights);
    const patch = new Float32Array(memory.buffer, input(), 128 * 128 * 3);

    return (volume, z, mirror) => {
        const out = new Float32Array(130 * 130);
        const neighbors = [volume[z-1] || volume[z], volume[z], volume[z+1] || volume[z]];
        for (let pass=0; pass <= Number(mirror); pass++) {
            let j=0;
            for (let y=1; y<=128; y++) for (let x=1; x<=128; x++) {
                const i=y*130+(pass ? 129-x : x);
                for (const a of neighbors) patch[j++]=(a[i]-110)/65;
            }
            const ptr=infer();
            if (!ptr) throw Error('Arquitectura incompatible');
            const logits=new Float32Array(memory.buffer, ptr, 128*128);
            j=0;
            for (let y=1; y<=128; y++) for (let x=1; x<=128; x++) {
                const i=y*130+(pass ? 129-x : x);
                const p=Math.fround(1/(1+Math.exp(-logits[j++])));
                if (!Number.isFinite(p)) throw Error('Resultado no válido');
                out[i]=pass ? (out[i]+p)/2 : p;
            }
        }
        return out;
    };
}

// Componentes conectados en ocho direcciones. La corona exterior es cero.
function iaMask(scores, threshold, minCells) {
    const mask=new Uint8Array(130*130);
    const seen=new Uint8Array(mask.length);
    for (let i=0; i<scores.length; i++) {
        if (seen[i] || scores[i]<threshold) continue;
        const cells=[i];
        seen[i]=1;
        for (let n=0; n<cells.length; n++) {
            for (const d of [-131,-130,-129,-1,1,129,130,131]) {
                const j=cells[n]+d;
                if (!seen[j] && scores[j]>=threshold) {
                    cells.push(j);
                    seen[j]=1;
                }
            }
        }
        if (cells.length>=minCells) for (const k of cells) mask[k]=1;
    }
    return mask;
}
if (typeof module!=='undefined') module.exports={createIAEngine,iaMask};
