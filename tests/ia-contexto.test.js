'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const context=vm.createContext({});
for(const filename of ['ia-contexto.js','ia-ajustes.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname,'../js',filename),'utf8'),context);
}
const {IARefiners:models,IAContexto:engine}=context;

test('Contexto · los modelos son compatibles con su red base y no pisan los bits originales',()=>{
    let bits=63;
    for(const model of models) {
        assert.equal(bits&model.bit,0);
        assert.equal(model.bit,model.bit&-model.bit);
        assert.equal(model.side,model.task==='sangre'?192:320);
        assert.ok(model.threshold>0 && model.threshold<1 && model.gate>=model.floor);
        assert.equal(model.trees.length,135);
        bits|=model.bit;
    }
    assert.equal(bits,255);
});

test('Contexto · validación de las tablas de decisión que se instalan offline',()=>{
    for(const model of models) {
        for(const tree of model.trees) {
            const pending=[0], visited=new Set();
            while(pending.length) {
                const i=pending.pop();
                assert.ok(!visited.has(i) && tree[i]);
                visited.add(i);
                const row=tree[i];
                assert.ok(row.every(Number.isFinite));
                if(row.length===1) continue;
                assert.equal(row.length,4);
                assert.ok(Number.isInteger(row[0]) && row[0]>=0 && row[0]<engine.columns);
                pending.push(row[2],row[3]);
            }
            assert.equal(visited.size,tree.length);
        }
    }
});
