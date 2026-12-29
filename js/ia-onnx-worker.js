import * as ort from '../lib/ort/ort.wasm.bundle.min.mjs';
import './ia-core.js';
import './ia-contexto.js';
import './ia-ajustes.js';

// Un worker por red. Terminarlo libera también la memoria lineal de WASM.
self.onmessage=async ({data:{wasm,model,volume,thresholds,stroke,side=192}})=>{
    try {
        ort.env.wasm.numThreads=1;
        ort.env.wasm.proxy=false;
        ort.env.wasm.wasmBinary=new Uint8Array(wasm);
        const net=await ort.InferenceSession.create(new Uint8Array(model),{executionProviders:['wasm']});
        // Un único tensor de entrada. Mantener ambas salidas solo hasta combinar
        // las dos orientaciones directamente en el volumen definitivo.
        const core=IACore.forSide(side);
        const area=core.area, input=new Float32Array(3*area);
        const ct=new ort.Tensor('float32',input,[1,3,side,side]);
        const refiners=IARefiners.filter(m=>m.side===side && (m.task==='sangre')===!stroke);
        const extra=refiners.reduce((bits,m)=>bits|m.bit,0);
        const scores=extra?new Float32Array(3*area):null;
        const masks=new Uint8Array(volume.length);
        for (let z=0;z<volume.length/area;z++) {
            core.input(volume,z,false,input);
            const {prob:normal}=await net.run({ct});
            for(let row=0;row<input.length;row+=side) input.subarray(row,row+side).reverse();
            const {prob:mirror}=await net.run({ct});
            const plane=masks.subarray(z*area,(z+1)*area);
            core.mask(normal.data,mirror.data,thresholds,stroke,plane,scores);
            normal.dispose();
            mirror.dispose();
            for(const model of refiners) {
                const marks=IAContexto.refine(model,volume,z,side,scores);
                for(const i of marks) plane[i]|=model.bit;
            }
            self.postMessage({done:z+1});
        }
        ct.dispose();
        await net.release();
        self.postMessage({masks,extra},[masks.buffer]);
    } catch (e) {
        self.postMessage({error:'Fallo de ONNX en este dispositivo. Comprueba la memoria y la compatibilidad con WebAssembly SIMD.'});
    }
};
