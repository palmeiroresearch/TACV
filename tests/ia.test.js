'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const crypto = require('node:crypto').webcrypto;
const pako = require('../lib/pako.min.js');
const { createIAEngine, iaMask } = require('../js/ia-engine.js');
const split = require('../scripts/ia/split.json');
const { test: comparison, validation } = require('../scripts/ia/results.json');
const asset = file => fs.readFileSync(require.resolve('../'+file));
const store = vm.runInNewContext(asset('js/ia-store.js').toString()+'\nIAStore',
    { crypto, pako, TextDecoder, Uint8Array, DOMException });
const bytes = asset('models/'+store.name);

test('IA · separación por paciente y correspondencia de las referencias CT-ICH',async()=>{
    const ids = [...split.train,...split.validation,...split.test];
    assert.equal(new Set(ids).size,82);
    assert.equal(ids.length,82);
    for (const [group,report] of [[split.validation, validation],[split.test,comparison]]) {
        assert.deepEqual(new Set(group),new Set(Object.keys(report.cases).map(Number)));
    }
    const pack = await store.verify(bytes);
    assert.equal(pack.threshold,validation.threshold);
    assert.equal(pack.minCells,validation.minCells);
    assert.equal(pack.mirror,validation.mirror);
    assert.equal(pack.examples.length,4);
    for (const example of pack.examples) {
        assert.ok(split.test.includes(example.id));
        const expected = comparison.cases[example.id];
        assert.equal(example.inputs.length,expected.total);
        assert.equal(example.images.length,expected.total);
        assert.equal(example.refs.filter(Boolean).length,expected.positive);
    }
});

test('IA · rechaza paquetes truncados o modificados y permite cancelar la lectura',async()=>{
    const broken=Buffer.from(bytes);
    broken[125]^=1;
    await assert.rejects(store.verify(broken),/verificación/);
    await assert.rejects(store.verify(bytes.subarray(1)),/incompatible/);
    const ctl = new AbortController();
    await assert.rejects(store.read(new Blob([bytes]),ctl.signal,()=>ctl.abort()),{name:'AbortError'});
});

test('IA · el motor local reproduce las marcas de CT-ICH 97 sin recibir anotaciones',async()=>{
    const data=await store.verify(bytes);
    const wasm = new WebAssembly.Module(asset('js/ia-unet.wasm'));
    assert.deepEqual(WebAssembly.Module.imports(wasm),[]);
    const predict=createIAEngine(new WebAssembly.Instance(wasm),data.weights);
    const inputs=data.examples.find(ex=>ex.id===97).inputs.map(s=>Buffer.from(s,'base64'));
    const slices=[];
    for (let z=0;z<inputs.length;z++) {
        const mask=iaMask(predict(inputs,z,data.mirror),data.threshold,data.minCells);
        if (mask.some(Boolean)) slices.push(z+1);
    }
    assert.deepEqual(slices,[16,20,21,22,23]);
});
