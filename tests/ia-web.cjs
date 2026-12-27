'use strict';
// Prueba de integración sobre los estudios DICOM reales anonimizados, externos al repositorio.
const fs=require('node:fs'), path=require('node:path'), os=require('node:os');
const http=require('node:http'), assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
const {ws}=require('./helpers/cdp.cjs');
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const root=path.resolve(__dirname,'..',process.env.IA_DIST?'dist':'.');
const browser=process.env.CHROME_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const high=!!process.env.IA_MASK_320;
const files=fs.readdirSync(process.env.IA_DICOM).filter(f=>f.endsWith('.dcm')).map(f=>path.resolve(process.env.IA_DICOM,f));
const mime={'.mjs':'text/javascript','.js':'text/javascript','.css':'text/css','.html':'text/html','.wasm':'application/wasm','.woff2':'font/woff2','.png':'image/png','.json':'application/json'};
const profile=fs.mkdtempSync(path.join(os.tmpdir(),'tacv-ia-'));
let requests=0, child, client, corruptBlock=high;

const srv=http.createServer((req,res)=>{
    let rel=new URL(req.url,'http://localhost').pathname.slice(1)||'index.html';
    const file=path.resolve(root,rel);
    if (!file.startsWith(root+path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
        res.writeHead(404); res.end(); return;
    }
    res.writeHead(200,{'Content-Type':mime[path.extname(file)]||'application/octet-stream','Cache-Control':'no-store'});
    const bytes=fs.readFileSync(file);
    if (rel.startsWith('models/web/')) requests++;
    if (corruptBlock && rel.startsWith('models/web/infarto320-') && rel.endsWith('.2.part')) {
        corruptBlock=false;
        bytes[0]^=1;
    }
    if (rel.endsWith('.1.part')) return setTimeout(()=>res.end(bytes),700);
    res.end(bytes);
});

async function run(){
    await new Promise(resolve=>srv.listen(0,'127.0.0.1',resolve));
    const url='http://127.0.0.1:'+srv.address().port+'/';
    const args=['--headless=new','--remote-debugging-port=0','--user-data-dir='+profile,
        '--window-size=1280,920','--no-first-run','--no-default-browser-check','about:blank'];
    child=spawn(browser,args,{stdio:'ignore'});
    const portFile=path.join(profile,'DevToolsActivePort');
    for(let k=0;k<120&&!fs.existsSync(portFile);k++) await wait(100);
    const port=fs.readFileSync(portFile,'utf8').split('\n')[0];
    const pages=await (await fetch('http://127.0.0.1:'+port+'/json/list')).json();
    const c=client=await ws(pages.find(p=>p.type==='page').webSocketDebuggerUrl);
    const ev=expr=>c.ev(expr);
    const until=async(expr)=>{
        for(let j=0;j<4200;j++){
            if(await ev(expr))return;
            await wait(100);
        }
        throw Error(expr+' | '+await ev('document.getElementById("brainStatus")?.textContent')+' '+c.errores.join(','));
    };
    const shot=async name=>{
        if(!process.env.IA_SCREENSHOTS)return;
        await wait(250);
        const r=await c.enviar('Page.captureScreenshot');
        fs.writeFileSync(path.join(process.env.IA_SCREENSHOTS,name+'.png'),Buffer.from(r.data,'base64'));
    };
    await c.enviar('Runtime.enable'); await c.enviar('Page.enable');
    await c.enviar('Page.navigate',{url});
    await until('document.readyState==="complete" && !!navigator.serviceWorker.controller');
    const choose=async (selector,files)=>{
        const {root:doc}=await c.enviar('DOM.getDocument');
        const {nodeId}=await c.enviar('DOM.querySelector',{nodeId:doc.nodeId,selector});
        await c.enviar('DOM.setFileInputFiles',{nodeId,files});
    };
    await ev('btnIA.click()');
    await until('brainModels.children[2].querySelector("button")');
    await shot('models');
    assert.equal(requests,0);
    const download=i=>ev('brainModels.children['+i+'].querySelector("button").click()');
    await download(0);
    await until('brainProgress.value>=29000000');
    await ev('brainCancel.click()');
    await until('brainCancel.hidden && brainModels.innerText.includes("Reanudar")');
    await download(0);
    await until('brainCancel.hidden && brainModels.children[0].querySelector("input").checked');
    await download(1);
    await until('brainCancel.hidden && brainModels.children[1].querySelector("input").checked');
    assert.ok(requests<=14);
    if(high) {
        const before=requests;
        await download(2);
        await until('brainCancel.hidden && brainStatus.innerText.includes("alterado") && brainModels.children[2].innerText.includes("Reanudar")');
        assert.equal(requests-before,3);
        await download(2);
        await until('brainCancel.hidden && brainModels.children[2].querySelector("input").checked');
        assert.equal(await ev('brainModels.children[1].querySelector("input").checked'),false);
        assert.equal(requests-before,7);
    }
    console.log('Descarga opcional, pausa y reanudación OK',requests);
    await c.enviar('Network.enable');
    await c.enviar('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0});
    await c.enviar('Page.reload');
    await wait(1100);
    await until('document.readyState==="complete" && !!document.getElementById("btnIA")');
    await choose('#fileInput',files);
    await wait(1800);
    await ev('btnIA.click()');
    console.log(await ev('brainSeries.textContent'),c.errores.slice(-2));
    await until('brainModels.children[1].querySelector("input").checked && !brainConfirm.disabled');
    if(high) {
        await until('!brainModels.children[2].querySelector("input").disabled');
        await ev('brainModels.children[2].querySelector("input").click()');
        assert.equal(await ev('brainModels.children[1].querySelector("input").checked'),false);
    }
    await ev('brainConfirm.click();brainRun.click()');
    await until('(brainProgress.value>0 && !brainCancel.hidden) || brainStatus.innerText.includes("Fallo")');
    await ev('brainCancel.click()');
    await until('brainCancel.hidden && brainDock.hidden');
    // Captura únicamente la huella de las dos salidas antes de pintarlas.
    await ev(`window.bits=new Uint8Array(${files.length}*192*192);
        window.detail=new Uint8Array(${high?files.length*320*320:0});
        window.Worker=class extends Worker {
            constructor(...args) {
                super(...args);
                this.addEventListener('message',e=>{
                    if(e.data.masks?.length===bits.length) e.data.masks.forEach((v,i)=>bits[i]|=v);
                    else if(e.data.masks) detail.set(e.data.masks);
                });
            }
        }`);
    const start=Date.now();
    await ev('brainRun.click()');
    await until('!brainDock.hidden || brainCancel.hidden');
    console.log('Análisis offline',await ev('brainStatus.textContent+" "+brainTime.textContent+" "+brainShift.textContent'),Date.now()-start,'ms');
    assert.equal(await ev('brainDock.hidden'),false);
    const hash=await ev(`crypto.subtle.digest('SHA-256',bits).then(a=>Array.from(new Uint8Array(a),b=>b.toString(16).padStart(2,"0")).join(""))`);
    const digest=bytes=>require('node:crypto').createHash('sha256').update(bytes).digest('hex');
    if(process.env.IA_MASK) {
        const ref=fs.readFileSync(process.env.IA_MASK);
        assert.equal(hash,digest(high?ref.map(v=>v&7):ref));
    }
    if(high) {
        const full=await ev(`crypto.subtle.digest('SHA-256',detail).then(a=>Array.from(new Uint8Array(a),b=>b.toString(16).padStart(2,"0")).join(""))`);
        assert.equal(full,digest(fs.readFileSync(process.env.IA_MASK_320)));
        assert.equal(await ev('brainTime.innerText.includes("320 × 320")'),true);
        console.log('Alta resolución OK',full);
    }
    console.log('Máscaras OK',hash);
    assert.equal(await ev('brainLayers.children.length'),6);
    await ev('brainJumps.querySelector("button").click()');
    await until('document.querySelector(".brain-mask") && brainJumps.querySelector("button").getAttribute("aria-current")==="true"');
    await shot('brain-desktop');
    await ev('brainHide.click()');
    assert.equal(await ev('document.querySelector(".brain-mask")'),null);
    await ev('brainHide.click();brainLayers.querySelector("input").click()');
    await c.enviar('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
    await until('brainDock.offsetWidth>230');
    await shot('brain-mobile');
    await ev("window.dispatchEvent(new CustomEvent('tacv:researchModeChanged',{detail:{active:true}}))");
    assert.equal(await ev('brainDock.hidden && !document.querySelector(".brain-mask")'),true);
    assert.deepEqual(c.errores,[]);
    console.log('Capas, navegación y limpieza OK');
    await ev('window.confirm=()=>true; btnIA.click()');
    await until('brainModels.children[0].innerText.includes("Eliminar")');
    for(const i of (high?[0,1,2]:[0,1])) {
        await ev('brainModels.children['+i+'].querySelectorAll("button")[1].click()');
        await until('brainCancel.hidden && brainModels.children['+i+'].innerText.includes("Importar")');
    }
    const pieces=fs.readdirSync(path.join(root,'models/web')).sort();
    const portable=Buffer.concat(['ort-',high?'infarto320-':'anatomia-'].flatMap(p=>pieces.filter(f=>f.startsWith(p)).map(f=>fs.readFileSync(path.join(root,'models/web',f)))));
    const local=path.join(profile,'test.tacvweb');
    for (const corrupt of [true,false]) {
        portable[portable.length-1]^=1;
        fs.writeFileSync(local,portable);
        await ev('brainModels.children['+(high?2:0)+'].querySelectorAll("button")[1].click()');
        await choose('#brainFile',[local]);
        await until('brainCancel.hidden && brainStatus.innerText.includes("'+(corrupt?'alterado':'verificado')+'")');
        assert.equal(await ev('brainModels.children['+(high?2:0)+'].querySelector("input").checked'),!corrupt);
    }
    console.log('Importación portátil offline, rechazo de archivo alterado y borrado OK');
}
run().then(()=>{process.exitCode=0}).catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{
    client?.cerrar();child?.kill();srv.close();
    setTimeout(()=>{fs.rmSync(profile,{force:true,recursive:true,maxRetries:4});process.exit(process.exitCode)},400);
});
