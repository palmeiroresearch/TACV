'use strict';

// Laboratorio aislado. Solo procesa los píxeles públicos del paquete verificado.
// No recibe referencias a la serie del paciente ni escribe en MeasurementStore.
(() => {
    const el = id => document.getElementById('ia'+id);
    const dialog = el('Dialog');
    const ctx = el('Canvas').getContext('2d');
    const mb = n => (n/1e6).toLocaleString('es',{minimumFractionDigits:1,maximumFractionDigits:1})+' MB';
    let timeout;
    let pack=null, study=null, z=0, load=null, worker=null, masks=[], done=0, renderId=0;
    const desktopDemo = location.origin==='https://tacv.invalid';
    const idle = desktopDemo ? 'Modelo disponible durante esta sesión de la demo.'
        : 'Modelo disponible en este navegador para usar sin conexión.';
    if (desktopDemo) {
        el('Download').hidden=true;
        el('Save').hidden=true;
        el('About').textContent='Esta demo está aislada de internet. Importa el paquete con la red y cuatro TAC públicos al iniciar cada sesión.';
    }
    el('Size').textContent = mb(IAStore.size);
    el('Results').textContent = 'En la prueba, alguna marca coincidió con la anotación en 4 de 7 estudios con hemorragia. Hubo falsas alertas en 2 de 9 estudios negativos. De 59 cortes positivos, hubo coincidencia parcial en 22. Dice medio de 0,265.';

    function status(text,error=false) {
        el('Status').textContent=text;
        el('Status').classList.toggle('error',error);
    }
    function progress(current,total) {
        el('Meter').max=total;
        el('Meter').value=current;
        el('Progress').hidden=false;
    }
    function controls() {
        const busy=!!(load || worker);
        dialog.classList.toggle('ia-ready',!!pack);
        el('Setup').hidden=!!pack;
        el('Reading').hidden=el('Manage').hidden=!pack;
        el('Download').disabled=el('Import').disabled=!!load;
        el('Delete').disabled=el('Run').disabled=busy;
        el('Run').textContent=worker?'Analizando…':done?'Volver a analizar':'Analizar serie';
        if (!busy) el('Progress').hidden=true;
    }
    function stop() {
        load?.abort();
        load=null;
        clearTimeout(timeout);
        worker?.terminate();
        worker=null;
        masks=[];
        done=0;
        ++renderId;
        controls();
    }
    function clear() {
        stop();
        pack=study=null;
        ctx.clearRect(0,0,650,650);
        controls();
    }
    function cancel() {
        const processing=!!worker;
        stop();
        if (processing) go(z);
        status('Operación cancelada.');
    }

    async function install(source,file) {
        if (load || pack) return;
        const task=new AbortController();
        load=task;
        const {signal}=task;
        const cached=source==='cache';
        controls();
        try {
            status(cached?'Comprobando el dispositivo…':'Preparando el paquete…');
            if (!cached) progress(0,IAStore.size);
            const bytes=cached ? await IAStore.transaction('get',null,signal)
                : await IAStore.read(file,signal,(n,total)=>{
                    progress(n,total);
                    status((file?'Importando ':'Descargando ')+mb(n)+' de '+mb(total)+
                        ' · '+Math.floor(n*100/total)+' %');
                });
            if (signal.aborted) return;
            if (!bytes) { status('El modelo aún no está instalado.'); return; }
            status('Verificando la integridad del paquete…');
            const verified=await IAStore.verify(bytes);
            if (signal.aborted) return;
            if (!cached) await IAStore.transaction('put',bytes,signal);
            if (signal.aborted) return;
            pack=verified;
            el('Case').replaceChildren(...pack.examples.map((s,i)=>
                new Option('CT-ICH '+s.id+' · '+s.images.length+' cortes',i)));
            controls();
            switchStudy();
        } catch (e) {
            if (!signal.aborted) {
                const msg=e.name==='QuotaExceededError'?'No hay espacio suficiente en el navegador.':
                    e instanceof TypeError?'No se pudo descargar. Comprueba la conexión o importa el paquete local.':
                    e instanceof DOMException?'No se pudo acceder al almacenamiento de este navegador.':
                    e.message;
                status(msg,true);
            }
        } finally {
            if (load===task) { load=null; controls(); }
        }
    }

    // Los píxeles de referencia se usan únicamente para dibujar la capa turquesa.
    const readImage=url=>new Promise((resolve,reject)=>{
        const im=new Image();
        im.onload=()=>resolve(im);
        im.onerror=reject;
        im.src=url;
    });
    function overlay(mask,n,color) {
        const layer=document.createElement('canvas');
        layer.width=layer.height=n;
        const c=layer.getContext('2d'), pixels=c.createImageData(n,n);
        for (let i=0;i<mask.length;i++) if (mask[i]) {
            const edge=!mask[i-1] || !mask[i+1] || !mask[i-n] || !mask[i+n];
            pixels.data.set([...color,edge?255:54],i*4);
        }
        c.putImageData(pixels,0,0);
        ctx.imageSmoothingEnabled=false;
        ctx.drawImage(layer,0,0,650,650);
    }
    async function draw() {
        const id=++renderId;
        const ref=el('Truth').checked && study.refs[z];
        try {
            const [im,reference]=await Promise.all([readImage(study.images[z]),ref?readImage(ref):null]);
            if (id!==renderId) return;
            ctx.imageSmoothingEnabled=true;
            ctx.drawImage(im,0,0,650,650);
            if (el('Pred').checked && masks[z]) overlay(masks[z],130,[255,179,77]);
            if (reference) {
                const layer=document.createElement('canvas');
                layer.width=layer.height=650;
                const c=layer.getContext('2d');
                c.drawImage(reference,0,0);
                const pixels=c.getImageData(0,0,650,650).data;
                const mask=new Uint8Array(650*650);
                for (let i=0;i<mask.length;i++) mask[i]=pixels[4*i];
                overlay(mask,650,[38,255,227]);
            }
        } catch {
            if (id===renderId) status('No se pudo mostrar este corte.',true);
        }
    }
    function jumps(id,flags) {
        const strip=el(id);
        strip.replaceChildren();
        flags.forEach((flag,i)=>{
            if (!flag) return;
            const b=document.createElement('button');
            b.textContent=i+1;
            b.classList.toggle('on',i===z);
            b.onclick=()=>go(i);
            strip.append(b);
        });
    }
    function refresh() {
        const marked=masks.map(m=>m.some(Boolean));
        const count=marked.filter(Boolean).length;
        el('Summary').textContent=worker?'Análisis en curso…':!done?'Selecciona «Analizar serie».':
            count?'Cortes señalados ('+count+')':'Sin marcas del modelo.';
        jumps('Hits',worker?[]:marked);
        jumps('Refs',el('Truth').checked?study.refs:[]);
        if (el('Truth').checked && !study.refs.some(Boolean))
            el('Refs').textContent='Serie sin hemorragia anotada.';
    }
    function go(index) {
        z=Math.max(0,Math.min(study.images.length-1,index));
        el('Prev').disabled=z===0;
        el('Next').disabled=z===study.images.length-1;
        el('Counter').textContent=(z+1)+' / '+study.images.length;
        el('Slice').value=z+1;
        ctx.clearRect(0,0,650,650);
        refresh();
        draw();
    }
    function switchStudy() {
        stop();
        study=pack.examples[Number(el('Case').value)];
        el('Slice').max=study.images.length;
        el('Truth').checked=false;
        el('Pred').checked=true;
        go(study.start);
        status(idle);
    }
    function run() {
        if (!pack || worker || ResearchMode.isActive()) return;
        stop();
        el('Pred').checked=true;
        const fail=()=>{
            stop();
            go(z);
            status('No se completó el cálculo. Comprueba la compatibilidad con WebAssembly SIMD y la instalación sin conexión.',true);
        };
        try {
            const task=new Worker('js/ia-worker.js');
            worker=task;
            const watchdog=()=>{
                clearTimeout(timeout);
                timeout=setTimeout(()=>{ if (task===worker) fail(); },60000);
            };
            watchdog();
            controls();
            go(z);
            progress(0,study.inputs.length);
            status('Preparando el análisis local…');
            task.onerror=task.onmessageerror=()=>{ if (task===worker) fail(); };
            task.onmessage=({data})=>{
                if (task!==worker) return;
                if (data.error) { fail(); return; }
                watchdog();
                masks[data.z]=data.mask;
                if (data.z===z) draw();
                progress(++done,study.inputs.length);
                status('Analizando '+done+' de '+study.inputs.length+' cortes');
                if (done===study.inputs.length) {
                    clearTimeout(timeout);
                    task.terminate();
                    worker=null;
                    controls();
                    refresh();
                    status('Análisis local completado. Revisa también la referencia.');
                }
            };
            const {weights,threshold,minCells,mirror}=pack;
            task.postMessage({weights,threshold,minCells,mirror,start:z,inputs:study.inputs});
        } catch { fail(); }
    }

    document.addEventListener('click',e=>{
        if (!e.target.closest('#iaExamples') || dialog.open) return;
        if (ResearchMode.isActive()) {
            UI.showToast('Lectura con IA desactivada en modo investigación.','warning');
            return;
        }
        SeriesPanel.stopCine();
        ToolState.cancelInteraction();
        dialog.showModal();
        install('cache');
    });
    // Mientras el diálogo esté abierto, no enviar archivos al importador de DICOM.
    for (const kind of ['dragover','drop']) dialog.addEventListener(kind,e=>{
        e.preventDefault();
        e.stopPropagation();
    });
    dialog.addEventListener('keydown',e=>{
        e.stopPropagation();
        if (study && !e.target.matches('input,select')) {
            if (e.key==='ArrowLeft') go(z-1);
            if (e.key==='ArrowRight') go(z+1);
        }
    });
    dialog.addEventListener('close',clear);
    Storage.on('researchModeChanged',({active})=>{ if (active && dialog.open) dialog.close(); });
    el('Close').onclick=()=>dialog.close();
    el('Download').onclick=()=>install('network');
    el('Import').onclick=()=>el('File').click();
    el('File').onchange=e=>{
        const file=e.target.files[0];
        e.target.value='';
        if (file) install('file',file);
    };
    el('Cancel').onclick=cancel;
    el('Save').onclick=()=>{
        const a=document.createElement('a');
        a.href=URL.createObjectURL(new Blob([pack.bytes],{type:'application/octet-stream'}));
        a.download=IAStore.name;
        a.click();
        setTimeout(()=>URL.revokeObjectURL(a.href),30000);
    };
    el('Delete').onclick=async()=>{
        if (!confirm('¿Eliminar el paquete de IA de este navegador? Podrás descargarlo o importarlo de nuevo.')) return;
        try {
            await IAStore.transaction('delete');
            clear();
            status('Modelo eliminado de este navegador.');
        } catch { status('No se pudo eliminar el paquete.',true); }
    };
    el('Case').onchange=switchStudy;
    el('Run').onclick=run;
    el('Prev').onclick=()=>go(z-1);
    el('Next').onclick=()=>go(z+1);
    el('Slice').oninput=e=>go(Number(e.target.value)-1);
    el('Truth').onchange=()=>{ refresh(); draw(); };
    el('Pred').onchange=draw;
})();
