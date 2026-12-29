'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
require('../js/aspects-atlas.js');
require('../js/aspects-core.js');
const core=globalThis.AspectsCore;
const detect=require('../js/detect-core.js');

test('ASPECTS · no puntuar con 9, con duda o con región no evaluable',()=>{
    const a=Array(9).fill('0');
    for(const votes of [a,[...a,null],[...a,'?'],[...a,'x']]) assert.equal(core.score(votes).value,null);
    assert.equal(core.score([...a,'1']).value,9);
    assert.equal(core.score(Array(10).fill('1')).value,0);
    assert.equal(core.score(Array(10).fill('0')).value,10);
});

test('Atlas de Sun · regiones presentes en su nivel y lado LPS',()=>{
    for(const k of [0,1]) {
        const sets=core.regions({x:160,y:160,angle:0,sx:3,sy:3},k);
        for(const [i,cells] of sets.entries()) {
            assert.equal(cells.length>0,(i%10<7)===(k===0));
            assert.ok(cells.every(j=>i<10?j%320<=160:j%320>160));
        }
    }
});

test('Sonda · no medir sin escala, sin calibración o con una línea degenerada',()=>{
    const seed={x:20,y:45},mid={anterior:{x:50,y:10},posterior:{x:50,y:90}};
    const frame={rows:100,cols:100,rescaleSlope:1,rescaleIntercept:0,pixelSpacing:[1,1]};
    assert.throws(()=>detect.aspectsProbe({...frame,pixelSpacing:null},seed,mid),/espaciado/);
    assert.throws(()=>detect.aspectsProbe({...frame,rescaleSlopeMissing:true},seed,mid),/calibración/);
    assert.throws(()=>detect.aspectsProbe(frame,seed,{...mid,anterior:mid.posterior}),/línea/);
    assert.throws(()=>detect.aspectsProbe(frame,{...seed,x:49},mid),/solapan/);
    assert.throws(()=>detect.aspectsProbe(frame,{...seed,x:2},mid),/campo/);
});
