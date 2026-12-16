'use strict';

// Prueba sobre una instancia de ensayo de la demo. El directorio sample contiene
// únicamente el fantoma generado por build.py. No se usan estudios externos.
const { ws } = require('../../tests/helpers/cdp.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

async function run() {
    const sample = path.resolve(process.argv[2]);
    const port = Number(process.argv[3]);
    const tabs = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
    const page = tabs.find(t => t.url === 'https://tacv.invalid/index.html');
    const client = await ws(page.webSocketDebuggerUrl);
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tacv-library-'));
    const ev = expression => client.ev(expression);
    async function until(condition) {
        for (let i = 0; i < 120; i++) {
            if (await ev(condition)) return;
            await wait(100);
        }
        throw Error('Tiempo agotado en ' + condition);
    }
    try {
        // Dos estudios en carpetas con el mismo nombre, con un duplicado y un
        // localizador. El segundo estudio contiene archivos sin extensión.
        execFileSync('python3', ['-c', `
import pydicom, sys
from pathlib import Path
src, root = map(Path,sys.argv[1:])
a, b = root/'casos/a/CT', root/'casos/b/CT'
for folder in [a,b]: folder.mkdir(parents=True)
for n in [1,2,3]:
    f = pydicom.dcmread(src/f'demo-{n}.dcm')
    f.PatientName = 'SINTETICO^UNO'
    f.save_as(a/f'{n}.DCM')
    if n==1:
        f.save_as(a/'duplicado.dcm')
        f.SeriesInstanceUID='2.25.333'
        f.ImageType=['ORIGINAL','PRIMARY','LOCALIZER']
        f.save_as(a/'localizador.dcm')
    else:
        f.StudyInstanceUID='2.25.111'
        f.SeriesInstanceUID='2.25.222'
        f.SOPInstanceUID='2.25.444'+str(n)
        f.PatientName = 'SINTETICO^DOS'
        f.save_as(b/str(n))
(a/'.DS_Store').write_bytes(b'')
(root/'vacia').mkdir()
(root/'vacia/no-es-dicom.dcm').write_bytes(b'dummy')
`, sample, tmp]);
        await client.enviar('Page.enable');
        await client.enviar('Page.reload');
        await wait(1200);
        await until('typeof CaseLibrary !== "undefined"');
        await client.enviar('Page.setInterceptFileChooserDialog', {enabled:true});
        const {root} = await client.enviar('DOM.getDocument');
        const {nodeId} = await client.enviar('DOM.querySelector', {nodeId:root.nodeId,selector:'#clDirInput'});
        assert.ok(await ev('clDirInput.webkitdirectory && clDirInput.hasAttribute("data-session-only")'));
        await ev('CaseLibrary.open()');
        async function pick(folder, button = 'btnClOpenFolder') {
            await client.enviar('Runtime.evaluate', {expression: button + '.click()',userGesture:true});
            await wait(150);
            assert.equal(await ev('clDirInput.files.length'),0);
            await client.enviar('DOM.setFileInputFiles', {nodeId, files:[folder]});
            await until('clDirInput.files.length > 0 && !clBody.querySelector(".cl-progress")');
        }
        await pick(sample);
        assert.equal(await ev('clCount.innerText'),'1 estudio');
        assert.ok(await ev('clBody.innerText.includes("32 sl") && clBody.innerText.includes("Demo Sintetica")'));
        await pick(sample,'btnClRefresh');
        assert.equal(await ev('clDirInput.files.length'),32);
        await pick(path.join(tmp,'casos'));
        assert.equal(await ev('clCount.innerText'),'2 estudios');
        await ev('clSearch.value="Dos"; clSearch.dispatchEvent(new Event("input"))');
        assert.equal(await ev('clBody.querySelectorAll(".cl-case").length'),1);
        assert.ok(await ev('clBody.innerText.includes("2 sl")'));
        await ev('clBody.querySelector(".cl-case-open").click()');
        await until('SeriesPanel.getSeries().length === 2');
        assert.ok(await ev('SeriesPanel.getSeries().every(f => f.patientName === "SINTETICO^DOS")'));
        await ev('CaseLibrary.open()');
        await pick(path.join(tmp,'vacia'));
        assert.equal(await ev('clBody.querySelectorAll(".cl-case").length'),1);
        await pick(path.join(tmp,'casos'));
        assert.equal(await ev('clCount.innerText'),'2 estudios');
        assert.ok(await ev('clBody.innerText.includes("3 sl")'));
        // La lectura fallida no debe bloquear ni sustituir el estudio activo.
        fs.renameSync(path.join(tmp,'casos/a/CT/3.DCM'), path.join(tmp,'moved'));
        await ev('clSearch.value="Uno";clSearch.dispatchEvent(new Event("input"));clBody.querySelector(".cl-case-open").click()');
        await until('document.body.innerText.includes("incompleta")');
        assert.equal(await ev('SeriesPanel.getSeries().length'),2);
        await pick(sample);
        await ev('clBody.querySelector(".cl-case-open").click()');
        await until('SeriesPanel.getSeries().length === 32');
        assert.deepEqual(client.errores, []);
        console.log('OK: importación plana y anidada, reindexación, filtros, duplicados, lectura fallida y recuperación.');
    } finally {
        client.cerrar();
        fs.rmSync(tmp, {recursive:true,force:true});
    }
}
run().then(() => process.exit(0), e => {console.error(e);process.exit(1);});
