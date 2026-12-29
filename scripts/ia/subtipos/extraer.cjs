'use strict';
const fs=require('node:fs');
require('../../../js/ia-contexto.js');
require('./regiones.js');
function read(Type,n) {
    const a=new Type(n), buf=Buffer.from(a.buffer);
    for(let pos=0;pos<buf.length;) {
        const size=fs.readSync(0,buf,pos,buf.length-pos);
        if(!size) throw Error('Volumen incompleto');
        pos+=size;
    }
    return a;
}
function send(a) {
    const buf=Buffer.from(a.buffer);
    for(let off=0;off<buf.length;) off+=fs.writeSync(1,buf,off,buf.length-off);
}
if(process.argv[2]) {
    const models=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));
    for(const scores of Subtipos.classify(models,read(Float32Array,read(Uint32Array,1)[0]*50)))
        send(scores);
} else {
    const [depth,n]=read(Uint32Array,2);
    const hu=read(Int16Array,depth*192**2);
    for(let i=0;i<n;i++) {
        const z=read(Uint32Array,1)[0];
        const regions=Subtipos.regions(hu,z,read(Float32Array,3*192**2));
        send(Uint32Array.of(regions.length));
        for(const {pixels,features} of regions) {
            send(Uint32Array.of(pixels.length));
            send(Uint32Array.from(pixels));
            send(features);
        }
    }
}
