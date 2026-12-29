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

require('../js/ia-core.js');
const ia=globalThis.IACore;
function headers() {
    const tilt=4.5*Math.PI/180;
    return Array.from({length:30},(_,i)=>({
        modality:'CT',sopClassUID:'1.2.840.10008.5.1.4.1.1.2',rows:512,cols:512,
        bitsAllocated:16,pixelData:{length:512*512},studyInstanceUID:'study',seriesInstanceUID:'series',
        sopInstanceUID:'slice'+i,bodyPart:'HEAD',contrastAgentPresent:true,contrastVolume:0,
        rescaleSlope:1,rescaleIntercept:-1024,pixelSpacing:[.49,.49],
        imageOrientation:[1,0,0,0,Math.cos(tilt),-Math.sin(tilt)],
        imagePosition:[0,i<15?0:-1,i*5+(i<15?0:.08)]
    }));
}
test('ASPECTS · volumen explícito 0 ml y cortes paralelos inclinados requieren verificación explícita',()=>{
    const rows=headers().reverse();
    const g=ia.inspectManual(rows);
    assert.ok(!g.manualOnly && g.uncertain && g.tilted);
    assert.equal(g.order[0],29);
    assert.ok(g.spacing>4.97 && g.spacing<5);
    assert.throws(()=>ia.inspect(rows),/contraste/);
    rows.forEach(f=>f.contrastAgentPresent=false);
    assert.throws(()=>ia.inspect(rows),/Inclinación/);
    assert.ok(ia.verified(rows,true).origins);
});
test('ASPECTS · fallar ante contraste, geometría discordante o mezcla de series',()=>{
    for(const volume of [null,undefined,20,NaN,-1]) {
        const rows=headers();
        rows[12].contrastVolume=volume;
        assert.throws(()=>ia.inspectManual(rows),/contraste/);
    }
    for(const change of [{seriesInstanceUID:'other'},{imagePosition:[0,0,12]},
        {imageOrientation:[1,0,0,0,1,0]},{contrastAgentPresent:false,contrastVolume:30}]) {
        const rows=headers();
        Object.assign(rows[10],change);
        assert.throws(()=>ia.inspectManual(rows));
    }
    for(const angle of [.25,Math.PI/2,Math.PI/4]) {
        const rows=headers();
        rows.forEach(f=>f.imageOrientation=[1,0,0,0,Math.cos(angle),Math.sin(angle)]);
        assert.throws(()=>ia.inspectManual(rows));
    }
});

test('IA · la confirmación no sustituye controles de seguridad',()=>{
    const series=headers();
    assert.throws(()=>ia.verified(series,false),/Confirma/);
    assert.throws(()=>ia.verified(series),/Confirma/);
    assert.ok(ia.verified(series,true).uncertain);
    for (const change of [{contrastEvidence:true},{contrastVolume:null},{contrastVolume:12},
        {rescaleSlopeMissing:true},{localizer:true},{imagePosition:[0,0,800]}]) {
        const rows=headers();
        Object.assign(rows[17],change);
        assert.throws(()=>ia.verified(rows,true));
    }
    const a=.15;
    series.forEach(f=>f.imageOrientation=[1,0,0,0,Math.cos(a),-Math.sin(a)]);
    assert.ok(ia.inspectManual(series).manualOnly);
    assert.throws(()=>ia.verified(series,true),/manual/);
});
test('IA · alinear vecinos en coordenadas DICOM conserva el plano central y su espejo',()=>{
    const rows=headers();
    const {origins}=ia.verified(rows,true);
    const tilt=4.5*Math.PI/180;
    const jump=origins[15][1]-origins[14][1];
    assert.ok(Math.abs(jump-(-Math.cos(tilt)-5.08*Math.sin(tilt))/.49)<1e-6);
    for (const n of [192,320]) {
        const core=ia.forSide(n),area=n*n;
        const buffer=new Int16Array(area*3);
        for(let j=0;j<buffer.length;j++) buffer[j]=(j%n+Math.floor((j%area)/n))%100;
        const locations=origins.slice(13,16);
        const plain=core.input(buffer,1,false);
        const aligned=core.input(buffer,1,false,undefined,locations);
        const mirror=core.input(buffer,1,true,undefined,locations);
        assert.deepEqual(plain.subarray(area,2*area),aligned.subarray(area,2*area));
        const expected=(40-jump*(n-1)/511-39)/27;
        assert.ok(Math.abs(aligned[2*area+20*n+20]-expected)<1e-6);
        for(let j=0;j<aligned.length;j+=17) assert.equal(aligned[j],mirror[j+n-1-2*(j%n)]);
    }
});
