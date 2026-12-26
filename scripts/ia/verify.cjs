'use strict';
const fs=require('node:fs');
const {createIAEngine,iaMask}=require('../../js/ia-engine.js');
const wasm=fs.readFileSync(require.resolve('../../js/ia-unet.wasm'));
const engine=createIAEngine(new WebAssembly.Instance(new WebAssembly.Module(wasm)),fs.readFileSync('weights.f32'));
const {threshold,minCells,mirror}=JSON.parse(fs.readFileSync('selection.json','utf8'));
const raw=fs.readFileSync(0);
const size=130*130;
const slices=[];
for (let i=0;i<raw.length;i+=size) slices.push(raw.subarray(i,i+size));
for (let i=0;i<slices.length;i++) {
    const scores=engine(slices,i,mirror);
    process.stdout.write(Buffer.from(scores.buffer));
    process.stdout.write(iaMask(scores,threshold,minCells));
}
