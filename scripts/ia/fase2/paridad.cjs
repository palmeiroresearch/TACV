'use strict';
// Solo para pruebas locales. Las imágenes viajan por stdin y no se escriben a disco.
const fs=require('node:fs');
require('./refinar.js');
const {remote,geometry,shift}=globalThis.TACVRefine;
const spec=JSON.parse(fs.readFileSync(process.argv[3],'utf8'));
const data=fs.readFileSync(0);
if(process.argv[2]==='continuidad') {
    const scores=new Float32Array(data.buffer,data.byteOffset,data.byteLength/4);
    process.stdout.write(globalThis.TACVRefine.grow(scores,spec));
} else if(process.argv[2]==='anatomia') {
    const labels=new Uint8Array(data.buffer,data.byteOffset,data.length);
    process.stdout.write(JSON.stringify([geometry(labels),shift(labels,spec.coeficientes)]));
} else if(process.argv[2]==='infarto') {
    const area=192*192, depth=data.length/(area*(2+3*4));
    if(!Number.isInteger(depth)) throw Error('Estudio incompleto');
    const hu=new Int16Array(data.buffer,data.byteOffset,depth*area);
    const masks=new Uint8Array(depth*area);
    for(let z=0;z<depth;z++) {
        const p=new Float32Array(data.buffer,data.byteOffset+hu.byteLength+z*area*12,3*area);
        masks.set(remote(p,hu,z,spec),z*area);
    }
    process.stdout.write(masks);
} else throw Error('Modelo desconocido');
