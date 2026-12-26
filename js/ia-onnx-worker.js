import * as ort from '../lib/ort/ort.wasm.bundle.min.mjs';
import './ia-core.js';

// Un worker por red. Terminarlo libera también la memoria lineal de WASM.
self.onmessage=async ({data:{wasm,model,volume,thresholds,stroke}})=>{
    try {
        ort.env.wasm.numThreads=1;
        ort.env.wasm.proxy=false;
        ort.env.wasm.wasmBinary=new Uint8Array(wasm);
        const net=await ort.InferenceSession.create(new Uint8Array(model),{executionProviders:['wasm']});
        const run=async (z,mirror)=>{
            const ct=new ort.Tensor('float32',IACore.input(volume,z,mirror),[1,3,192,192]);
            const {prob}=await net.run({ct});
            const values=prob.data.slice();
            prob.dispose();
            ct.dispose();
            return values;
        };
        const masks=new Uint8Array(volume.length);
        for (let z=0;z<volume.length/IACore.area;z++) {
            const m=IACore.mask(await run(z,false),await run(z,true),thresholds,stroke);
            masks.set(m,z*IACore.area);
            self.postMessage({done:z+1});
        }
        await net.release();
        self.postMessage({masks},[masks.buffer]);
    } catch (e) {
        self.postMessage({error:'Fallo de ONNX en este dispositivo. Comprueba la memoria y la compatibilidad con WebAssembly SIMD.'});
    }
};
