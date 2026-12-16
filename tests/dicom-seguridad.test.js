'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function visor() {
    const ctx = vm.createContext({});
    for (const name of ['config', 'research-core', 'series-manager', 'mpr-volume', 'dicom-parser-bridge']) {
        const file = path.join(__dirname, '..', 'js', name + '.js');
        vm.runInContext(fs.readFileSync(file, 'utf8'), ctx, { filename: file });
    }
    return vm.runInContext('({DicomBridge,SeriesManager,MprVolume})', ctx);
}

function corte(z, extra = {}) {
    return {
        cols: 5, rows: 5, pixelData: new Int16Array(25),
        pixelSpacing: [1,1], sliceThickness: 5, imagePosition: [0,0,z],
        imageOrientation: [1,0,0,0,1,0], patientID: 'SINTETICO',
        studyInstanceUID: '2.25.1', seriesInstanceUID: '2.25.2',
        sopInstanceUID: '2.25.3.' + z, ...extra,
    };
}

test('decodifica Big Endian, signo en el bit 11 y valores sin signo de 16 bits', () => {
    const { DicomBridge: d } = visor();
    const pixel = (bytes, signed, bits, le = true) => d._extractPixelData({
        byteArray: new Uint8Array(bytes), elements: { x7fe00010: { dataOffset: 0, length: bytes.length } }
    }, 1, 1, 16, signed, bits, le)[0];
    assert.equal(pixel([4,40], 0,16,false), 1064);
    assert.equal(pixel([255,15], 1,12), -1);
    assert.equal(pixel([0,248], 1,12), -2048);
    assert.equal(pixel([64,156], 0,16), 40000);
    assert.throws(() => pixel([1,2,3,4], 0,16), /Longitud/);
});

test('separa identidad y geometría, ordena por posición y conserva la selección original', () => {
    const { SeriesManager: s } = visor();
    const frames = [0,10,5].map((z,i) => corte(z,{ instanceNumber: i+1 }));
    assert.equal(s.add(frames), 0);
    assert.deepEqual(frames.map(f => f.imagePosition[2]), [0,5,10]);
    assert.equal(s.add([corte(5),corte(10)]), 1);
    assert.equal(s.getAll()[0].frames.length, 3);
    for (const extra of [{ seriesInstanceUID: '' }, { patientID: 'B' }, { studyInstanceUID: '2.25.4' },
        { frameOfReferenceUID: '2.25.5' }, { imageOrientation: [-1,0,0,0,-1,0] }, { pixelSpacing: [1,2] }]) {
        assert.equal(s.add([corte(0), corte(5, extra)]), -1);
    }
});

test('MPR alinea una marca física con gantry inclinado y calibra cada corte por separado', () => {
    const { MprVolume: v } = visor();
    // Orígenes con avance vertical de 5 mm y seno de inclinación 0,2.
    // La misma marca en la rejilla ortogonal cae en filas 3, 2 y 1.
    const cos = Math.sqrt(1 - 0.2**2);
    const frames = [0,1,2].map(i => {
        const f = corte(i*5, {imageOrientation: [1,0,0,0,cos,0.2], rescaleSlope: i+1, rescaleIntercept: -10});
        f.pixelData[(3-i)*5+1] = 40;
        return f;
    });
    assert.equal(v.setSeries(frames), true);
    assert.ok(Math.abs(v.getDims().spacingZ - 5*cos) < 1e-6);
    for (let i=0; i<3; i++) {
        assert.equal(v._rawData[i*25+11], 40*(i+1)-10);
        assert.equal(v.valorCrudoEn(0.3,0.5,(i+0.5)/3), 40);
    }
    assert.equal(v.valorCrudoEn(0.3,0.9,0.1), null);
});

test('MPR descarta el volumen anterior si la geometría nueva es insuficiente', () => {
    const { MprVolume: v } = visor();
    for (const frames of [[corte(0)], [corte(0),corte(0)], [corte(0),corte(5),corte(15)],
        [corte(0),corte(5,{imagePosition:null})], [corte(0),corte(5,{pixelSpacing:null})]]) {
        assert.equal(v.setSeries([corte(0),corte(5)]), true);
        assert.equal(v.setSeries(frames), false);
        assert.equal(v.isReady(), false);
        assert.equal(v.valorCrudoEn(0,0,0), null);
    }
});
