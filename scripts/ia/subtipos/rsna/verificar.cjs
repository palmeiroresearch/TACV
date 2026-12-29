'use strict';
// Reproducir la segunda etapa de los cinco clasificadores sin LightGBM.
const fs=require('node:fs');
const models=process.argv.slice(2).map(p=>JSON.parse(fs.readFileSync(p,'utf8')));
const bytes=fs.readFileSync(0);
const x=new Float32Array(bytes.buffer,bytes.byteOffset,bytes.byteLength/4);
let k=0;
const scores=[];
while(k<x.length) {
    const n=x[k++];
    if(!Number.isInteger(n)||n<10||n>80||k+n*147>x.length) throw Error('Serie incompleta');
    const v=new Float32Array(310);
    for(let i=0;i<n;i++) {
        const cur=k+147*i,prev=k+147*Math.max(i-1,0),next=k+147*Math.min(n-1,i+1);
        v.set(x.subarray(cur,cur+147));
        for(let j=0;j<147;j++) v[j+147]=(x[prev+j]+x[next+j])/2;
        let pos=294;
        for(const j of [0,17,34,51,52,53,54,60,83,84,85,86,115,116,117,118])
            v[pos++]=Math.abs(x[prev+j]-x[next+j]);
        for(const m of models) {
            let sum=0;
            for(let node of m.trees) {
                while(Array.isArray(node)) node=node[v[node[0]]<=node[1]?2:3];
                sum+=node;
            }
            scores.push(1/(1+Math.exp(-sum)));
        }
    }
    k+=147*n;
}
process.stdout.write(Buffer.from(Float64Array.from(scores).buffer));
