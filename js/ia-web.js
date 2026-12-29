'use strict';
globalThis.IAWeb=(()=>{
    const el=id=>document.getElementById('brain'+id);
    const lab=el('Lab'), dock=el('Dock'), meter=el('Progress');
    const labels=['Ventrículos','Línea media','Sangre','Infarto visible','Patrón agudo','Patrón antiguo (baja cobertura)',
        'Sangre · contexto','Agudo · contexto'];
    const colors=['#65d6ff','#ffe75d','#ff6477','#63e6ad','#ffae54','#c8a4ff','#ff9b64','#f6db55'];
    const titles={anatomia:'Anatomía y hemorragia',infarto:'Infarto · Rápido',infarto320:'Infarto · Alta resolución'};
    const names=Object.keys(titles);
    const descriptions={
        anatomia:'Ventrículos, línea media y sangre con capa de contexto',
        infarto:'192 × 192 · Menor consumo de recursos',
        infarto320:'320 × 320 · Incluye Agudo · contexto. Mayor consumo'
    };
    function choose(name) {
        if (name==='infarto') cards.infarto320.check.checked=false;
        if (name==='infarto320') cards.infarto.check.checked=false;
    }
    const cards={};
    let task=null, opening=null, target, result=null, valid=false, manual=false, checkedSeries=null;
    const status=s=>el('Status').textContent=s;
    const selected=()=>names.filter(n=>cards[n].ready && cards[n].check.checked);
    function controls() {
        const busy=!!task || !!opening;
        el('Open').disabled=busy;
        el('Confirm').disabled=busy || !valid;
        el('Consent').hidden=!valid;
        document.getElementById('openAspects').disabled=busy || !manual;
        document.getElementById('openAspects').hidden=!manual;
        el('Run').hidden=!valid;
        el('Run').disabled=busy || !valid || !selected().length || !el('Confirm').checked;
        el('Next').textContent=!selected().length?'Selecciona al menos un modelo instalado.':
            !el('Confirm').checked?'Confirma las condiciones de la serie para activar el análisis.':'';
        el('Next').hidden=!el('Next').textContent;
        for(const card of Object.values(cards)) {
            card.check.disabled=busy || !card.ready;
            for(const b of card.buttons.children) b.disabled=busy;
        }
        el('Cancel').hidden=!task;
        document.getElementById('iaExamples').disabled=busy;
    }
    function progress(a,b) {
        meter.max=b;
        meter.value=a;
        if (meter.hidden) {
            meter.hidden=false;
            el('Cancel').scrollIntoView({block:'nearest'});
        }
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
        check.onchange=()=>{
            if(check.checked) choose(name);
            controls();
        };
        el('Models').append(card);
        cards[name]={check,info:card.querySelector('p'),buttons:card.querySelector('div')};
    }
    async function refresh(prefer) {
        for(const name of names) {
            const card=cards[name], {buttons,check,info}=card;
            const state=await IAWebStore.state(name);
            const ready=state==='ready';
            if (card.ready!==ready) {
                check.checked=ready && (name!=='infarto320' || !cards.infarto.check.checked || prefer===name);
                if(check.checked) choose(name);
            }
            card.ready=ready;
            info.textContent=descriptions[name]+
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
                    return name;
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
        if (task || opening || !lab.open) return;
        const controller=task=new AbortController();
        controls();
        status('Preparando…');
        el('Cancel').scrollIntoView({block:'nearest'});
        let prefer;
        try {
            prefer=await fn(controller.signal);
        } catch(e) {
            status(controller.signal.aborted?'Operación cancelada.':
                e.name==='QuotaExceededError'?'Espacio insuficiente en este navegador.':
                e instanceof TypeError?'No se completó la operación. Comprueba la conexión y el navegador.':e.message);
        } finally {
            task=null;
            meter.hidden=true;
            if (lab.open) await refresh(prefer).catch(()=>status('Almacenamiento local no disponible.'));
            controls();
        }
    }
    function checkSeries() {
        const series=SeriesPanel.getSeries();
        checkedSeries=series;
        valid=manual=false;
        el('Confirm').checked=false;
        el('Series').textContent=series?.length?'Serie abierta · '+series.length+' cortes':'Sin serie abierta';
        el('Reason').textContent='';
        el('Verify').textContent='';
        try {
            const geo=IACore.inspectManual(series);
            manual=true;
            valid=!geo.manualOnly;
            el('Reason').textContent=[
                geo.uncertain?'El DICOM indica un agente con 0 ml. Verifica el protocolo original. Si hay duda, no continúes.':'',
                geo.manualOnly?'La geometría solo permite revisión manual.':
                geo.tilted?'Serie inclinada o desplazada. Se alinearán los cortes vecinos. Sin capas de contexto ni estimación de desviación.':''
            ].filter(Boolean).join(' ');
            el('Verify').textContent=geo.uncertain?
                'He verificado en el protocolo original que no se administró contraste. Confirmo que la TC de cráneo está anonimizada y es de uso experimental.':
                'Confirmo que es una TC de cráneo sin contraste, anonimizada y de uso experimental.';
        } catch(e) {
            el('Reason').textContent=series?.length?e.message:
                'Selecciona todos los cortes de una TC craneal sin contraste. Si tienes un ZIP, descomprímelo primero.';
        }
        el('Open').hidden=valid;
        el('Reason').hidden=!el('Reason').textContent;
        el('Aspects').hidden=!manual;
        el('Aspects').textContent=valid?'Guía manual sin descargas. Para revelar la IA solo necesitas Infarto · Alta resolución.':
            'Solo revisión manual. Descargar modelos no cambiará la compatibilidad de esta serie.';
        controls();
    }
    el('Open').onclick=()=>el('Images').click();
    el('Images').onchange=async e=>{
        const files=Array.from(e.target.files);
        e.target.value='';
        if(!files.length || opening || task || !lab.open) return;
        const op=opening=new AbortController();
        const info=el('Load');
        info.hidden=false;
        info.textContent='Leyendo archivos en este dispositivo…';
        controls();
        try {
            if(files.some(f=>/\.zip$/i.test(f.name))) throw Error('Descomprime el ZIP y elige los archivos DICOM.');
            const frames=await DicomLoader.loadFiles(files,{onProgress:(n,total)=>{
                if(!op.signal.aborted) info.textContent='Leyendo '+n+' de '+total+'…';
            }});
            if(op.signal.aborted || !lab.open || ResearchMode.isActive()) return;
            const images=frames.filter(f=>!f.localizer);
            if(!images.length) throw Error('No se pudo leer la serie completa. Elige los cortes DICOM originales.');
            if(new Set(images.map(f=>SeriesManager.groupKey(f))).size!==1)
                throw Error('Selecciona los cortes de una sola serie o abre el estudio desde el visor.');
            if(activateFrames(images)<0) throw Error('Comprueba identificadores y cortes duplicados.');
            checkSeries();
            info.hidden=true;
        } catch(err) {
            if(!op.signal.aborted) info.textContent=err.message;
        } finally {
            if(opening===op) { opening=null; controls(); }
        }
    };
    el('File').onchange=e=>{
        const file=e.target.files[0];
        e.target.value='';
        if (file) operate(async signal=>{
            await IAWebStore.install(target,file,signal,(a,b)=>{
                progress(a,b);
                status((a<=b/2?'Verificando':'Instalando')+' paquete · '+Math.floor(a*100/b)+'%');
            });
            status('Archivo verificado e instalado.');
            return target;
        });
    };
    document.addEventListener('click',e=>{
        if (!e.target.closest('.ia-open') || lab.open) return;
        if (ResearchMode.isActive()) return UI.showToast('Lectura con IA desactivada en modo investigación.','warning');
        SeriesPanel.stopCine();
        ToolState.cancelInteraction();
        checkSeries();
        status('');
        el('Load').hidden=true;
        lab.showModal();
        lab.scrollTop=0;
        refresh().catch(()=>status('No se pudo abrir el almacenamiento local.'));
    });
    el('Close').onclick=()=>lab.close();
    el('Cancel').onclick=()=>task?.abort();
    el('Confirm').onchange=controls;
    document.getElementById('iaExamples').onclick=()=>lab.close();
    lab.onclose=()=>{task?.abort();opening?.abort();opening=null;};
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
                if (m.masks || m.maps) return finish(null,m);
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
        if(series!==checkedSeries || !valid || ResearchMode.isActive()) throw Error('Revisa la serie activa.');
        const geo=IACore.verified(series,el('Confirm').checked), jobs=selected(), count=series.length;
        const layers={};
        if(!jobs.length || jobs.filter(n=>n!=='anatomia').length>1)
            throw Error('Selecciona un solo modelo de infarto.');
        for (const [i,name] of jobs.entries()) {
            const spec=IAModels[name], stroke=name!=='anatomia', side=spec.side||192;
            status(titles[name]+' · Verificando archivos y preparando cortes…');
            progress(i*count,count*jobs.length);
            const volume=await IACore.forSide(side).prepare(series,geo,stroke,signal);
            const wasm=await IAWebStore.load(IARuntime,signal);
            const model=await IAWebStore.load(spec,signal);
            const {masks:m,extra}=await runWorker({volume,wasm,model,stroke,side,thresholds:spec.thresholds,origins:geo.origins},signal,n=>{
                progress(i*count+n,count*jobs.length);
                status(titles[name]+' · Corte '+n+' de '+count);
            });
            if (m.length!==count*side*side) throw Error('Dimensiones de salida incorrectas.');
            // Cada red conserva su cuadrícula nativa hasta volver al píxel DICOM.
            layers[stroke?'infarto':'anatomia']={
                data:m,side,extra,axis:Uint16Array.from({length:512},(_,i)=>Math.round(i*(side-1)/511))
            };
        }
        signal.throwIfAborted();
        if (series!==SeriesPanel.getSeries() || ResearchMode.isActive() || !lab.open) return;
        const seconds=((performance.now()-start)/1000).toFixed(1);
        show({series,geo,layers,seconds});
        lab.close();
    });
    function show(r) {
        result=r;
        const {anatomia,infarto}=r.layers;
        r.bits=(anatomia?4:0)|(infarto?8:0);
        r.visible=true;
        r.present=r.geo.order.map((_,z)=>{
            let bits=0;
            for(const layer of Object.values(r.layers)) {
                const area=layer.side**2;
                for(let j=z*area;j<(z+1)*area;j++) bits|=layer.data[j];
            }
            return bits;
        });
        el('Time').textContent=r.series.length+' cortes · '+r.seconds+' s'+
            (infarto?' · Infarto '+infarto.side+' × '+infarto.side:'')+
            (r.geo.tilted?' · Vecinos alineados':'')+(r.geo.uncertain?' · Sin contraste según lector':'');
        el('Hide').textContent='Ocultar capas';
        el('Layers').replaceChildren();
        const extra=(anatomia?.extra||0)|(infarto?.extra||0);
        const boxes=[];
        const alternatives={2:6,6:2,4:7,7:4};
        labels.forEach((label,i)=>{
            if (i<6 ? (i<3?!anatomia:!infarto) : !(extra&(1<<i))) return;
            const row=document.createElement('label'), check=document.createElement('input');
            check.type='checkbox';
            boxes[i]=check;
            check.checked=!!(r.bits&(1<<i));
            row.style.color=check.style.accentColor=colors[i];
            row.append(check,label);
            el('Layers').append(row);
            check.onchange=()=>{
                if (check.checked) {
                    const other=alternatives[i];
                    if(boxes[other]) {
                        boxes[other].checked=false;
                        r.bits&=~(1<<other);
                    }
                    r.bits|=1<<i;
                }
                else r.bits&=~(1<<i);
                update();
            };
        });
        el('Shift').textContent='';
        if (anatomia && !r.geo.tilted) {
            const shift=IACore.shift(anatomia.data,IAModels.anatomia.shift);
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
    function paint(r,z) {
        if (r.cache?.z===z && r.cache.bits===r.bits) return r.cache.canvas;
        const canvas=document.createElement('canvas');
        canvas.width=canvas.height=512;
        const ctx=canvas.getContext('2d'), img=ctx.createImageData(512,512);
        const a=r.layers.anatomia, b=r.layers.infarto;
        const row=(layer,y)=>layer.side*(z*layer.side+layer.axis[y]);
        for(let y=0;y<512;y++) {
            const iy=r.geo.flipY?511-y:y;
            const ar=a?row(a,iy):0, br=b?row(b,iy):0;
            for(let x=0;x<512;x++) {
                const ix=r.geo.flipX?511-x:x;
                const code=((a?a.data[ar+a.axis[ix]]:0)|(b?b.data[br+b.axis[ix]]:0))&r.bits;
                if (!code) continue;
                const p=(y*512+x)*4;
                let count=0,red=0,green=0,blue=0;
                for(let i=0;i<labels.length;i++) if (code&(1<<i)) {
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
    async function regional(volume,planes,signal,tick,origins=null) {
        const spec=IAModels.infarto320;
        if(await IAWebStore.state('infarto320')!=='ready')
            throw Error('Instala Infarto · Alta resolución en IA. Puedes seguir la revisión manual.');
        const wasm=await IAWebStore.load(IARuntime,signal);
        const model=await IAWebStore.load(spec,signal);
        const {maps}=await runWorker({volume:volume.slice(),planes,origins,wasm,model,side:320,
            stroke:true,thresholds:spec.thresholds},signal,tick);
        if(maps?.length!==2 || maps.some(a=>a.length!==3*320*320)) throw Error('Salida de IA incompleta.');
        return maps;
    }
    return {clear,draw,regional};
})();
