'use strict';
globalThis.IAWeb=(()=>{
    const el=id=>document.getElementById('brain'+id);
    const lab=el('Lab'), dock=el('Dock'), meter=el('Progress');
    const labels=['Ventrículos','Línea media','Sangre','Infarto visible','Patrón agudo','Patrón antiguo (baja cobertura)'];
    const colors=['#65d6ff','#ffe75d','#ff6477','#63e6ad','#ffae54','#c8a4ff'];
    const titles={anatomia:'Anatomía y hemorragia',infarto:'Infarto visible'};
    const names=Object.keys(titles);
    const cards={};
    let task=null, target, result=null, valid=false;
    const status=s=>el('Status').textContent=s;
    const selected=()=>names.filter(n=>cards[n].ready && cards[n].check.checked);
    function controls() {
        el('Confirm').disabled=!!task || !valid;
        el('Run').disabled=!!task || !valid || !selected().length || !el('Confirm').checked;
        for(const card of Object.values(cards)) {
            card.check.disabled=!!task || !card.ready;
            for(const b of card.buttons.children) b.disabled=!!task;
        }
        el('Cancel').hidden=!task;
        document.getElementById('iaExamples').disabled=!!task;
    }
    function progress(a,b) {
        meter.max=b;
        meter.value=a;
        meter.hidden=false;
    }
    function transfer(a,b) {
        progress(a,b);
        status((a/1e6).toFixed(1)+' de '+(b/1e6).toFixed(1)+' MB · '+(a===b?'Verificando…':'Instalando…'));
    }
    function button(parent,text,fn) {
        const b=document.createElement('button');
        b.textContent=text;
        b.onclick=fn;
        parent.append(b);
        return b;
    }
    for(const name of names) {
        const card=document.createElement('section');
        card.innerHTML='<label><input type="checkbox" disabled><b></b></label><p></p><div></div>';
        card.querySelector('b').textContent=titles[name];
        const check=card.querySelector('input');
        check.onchange=controls;
        el('Models').append(card);
        cards[name]={check,info:card.querySelector('p'),buttons:card.querySelector('div')};
    }
    async function refresh() {
        for(const name of names) {
            const card=cards[name], {buttons,check,info}=card;
            const state=await IAWebStore.state(name);
            const ready=state==='ready';
            if (card.ready!==ready) check.checked=ready;
            card.ready=ready;
            info.textContent=(name==='anatomia'?'Ventrículos, línea media y sangre':'Patrones visibles, agudos y antiguos')+
                ' · 89 MB'+(ready?' · Instalado':'');
            buttons.replaceChildren();
            if (ready) {
                button(buttons,'Guardar paquete',()=>operate(async signal=>{
                    const wasm=await IAWebStore.load(IARuntime,signal);
                    const model=await IAWebStore.load(IAModels[name],signal);
                    signal.throwIfAborted();
                    const a=document.createElement('a');
                    a.href=URL.createObjectURL(new Blob([wasm,model],{type:'application/octet-stream'}));
                    a.download='TACV-'+IAModels[name].base+'.tacvweb';
                    a.click();
                    setTimeout(()=>URL.revokeObjectURL(a.href),30000);
                    status('Paquete portátil preparado con el motor incluido.');
                }));
            } else {
                button(buttons,state==='partial'?'Reanudar':'Descargar',()=>operate(async signal=>{
                    await IAWebStore.download(name,signal,transfer);
                    status('Modelo verificado y disponible sin conexión.');
                }));
                button(buttons,'Importar',()=>{ target=name; el('File').click(); });
            }
            if (state!=='empty') button(buttons,'Eliminar',()=>{
                if (confirm('¿Eliminar '+titles[name]+' de este navegador?'))
                    operate(async ()=>{ await IAWebStore.remove(name); status('Modelo eliminado.'); });
            });
        }
        controls();
    }
    async function operate(fn) {
        if (task || !lab.open) return;
        const controller=task=new AbortController();
        controls();
        status('Preparando…');
        try {
            await fn(controller.signal);
        } catch(e) {
            status(controller.signal.aborted?'Operación cancelada.':
                e.name==='QuotaExceededError'?'Espacio insuficiente en este navegador.':
                e instanceof TypeError?'No se completó la operación. Comprueba la conexión y el navegador.':e.message);
        } finally {
            task=null;
            meter.hidden=true;
            if (lab.open) await refresh().catch(()=>status('Almacenamiento local no disponible.'));
            controls();
        }
    }
    function checkSeries() {
        const series=SeriesPanel.getSeries();
        valid=false;
        try {
            IACore.inspect(series);
            el('Series').textContent='Serie abierta · '+series.length+' cortes';
            valid=true;
        } catch(e) { el('Series').textContent=e.message; }
        el('Confirm').checked=false;
        el('Confirm').disabled=!valid;
        controls();
    }
    el('File').onchange=e=>{
        const file=e.target.files[0];
        e.target.value='';
        if (file) operate(async signal=>{
            await IAWebStore.install(target,file,signal,transfer);
            status('Archivo verificado e instalado.');
        });
    };
    document.addEventListener('click',e=>{
        if (!e.target.closest('.ia-open') || lab.open) return;
        if (ResearchMode.isActive()) return UI.showToast('Lectura con IA desactivada en modo investigación.','warning');
        SeriesPanel.stopCine();
        ToolState.cancelInteraction();
        checkSeries();
        status('');
        lab.showModal();
        refresh().catch(()=>status('No se pudo abrir el almacenamiento local.'));
    });
    el('Close').onclick=()=>lab.close();
    el('Cancel').onclick=()=>task?.abort();
    el('Confirm').onchange=controls;
    document.getElementById('iaExamples').onclick=()=>lab.close();
    lab.onclose=()=>task?.abort();
    lab.onkeydown=e=>e.stopPropagation();
    lab.ondrop=lab.ondragover=e=>{ e.preventDefault(); e.stopPropagation(); };
    function runWorker(data,signal,tick) {
        signal.throwIfAborted();
        return new Promise((resolve,reject)=>{
            const worker=new Worker('./js/ia-onnx-worker.js',{type:'module'});
            let timer;
            const cancel=()=>finish(signal.reason);
            function finish(error,masks) {
                worker.terminate();
                clearTimeout(timer);
                signal.removeEventListener('abort',cancel);
                if(error) reject(error);
                else resolve(masks);
            }
            function timeout() {
                clearTimeout(timer);
                timer=setTimeout(()=>finish(Error('Sin respuesta del motor. Prueba con una sola red.')),120000);
            }
            signal.addEventListener('abort',cancel,{once:true});
            worker.onerror=()=>finish(Error('No se pudo ejecutar el motor local. Comprueba la instalación del visor.'));
            worker.onmessage=({data:m})=>{
                if (m.error) return finish(Error(m.error));
                if (m.masks) return finish(null,m.masks);
                timeout();
                tick(m.done);
            };
            timeout();
            try { worker.postMessage(data,[data.wasm,data.model,data.volume.buffer]); }
            catch(e) { finish(e); }
        });
    }
    el('Run').onclick=()=>operate(async signal=>{
        const start=performance.now(), series=SeriesPanel.getSeries();
        const geo=IACore.inspect(series), jobs=selected(), count=series.length;
        const masks=new Uint8Array(count*IACore.area);
        for (const [i,name] of jobs.entries()) {
            const spec=IAModels[name], stroke=name==='infarto';
            status(titles[name]+' · Verificando archivos y preparando cortes…');
            progress(i*count,count*jobs.length);
            const volume=await IACore.prepare(series,geo,stroke,signal);
            const wasm=await IAWebStore.load(IARuntime,signal);
            const model=await IAWebStore.load(spec,signal);
            const m=await runWorker({volume,wasm,model,stroke,thresholds:spec.thresholds},signal,n=>{
                progress(i*count+n,count*jobs.length);
                status(titles[name]+' · Corte '+n+' de '+count);
            });
            if (m.length!==masks.length) throw Error('Dimensiones de salida incorrectas.');
            for(let j=0;j<m.length;j++) masks[j]|=m[j];
        }
        signal.throwIfAborted();
        if (series!==SeriesPanel.getSeries() || ResearchMode.isActive() || !lab.open) return;
        const seconds=((performance.now()-start)/1000).toFixed(1);
        show({series,geo,masks,jobs,seconds});
        lab.close();
    });
    function show(r) {
        result=r;
        r.bits=(r.jobs.includes('anatomia')?4:0)|(r.jobs.includes('infarto')?8:0);
        r.visible=true;
        r.present=r.geo.order.map((_,z)=>{
            const start=z*IACore.area;
            return r.masks.subarray(start,start+IACore.area).reduce((v,b)=>v|b,0);
        });
        el('Time').textContent=r.series.length+' cortes · '+r.seconds+' s';
        el('Hide').textContent='Ocultar capas';
        el('Layers').replaceChildren();
        labels.forEach((label,i)=>{
            if (!r.jobs.includes(names[Math.floor(i/3)])) return;
            const row=document.createElement('label'), check=document.createElement('input');
            check.type='checkbox';
            check.checked=!!(r.bits&(1<<i));
            row.style.color=check.style.accentColor=colors[i];
            row.append(check,label);
            el('Layers').append(row);
            check.onchange=()=>{
                if (check.checked) r.bits|=1<<i;
                else r.bits&=~(1<<i);
                update();
            };
        });
        el('Shift').textContent='';
        if (r.jobs.includes('anatomia')) {
            const shift=IACore.shift(r.masks,IAModels.anatomia.shift);
            el('Shift').textContent='Desviación exploratoria · '+(shift===null?'no evaluable':shift?'marca':'sin marca')+
                ' · Solo detectó 5 de 12 casos y marcó 8 de 27 negativos. No mide mm.';
        }
        dock.hidden=false;
        fitNarrow();
        update();
    }
    const narrow=matchMedia('(max-width: 680px)');
    function fitNarrow() {
        if (result && narrow.matches && !document.getElementById('metadataPanel').classList.contains('collapsed'))
            document.getElementById('metaToggle').click();
    }
    narrow.addEventListener('change',fitNarrow);
    function clear() {
        task?.abort();
        if (lab.open) checkSeries();
        if (!result) return;
        result=null;
        dock.hidden=true;
        el('Layers').replaceChildren();
        el('Jumps').replaceChildren();
        el('Time').textContent=el('Shift').textContent='';
        ViewportLayout.getAll().forEach(draw);
    }
    function current() {
        for (const b of el('Jumps').children)
            b.setAttribute('aria-current',String(+b.textContent===SeriesPanel.getActiveIndex()+1));
    }
    function update() {
        const r=result;
        const marks=r.geo.order.filter((_,z)=>r.bits&r.present[z]).sort((a,b)=>a-b);
        const jumps=el('Jumps');
        jumps.textContent=!r.bits?'Selecciona una capa':marks.length?'Cortes con marcas':'Sin marcas en estas capas. No descarta lesiones.';
        for(const i of marks) button(jumps,String(i+1),()=>{
            const vp=ViewportLayout.getActive();
            if (!vp?.hasCurrentImage() || (vp.mprPlane && vp.mprPlane!=='axial')) {
                const axial=ViewportLayout.getAll().find(v=>v.hasCurrentImage() && (!v.mprPlane || v.mprPlane==='axial'));
                if (!axial) return UI.showToast('Selecciona la serie activa en una vista axial.','warning');
                ToolState.setActiveViewport(axial);
            }
            SeriesPanel.stopCine();
            SeriesPanel.jumpTo(i);
        });
        current();
        ViewportLayout.getAll().forEach(draw);
    }
    const palette=colors.map(hex=>hex.slice(1).match(/../g).map(x=>parseInt(x,16)));
    const pos=Array.from({length:512},(_,i)=>Math.round(i*191/511));
    function paint(r,z) {
        if (r.cache?.z===z && r.cache.bits===r.bits) return r.cache.canvas;
        const canvas=document.createElement('canvas');
        canvas.width=canvas.height=512;
        const ctx=canvas.getContext('2d'), img=ctx.createImageData(512,512);
        const offset=z*IACore.area;
        for(let y=0;y<512;y++) {
            const row=offset+192*pos[r.geo.flipY?511-y:y];
            for(let x=0;x<512;x++) {
                const code=r.masks[row+pos[r.geo.flipX?511-x:x]]&r.bits;
                if (!code) continue;
                const p=(y*512+x)*4;
                let count=0,red=0,green=0,blue=0;
                for(let i=0;i<6;i++) if (code&(1<<i)) {
                    red+=palette[i][0]; green+=palette[i][1]; blue+=palette[i][2]; count++;
                }
                img.data[p]=red/count; img.data[p+1]=green/count; img.data[p+2]=blue/count; img.data[p+3]=145;
            }
        }
        ctx.putImageData(img,0,0);
        r.cache={z,bits:r.bits,canvas};
        return canvas;
    }
    // Canvas separado: no se incluye en exportaciones, mediciones ni informes.
    function draw(vp) {
        const r=result;
        if (!r?.visible || !r.bits || r.series!==SeriesPanel.getSeries() || !vp.hasCurrentImage() ||
            (vp.mprPlane && vp.mprPlane!=='axial') || ResearchMode.isActive()) {
            vp.iaCanvas?.remove();
            vp.iaCanvas=null;
            return;
        }
        const z=r.geo.order.indexOf(vp.state.sliceIndex);
        if (!vp.iaCanvas) {
            vp.iaCanvas=document.createElement('canvas');
            vp.iaCanvas.className='overlay-canvas brain-mask';
            vp.cell.insertBefore(vp.iaCanvas,vp.overlayCanvas);
        }
        const c=vp.iaCanvas, ctx=c.getContext('2d');
        if(c.width!==vp.overlayCanvas.width) c.width=vp.overlayCanvas.width;
        if(c.height!==vp.overlayCanvas.height) c.height=vp.overlayCanvas.height;
        ctx.clearRect(0,0,c.width,c.height);
        if (!(r.present[z]&r.bits)) return;
        const p=vp.imageToCanvas(0,0), x=vp.imageToCanvas(1,0), y=vp.imageToCanvas(0,1);
        if (![p,x,y].every(q=>q && Number.isFinite(q.x+q.y))) return;
        ctx.save();
        ctx.setTransform(x.x-p.x,x.y-p.y,y.x-p.x,y.y-p.y,p.x,p.y);
        ctx.imageSmoothingEnabled=false;
        ctx.drawImage(paint(r,z),0,0);
        ctx.restore();
        ctx.fillStyle='#201907e6';
        ctx.fillRect(6,c.height-84,121,22);
        ctx.fillStyle='#ffcf94';
        ctx.font='bold 12px sans-serif';
        ctx.fillText('IA experimental',14,c.height-69);
    }
    el('Hide').onclick=()=>{
        result.visible=!result.visible;
        el('Hide').textContent=result.visible?'Ocultar capas':'Mostrar capas';
        ViewportLayout.getAll().forEach(draw);
    };
    el('Clear').onclick=clear;
    Storage.on('sliceChanged',()=>{if(result) current();});
    Storage.on('researchModeChanged',({active})=>{ if(active) { lab.close(); clear(); } });
    return {clear,draw};
})();
