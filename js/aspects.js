'use strict';
globalThis.AspectsReview=(()=>{
    const $=id=>document.getElementById('asp'+id);
    const dialog=$(''), core=AspectsCore, canvas=$('Canvas'), ctx=canvas.getContext('2d');
    const ids=Detector.ASPECTS_REGIONS.map(r=>r.id);
    const guides=[
        ['Núcleo caudado','Localiza la cabeza del caudado junto al asta frontal. Compara su densidad y definición con las del lado opuesto.'],
        ['Núcleo lenticular','Compara el contorno del putamen y el globo pálido con el contralateral. Busca pérdida de diferenciación.'],
        ['Cápsula interna','Sigue el trayecto entre el lenticular y el caudado o tálamo. Comprueba si hay cambios focales de atenuación.'],
        ['Ínsula','Revisa la cinta insular junto a la cisura de Silvio. Busca pérdida de la separación entre sustancia gris y blanca.'],
        ['M1 · Corteza anterior','Revisa el territorio frontal anterior de la cerebral media, por delante de la ínsula.'],
        ['M2 · Corteza lateral','Examina la corteza lateral a la ínsula y compara ambos opérculos.'],
        ['M3 · Corteza posterior','Compara el territorio posterior a la ínsula. Distingue los límites con el territorio de la cerebral posterior.'],
        ['M4 · Corteza anterior superior','Por encima de los núcleos de la base, compara la región frontal correspondiente a M1.'],
        ['M5 · Corteza lateral superior','Revisa la convexidad lateral por encima de M2. Compara la diferenciación cortical y los surcos.'],
        ['M6 · Corteza posterior superior','Examina la región parietal posterior por encima de M3 y compárala con la opuesta.']
    ];
    const names={'0':'Conservada','1':'Afectada','?':'Dudosa','x':'No evaluable'};
    const changes=['X','Y','Angle','Scale'];
    const message=text=>$('Message').textContent=text;
    const sideName=s=>s==='L'?'Izquierdo':'Derecho';
    const level=i=>i<7?0:1;
    const newSide=()=>({votes:Array(10).fill(null),probes:[],first:[],seen:[],step:0,revealed:false});
    let session=null, controller=null;
    const active=()=>session[session.side];
    const index=i=>i+(session.side==='L'?10:0);
    const slot=()=>session.levels[level(active().step)];
    const target=()=>slot().t.z===session.z;
    function stop() {controller?.abort();controller=null;}
    function clear() {
        stop();
        session=null;
        dialog.close();
        ctx.clearRect(0,0,512,512);
        $('Rows').replaceChildren();
        $('Overlay').checked=true;
        $('Consent').checked=false;
        $('Workspace').hidden=true;
        $('Intro').hidden=false;
        $('IntroMsg').textContent='';
    }
    function entry(t,k) {
        return {base:t,t,sets:core.regions(t,k),confirmed:false,offset:[0,0,0,0]};
    }
    function selectSide(side) {
        session.side=side;
        $('Right').classList.toggle('alert',side==='R');
        $('Left').classList.toggle('alert',side==='L');
        $('Intro').hidden=true;
        $('Workspace').hidden=false;
        $('Report').hidden=true;
        step(active().step);
    }
    async function start(side) {
        if(!$('Consent').checked) {
            $('IntroMsg').textContent='Confirma las condiciones de la serie antes de empezar.';
            return;
        }
        if(controller) return;
        const series=SeriesPanel.getSeries();
        if(session?.series===series) return selectSide(side);
        const task=controller=new AbortController();
        try {
            $('IntroMsg').textContent='Buscando los dos niveles anatómicos…';
            const geo=IACore.inspectManual(series);
            const volume=await IACore.forSide(320).prepare(series,geo,true,task.signal);
            task.signal.throwIfAborted();
            if(!dialog.open || series!==SeriesPanel.getSeries()||ResearchMode.isActive()) return;
            const spacing=geo.spacing;
            const proposed=core.suggest(volume,spacing);
            if(!proposed) throw Error('No se encontraron dos niveles compatibles para el atlas. Revisa la serie.');
            session={series,geo,volume,spacing,levels:proposed.map(entry),R:newSide(),L:newSide(),maps:null};
            $('Range').max=series.length-1;
            controller=null;
            selectSide(side);
        } catch(e) {
            if(!task.signal.aborted) $('IntroMsg').textContent=e.message;
        } finally {if(controller===task) controller=null;}
    }
    function step(i) {
        active().step=i;
        session.z=slot().t.z;
        if($('Report').hidden===false) $('Report').hidden=true;
        changes.forEach((key,j)=>$(key).value=slot().offset[j]);
        $('Adjust').open=false;
        message('');
        render();
    }
    function move(z) {
        session.z=Math.max(0,Math.min(session.series.length-1,z));
        message('');
        render();
    }
    function invalidate(k) {
        stop();
        for(const s of [session.L,session.R]) {
            ids.forEach((_,i)=>{
                if(level(i)!==k) return;
                s.votes[i]=null;
                s.probes[i]=null;
                s.first[i]=null;
            });
        }
        slot().confirmed=false;
        slot().ai=null;
        session.L.revealed=session.R.revealed=false;
        message('Revisa de nuevo el nivel. Se borraron sus valoraciones y sondas de ambos lados.');
    }
    function useSlice() {
        const k=level(active().step),z=session.z;
        if(k?z<=session.levels[0].t.z:z>=session.levels[1].t.z)
            return message('El corte supraganglionar debe estar por encima del ganglionar.');
        const t=core.locate(session.volume,z,k);
        if(!t) return message('No se pudo ajustar el atlas a este corte.');
        if(slot().confirmed && !confirm('Cambiar el corte borra la revisión de este nivel en ambos lados. ¿Continuar?')) return;
        invalidate(k);
        session.levels[k]=entry(t,k);
        session.maps=null;
        step(active().step);
    }
    function adjust() {
        const k=level(active().step),s=slot();
        if(s.confirmed && !confirm('El ajuste borra las valoraciones de este nivel en ambos lados. ¿Continuar?')) {
            changes.forEach((key,j)=>$(key).value=s.offset[j]);
            return;
        }
        invalidate(k);
        s.offset=changes.map(key=>+$(key).value);
        const [x,y,angle,scale]=s.offset,b=s.base;
        s.t={...b,x:b.x+x,y:b.y+y,angle:b.angle+angle*Math.PI/180,sx:b.sx*(1+scale/100),sy:b.sy*(1+scale/100)};
        s.sets=core.regions(s.t,k);
        session.z=b.z;
        render();
    }
    function signal(i) {
        const k=level(i),s=session.levels[k];
        if(!active().revealed || !session.maps || !s.confirmed) return '—';
        const idx=index(i);
        if(!s.ai) s.ai={};
        if(!(idx in s.ai)) s.ai[idx]=core.predict(core.plane(session.volume,s.t.z),session.maps[k],s.sets,idx);
        const result=s.ai[idx];
        return result===null?'Sin evaluar':result?'Señal':'Sin señal';
    }
    async function reveal() {
        if(!session || session.geo.manualOnly) return;
        IACore.verified(session.series,$('Consent').checked);
        if(controller) {stop();render();message('Análisis cancelado.');return;}
        if(!session.levels.every(l=>l.confirmed)) return message('Confirma los niveles ganglionar y supraganglionar antes de revelar la IA.');
        const task=controller=new AbortController(),current=session,side=active();
        try {
            render();
            message('Comprobando el modelo de alta resolución…');
            const maps=session.maps||await IAWeb.regional(session.volume,session.levels.map(l=>l.t.z),task.signal,
                n=>message('IA local · Nivel '+n+' de 2'),session.geo.origins);
            if(task.signal.aborted||session!==current||current.series!==SeriesPanel.getSeries()) return;
            session.maps=maps;
            side.revealed=true;
            message('Señal sobre el atlas, sin validación clínica. Sin señal no descarta lesión.');
        } catch(e) {if(!task.signal.aborted) message(e.message);}
        finally {
            if(controller===task) {controller=null;render();}
        }
    }
    function draw() {
        const {geo,series,z}=session,f=series[geo.order[z]];
        const width=+$('Window').value,center=width===80?40:width===40?35:50;
        const image=ctx.createImageData(512,512),d=image.data;
        for(let y=0,j=0;y<512;y++) {
            const offset=(geo.flipY?511-y:y)*512;
            for(let x=0;x<512;x++) {
                const raw=f.pixelData[offset+(geo.flipX?511-x:x)];
                const v=raw*f.rescaleSlope+f.rescaleIntercept;
                const gray=ResearchCore.isPadding(raw,f.pixelPaddingValue,f.pixelPaddingRangeLimit)?0:
                    (v-center+width/2)*255/width;
                d[j++]=gray;d[j++]=gray;d[j++]=gray;d[j++]=255;
            }
        }
        ctx.putImageData(image,0,0);
        if(!target() || !$('Overlay').checked) return;
        const {t,sets}=slot(), idx=index(active().step);
        ctx.save();
        ctx.scale(512/320,512/320);
        for(const [i,color] of [[idx,'#3af1be60'],[(idx+10)%20,'#6eb6ff40']]) {
            ctx.fillStyle=color;
            for(const p of sets[i]) ctx.fillRect(p%320,Math.floor(p/320),1,1);
        }
        ctx.translate(t.x+.5,t.y+.5);ctx.rotate(t.angle);
        ctx.strokeStyle='#fff9';ctx.lineWidth=.8;ctx.setLineDash([4,4]);
        ctx.beginPath();ctx.moveTo(0,-144);ctx.lineTo(0,144);ctx.stroke();ctx.restore();
        const p=active().probes[active().step];
        if(p) for(const [poly,color] of [[p.probe,'#7affcf'],[p.mirror,'#9ed4ff']]) {
            ctx.beginPath();ctx.lineWidth=1.7;ctx.strokeStyle=color;
            for(const point of poly) ctx.lineTo(point.x,point.y);
            ctx.closePath();ctx.stroke();
        }
    }
    function probe(e) {
        if(!target()||!slot().confirmed||!$('Overlay').checked) return message('Vuelve al nivel confirmado y muestra el atlas para medir.');
        const r=canvas.getBoundingClientRect(),seed={x:(e.clientX-r.left)*512/r.width,y:(e.clientY-r.top)*512/r.height};
        const i=active().step, {t,sets}=slot();
        if(!sets[index(i)].includes(Math.floor(seed.y*320/512)*320+Math.floor(seed.x*320/512)))
            return message('Toca el interior de la región verde del hemisferio elegido.');
        const f=session.series[session.geo.order[session.z]];
        const point=s=>({x:(t.x+.5-s*Math.sin(t.angle))*512/320,y:(t.y+.5+s*Math.cos(t.angle))*512/320});
        const mid={anterior:point(-85),posterior:point(85)};
        try {
            // El lienzo es LPS. Reflejar también la lectura de píxeles si los ejes DICOM están invertidos.
            const {flipX,flipY}=session.geo;
            let frame=f;
            if(flipX||flipY) {
                const pixels=f.pixelData.slice();
                for(let j=0;j<pixels.length;j++) {
                    const x=j%512,y=j>>9;
                    pixels[j]=f.pixelData[(flipY?511-y:y)*512+(flipX?511-x:x)];
                }
                frame={...f,pixelData:pixels};
            }
            const result=DetectCore.aspectsProbe(frame,seed,mid,{huMin:0,huMax:60});
            if(!Number.isFinite(result.deltaHu) || [result.probeStats,result.mirrorStats].some(x=>x.count<x.pixelsInMask*.5))
                throw Error('Pocos píxeles comparables. Comprueba ambas sondas.');
            active().probes[i]=result;
            message('Comparación local de 0 a 60 UH. Comprueba que ambos círculos correspondan al mismo tejido.');
            render();
        } catch(error) { active().probes[i]=null;render();message(error.message); }
    }
    function report() {
        const rows=$('Rows');
        rows.replaceChildren();
        const s=active();
        const assessed=ids.map((_,i)=>signal(i)).filter(v=>v==='Señal'||v==='Sin señal');
        $('Concordance').textContent=s.revealed?
            'IA experimental · '+assessed.filter(v=>v==='Señal').length+' con señal de '+assessed.length+' regiones evaluables. Revisa las discrepancias en ámbar.':
            session.geo.manualOnly?'Lectura manual · IA no disponible.':'Lectura manual · IA sin revelar.';
        ids.forEach((code,i)=>{
            const tr=rows.insertRow(), ai=signal(i);
            const go=document.createElement('button');
            go.textContent=code;go.onclick=()=>step(i);
            tr.insertCell().append(go);
            tr.insertCell().textContent=names[s.votes[i]]||'Pendiente';
            tr.insertCell().textContent=ai;
            if((ai==='Señal'&&s.votes[i]==='0')||(ai==='Sin señal'&&s.votes[i]==='1')) tr.className='alert';
        });
    }
    function save() {
        const s=active(),score=core.score(s.votes);
        const rows=[['version','uso','lado','region','corte_visor','primera_lectura','IA_visible_al_valorar','lectura_actual','senal_IA','UH_sonda','UH_espejo','delta_UH','ASPECTS_manual']];
        ids.forEach((code,i)=>{
            const p=s.probes[i];
            rows.push([APP_VERSION,session.geo.manualOnly?'experimental manual sin IA':'experimental',sideName(session.side),code,session.geo.order[session.levels[level(i)].t.z]+1,
                names[s.first[i]]||'',s.first[i]?(s.seen[i]?'si':'no'):'',names[s.votes[i]]||'Pendiente',signal(i),
                p?.probeStats.mean.toFixed(2),p?.mirrorStats.mean.toFixed(2),p?.deltaHu.toFixed(2),score.value??'Pendiente']);
        });
        const a=document.createElement('a');
        a.download='TACV-ASPECTS-'+session.side+'.csv';
        a.href=URL.createObjectURL(new Blob(['\uFEFF'+rows.map(row=>row.join(';')).join('\r\n')],{type:'text/csv;charset=utf-8'}));
        a.click();setTimeout(()=>URL.revokeObjectURL(a.href),15000);
    }
    function render() {
        if(!session) return;
        const s=active(),i=s.step,k=level(i),t=slot(),summary=core.score(s.votes);
        const label=k?'Supraganglionar':'Ganglionar';
        $('Side').textContent='Hemisferio '+sideName(session.side).toLowerCase();
        $('Slice').textContent='Corte '+(session.geo.order[session.z]+1)+' de '+session.series.length;
        $('Range').value=session.z;
        $('PrevSlice').disabled=session.z===0;
        $('NextSlice').disabled=session.z===session.series.length-1;
        $('Home').disabled=target();
        $('Use').disabled=target();
        $('Step').textContent='PASO '+(i+1)+' / 10 · '+label.toUpperCase();
        $('Name').textContent=ids[i]+' · '+guides[i][0];
        $('Hint').textContent=guides[i][1];
        $('Verify').textContent='He revisado el nivel '+label.toLowerCase()+', la línea media y el ajuste del atlas.';
        $('Confirm').checked=t.confirmed;
        $('Confirm').disabled=!target()||!$('Overlay').checked;
        const p=s.probes[i];
        $('Measure').textContent=!target()?'Explorando otros cortes. Vuelve al nivel para valorar o elige un nuevo corte.':
            p?'Sonda '+p.probeStats.mean.toFixed(1)+' · Espejo '+p.mirrorStats.mean.toFixed(1)+' · Δ '+p.deltaHu.toFixed(1)+' UH':
            'Toca la zona verde para comparar UH con su espejo azul.';
        [...$('Regions').children].forEach((button,j)=>{
            button.dataset.answer=s.votes[j]||'';
            button.textContent=ids[j]+({'0':' ✓','1':' −','?':' ?','x':' ×'}[s.votes[j]]||'');
            button.setAttribute('aria-current',i===j?'true':'false');
            button.setAttribute('aria-label',ids[j]+' · '+(names[s.votes[j]]||'Pendiente'));
        });
        for(const b of $('Votes').children) {
            b.disabled=!t.confirmed||!target();
            b.setAttribute('aria-pressed',s.votes[i]===b.dataset.v?'true':'false');
        }
        $('Back').disabled=i===0;
        $('Next').textContent=i===9?'Ver resumen':'Siguiente →';
        $('Count').textContent=summary.decided+'/10 resueltas';
        $('Score').textContent='ASPECTS manual · '+(summary.value===null?'Pendiente':summary.value+'/10');
        $('AI').textContent=controller?'Cancelar':s.revealed?'IA visible':'Revelar IA';
        $('Switch').disabled=!!controller;
        $('AI').disabled=session.geo.manualOnly || (s.revealed&&!controller);
        const missing=session.levels.findIndex(t=>!t.confirmed);
        $('Signal').textContent=session.geo.manualOnly?'IA no disponible para esta serie':s.revealed?(target()?'Región '+ids[i]+' · '+signal(i):'Fuera del nivel analizado'):
            missing<0?'Opcional · dos niveles confirmados':missing===0?'Falta confirmar el nivel ganglionar':'Confirma el nivel superior en M4';
        if(!$('Report').hidden) report();
        draw();
    }
    function summary() {
        $('Report').hidden=false;
        report();
        $('Report').scrollIntoView({block:'nearest'});
    }
    ids.forEach((code,i)=>{
        const b=document.createElement('button');
        b.textContent=code;b.onclick=()=>step(i);$('Regions').append(b);
    });
    document.getElementById('openAspects').onclick=()=>{
        if(ResearchMode.isActive()) return;
        const geo=IACore.inspectManual(SeriesPanel.getSeries());
        $('Consent').checked=false;
        $('VerifyText').textContent=geo.uncertain?
            'He verificado en el protocolo original que no se administró contraste. Confirmo que la TC craneal está anonimizada y bien orientada.':
            'Confirmo que es una TC craneal anonimizada, sin contraste y con orientación correcta.';
        $('Warning').hidden=!geo.uncertain&&!geo.tilted;
        $('Warning').textContent=(geo.manualOnly?'Solo revisión manual. ':'')+
            (geo.uncertain?'DICOM indica un agente con 0 ml. Comprueba en el protocolo original que no se administró contraste. Si hay duda, no continúes. ':'')+
            (geo.tilted?'Serie inclinada o desplazada. Revisa el atlas en cada nivel.':'');
        document.getElementById('brainLab').close();
        $('Workspace').hidden=true;
        $('Intro').hidden=false;
        $('IntroMsg').textContent=session?'Lectura en memoria. Selecciona el lado para continuar.':'';
        dialog.showModal();
    };
    dialog.onkeydown=e=>e.stopPropagation();
    dialog.onclose=stop;
    dialog.ondrop=dialog.ondragover=e=>{e.preventDefault();e.stopPropagation();};
    $('Exit').onclick=()=>dialog.close();
    $('Switch').onclick=()=>{stop();selectSide(session.side==='L'?'R':'L');};
    for(const b of dialog.querySelectorAll('[data-side]')) b.onclick=()=>start(b.dataset.side);
    $('Back').onclick=()=>step(active().step-1);
    $('Next').onclick=()=>active().step===9?summary():step(active().step+1);
    $('Home').onclick=()=>move(slot().t.z);
    $('PrevSlice').onclick=()=>move(session.z-1);
    $('NextSlice').onclick=()=>move(session.z+1);
    $('Range').oninput=e=>move(+e.target.value);
    $('Use').onclick=useSlice;
    $('Window').onchange=draw;
    $('Overlay').onchange=render;
    $('Confirm').onchange=e=>{
        if(!e.target.checked) {
            if(!confirm('Se borrarán las valoraciones y sondas de este nivel en ambos lados. ¿Continuar?')) {
                e.target.checked=true;
                return;
            }
            invalidate(level(active().step));
        }
        else {slot().confirmed=true;message('');}
        render();
    };
    changes.forEach(key=>$(key).onchange=adjust);
    $('Reset').onclick=()=>{changes.forEach(k=>$(k).value=0);adjust();};
    for(const b of $('Votes').children) b.onclick=()=>{
        const s=active(),i=s.step;
        if(!slot().confirmed||!target()) return;
        if(s.first[i]==null) {s.first[i]=b.dataset.v;s.seen[i]=s.revealed;}
        s.votes[i]=b.dataset.v;
        render();
    };
    canvas.onclick=probe;
    $('AI').onclick=reveal;
    $('Summary').onclick=summary;
    $('Save').onclick=save;
    Storage.on('researchModeChanged',({active})=>{if(active) clear();});
    Storage.on('seriesChanged',clear);
    return {clear};
})();
