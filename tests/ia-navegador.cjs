'use strict';
// Prueba de integración sobre los ejemplos CT-ICH reales incluidos en el paquete.
const fs=require('node:fs'), path=require('node:path'), os=require('node:os');
const http=require('node:http'), assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
const {ws}=require('./helpers/cdp.cjs');
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const root=path.resolve(__dirname,'..',process.env.IA_DIST?'dist':'.');
const browser=process.env.CHROME_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const pack='models/ct-ich-02.tacvia';
const mime={'.js':'text/javascript','.css':'text/css','.html':'text/html','.wasm':'application/wasm','.woff2':'font/woff2','.png':'image/png','.json':'application/json'};
const profile=fs.mkdtempSync(path.join(os.tmpdir(),'tacv-ia-'));
let requests=0, child, client;

const srv=http.createServer((req,res)=>{
    let rel=new URL(req.url,'http://localhost').pathname.slice(1)||'index.html';
    const file=path.resolve(root,rel);
    if (!file.startsWith(root+path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
        res.writeHead(404); res.end(); return;
    }
    res.writeHead(200,{'Content-Type':mime[path.extname(file)]||'application/octet-stream','Cache-Control':'no-store'});
    const bytes=fs.readFileSync(file);
    if (rel!==pack) return res.end(bytes);
    requests++;
    // Pausa visible a mitad de la descarga para verificar progreso y cancelación.
    res.write(bytes.subarray(0,2000000));
    setTimeout(()=>res.end(bytes.subarray(2000000)),600);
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
        for(let j=0;j<280;j++){
            if(await ev(expr))return;
            await wait(100);
        }
        throw Error(expr+' | '+await ev('document.getElementById("iaStatus")?.textContent')+' '+c.errores.join(','));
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
    await shot('welcome');
    assert.equal(requests,0);
    await ev('document.querySelector(".ia-welcome").click();iaExamples.click()');
    await until('iaDialog.open && !iaDownload.disabled');
    await shot('install');
    assert.equal(requests,0);
    await ev('iaDownload.click()');
    await until('iaMeter.value>0 && iaMeter.value<iaMeter.max');
    await ev('iaCancel.click()');
    await wait(700);
    assert.equal(await ev('IAStore.transaction("get").then(v=>!v)'),true);
    console.log('OK sin descarga inicial, progreso y cancelación');
    await ev('iaDownload.click()');
    await until('!iaReading.hidden && !iaRun.disabled');
    assert.equal(requests,2);
    await ev('iaRun.click();iaCase.value=1;iaCase.dispatchEvent(new Event("change"))');
    await wait(450);
    assert.equal(await ev('iaHits.children.length'),0);
    await c.enviar('Network.enable');
    await c.enviar('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0});
    await c.enviar('Page.reload');
    await wait(1200);
    await until('document.readyState==="complete" && !!document.getElementById("btnIA")');
    await ev('btnIA.click();iaExamples.click()');
    await until('iaDialog.open && !iaReading.hidden && !iaRun.disabled');
    await ev('iaRun.click()');
    await until('!iaRun.disabled && iaStatus.textContent.includes("completado")');
    assert.equal(await ev('iaHits.children.length'),5);
    await ev('iaHits.firstChild.click();iaTruth.click()');
    assert.equal(await ev('iaRefs.children.length'),9);
    await shot('reading');
    console.log('OK análisis local sin red, marcas y referencia');
    await ev('window.confirm=()=>true;iaDelete.click()');
    await until('iaReading.hidden');
    const choose=async filename=>{
        const {root:doc}=await c.enviar('DOM.getDocument');
        const {nodeId}=await c.enviar('DOM.querySelector',{nodeId:doc.nodeId,selector:'#iaFile'});
        await c.enviar('DOM.setFileInputFiles',{nodeId,files:[filename]});
    };
    const modified=fs.readFileSync(path.join(root,pack));
    modified[42]^=1;
    const broken=path.join(profile,'broken.tacvia');
    fs.writeFileSync(broken,modified);
    const truncated=path.join(profile,'truncated.tacvia');
    fs.writeFileSync(truncated,modified.subarray(0,1200));
    await choose(truncated);
    await until('iaStatus.textContent.includes("tamaño")');
    await choose(broken);
    await until('iaStatus.textContent.includes("verificación")');
    assert.equal(await ev('IAStore.transaction("get").then(v=>!v)'),true);
    await choose(path.join(root,pack));
    await until('!iaReading.hidden && !iaRun.disabled');
    assert.equal(requests,2);
    await c.enviar('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
    await shot('mobile');
    assert.equal(await ev('iaDialog.scrollWidth<=iaDialog.clientWidth+1'),true);
    await ev('iaRun.click();iaClose.click()');
    await wait(300);
    assert.equal(await ev('iaReading.hidden && !iaDialog.open'),true);
    await ev('btnIA.click();iaExamples.click()');
    await until('iaDialog.open && !iaReading.hidden');
    await ev("window.dispatchEvent(new CustomEvent('tacv:researchModeChanged',{detail:{active:true}}))");
    await until('!iaDialog.open && iaReading.hidden');
    console.log('OK eliminación, rechazo de modelo alterado, importación sin red y vista móvil');
}
run().then(()=>{process.exitCode=0}).catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{
    client?.cerrar();child?.kill();srv.close();
    setTimeout(()=>{fs.rmSync(profile,{force:true,recursive:true,maxRetries:4});process.exit(process.exitCode)},400);
});
