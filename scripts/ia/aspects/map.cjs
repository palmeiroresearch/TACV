'use strict';
const fs=require('node:fs');
require('../../../js/aspects-atlas.js');
require('../../../js/aspects-core.js');
const bytes=fs.readFileSync(0);
const hu=new Int16Array(bytes.buffer,bytes.byteOffset,bytes.byteLength/2);
if(hu.length%AspectsCore.area) throw Error("Volumen incompleto");
const levels=AspectsCore.suggest(hu);
if(!levels) process.exit(0);
for(const [k,t] of levels.entries()) {
    const map=new Uint8Array(320*320);
    AspectsCore.regions(t,k).forEach((cells,id)=>{for(const i of cells)map[i]=id+1;});
    fs.writeSync(1,Buffer.from([t.z]));
    fs.writeFileSync(1,map);
}
