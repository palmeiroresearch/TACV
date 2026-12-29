// Protocolo local binario con entrenar_contexto.py. No guarda tensores.
'use strict';
const fs=require('node:fs');
require('../../../js/ia-contexto.js');
const model=process.argv[2]?JSON.parse(fs.readFileSync(process.argv[2],'utf8')):null;
function read(ArrayType,n) {
    const result=new ArrayType(n), buf=Buffer.from(result.buffer);
    for(let offset=0;offset<buf.length;) {
        const size=fs.readSync(0,buf,offset,buf.length-offset);
        if(!size) throw Error('Tensor incompleto');
        offset+=size;
    }
    return result;
}
while(true) {
    const [side,depth,n]=read(Uint32Array,3);
    if(!side) break;
    const hu=read(Int16Array,side*side*depth);
    for(let i=0;i<n;i++) {
        const [z,count]=read(Uint32Array,2);
        const p=read(Float32Array,3*side*side);
        const indices=read(Uint32Array,count);
        const values=IAContexto.features(hu,z,side,p,indices);
        const bytes=Buffer.from((model?IAContexto.scores(model,values):values).buffer);
        for(let off=0;off<bytes.length;) off+=fs.writeSync(1,bytes,off,bytes.length-off);
    }
}
