'use strict';
importScripts('ia-engine.js');
self.onmessage = async ({data}) => {
    try {
        const { weights, inputs, start, threshold, minCells, mirror }=data;
        const res=await fetch('ia-unet.wasm');
        if (!res.ok) throw Error();
        const {instance}=await WebAssembly.instantiate(await res.arrayBuffer());
        const predict=createIAEngine(instance, weights);
        const volume=inputs.map(s => Uint8Array.from(atob(s),v=>v.charCodeAt(0)));
        const order=volume.map((_,i)=>i).sort((a,b)=>Math.abs(a-start)-Math.abs(b-start));
        for (const z of order) {
            const mask=iaMask(predict(volume,z,mirror),threshold,minCells);
            self.postMessage({z,mask},[mask.buffer]);
        }
    } catch {
        self.postMessage({error:true});
    }
};
