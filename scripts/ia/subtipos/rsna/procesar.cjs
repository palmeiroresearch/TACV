'use strict';
const fs=require('node:fs');
require('./rasgos.js');
const bytes=Buffer.alloc(512*512);
for(;;) {
    let off=0;
    while(off<bytes.length) {
        const n=fs.readSync(0,bytes,off,bytes.length-off);
        if(!n) {
            if(!off) process.exit(0);
            throw Error('Plano truncado');
        }
        off+=n;
    }
    const row=Buffer.from(RSNABrain.describe(bytes).buffer);
    for(let pos=0;pos<row.length;) pos+=fs.writeSync(1,row,pos,row.length-pos);
}
