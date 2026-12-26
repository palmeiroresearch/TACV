'use strict';
// Esta base contiene solo el motor y pesos conocidos. Nunca guarda entradas ni predicciones.
const IAWebStore=(()=>{
    let connection;
    async function transaction(read,key,write) {
        const db=await (connection??=new Promise((resolve,reject)=>{
            const req=indexedDB.open('tacv-ia-web',1);
            req.onupgradeneeded=()=>req.result.createObjectStore('parts');
            req.onsuccess=()=>resolve(req.result);
            req.onerror=()=>reject(req.error);
        }));
        return new Promise((resolve,reject)=>{
            const tx=db.transaction('parts',read?'readonly':'readwrite');
            const store=tx.objectStore('parts');
            const req=read?store.get(key):write(store);
            tx.oncomplete=()=>resolve(req?.result);
            tx.onabort=()=>reject(tx.error);
        });
    }
    const get=key=>transaction(true,key);
    const write=fn=>transaction(false,null,fn);
    const count=s=>Math.ceil(s.size/s.part);
    const key=(s,i)=>s.sha+':'+i;
    function erase(store,s) {
        store.delete(s.sha);
        for(let i=0;i<count(s);i++) store.delete(key(s,i));
    }
    async function verify(bytes,s) {
        const hash=await crypto.subtle.digest('SHA-256',bytes);
        const hex=Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('');
        if (bytes.byteLength!==s.size || hex!==s.sha) throw Error('Archivo incompleto o alterado. Verifica la versión y vuelve a intentarlo.');
    }
    async function download(name,signal,progress) {
        const specs=[IARuntime,IAModels[name]];
        const total=specs[0].size+specs[1].size;
        let done=0;
        for(const s of specs) {
            if (await get(s.sha)) { done+=s.size; progress(done,total); continue; }
            for(let i=0;i<count(s);i++) {
                signal.throwIfAborted();
                const size=Math.min(s.part,s.size-i*s.part);
                if (!(await get(key(s,i)))) {
                    const res=await fetch('./models/web/'+s.base+'.'+i+'.part',
                        {signal,cache:'no-store',redirect:'error',credentials:'omit',referrerPolicy:'no-referrer'});
                    if (!res.ok) throw Error('Descarga interrumpida. Pulsa Reanudar.');
                    const reader=res.body.getReader();
                    const part=new Uint8Array(size);
                    let offset=0;
                    while (true) {
                        const chunk=await reader.read();
                        if(chunk.done) break;
                        if(offset+chunk.value.length>size) { await reader.cancel(); throw Error('Tamaño incorrecto.'); }
                        part.set(chunk.value,offset);
                        offset+=chunk.value.length;
                        progress(done+offset,total);
                    }
                    if(offset!==size) throw Error('Descarga incompleta. Inténtalo de nuevo.');
                    signal.throwIfAborted();
                    await write(store=>store.put(part.buffer,key(s,i)));
                }
                done+=size;
                progress(done,total);
            }
            await load(s,signal);
            signal.throwIfAborted();
            await write(store=>store.put(true,s.sha));
        }
    }
    async function load(s,signal) {
        const data=new Uint8Array(s.size);
        for(let i=0;i<count(s);i++) {
            signal.throwIfAborted();
            const part=await get(key(s,i));
            if(part) data.set(new Uint8Array(part),i*s.part);
        }
        try { await verify(data,s); }
        catch(e) { await write(store=>erase(store,s)); throw e; }
        return data.buffer;
    }
    async function install(name,file,signal,progress) {
        const model=IAModels[name];
        const portable=file.size===model.size+IARuntime.size;
        if (!portable && file.size!==model.size) throw Error('Tamaño de paquete incorrecto.');
        if (!portable && !(await get(IARuntime.sha)))
            throw Error('Para la primera instalación importa el paquete .tacvweb con motor incluido.');
        const specs=portable?[IARuntime,model]:[model];
        let offset=0;
        const parts=[];
        for (const s of specs) {
            const bytes=await file.slice(offset,offset+s.size).arrayBuffer();
            await verify(bytes,s);
            for(let i=0;i<count(s);i++) parts.push([bytes.slice(i*s.part,(i+1)*s.part),key(s,i)]);
            offset+=s.size;
            progress(offset,file.size);
            signal.throwIfAborted();
        }
        await write(store=>{
            for (const [data,id] of parts) store.put(data,id);
            for (const s of specs) store.put(true,s.sha);
        });
    }
    async function state(name) {
        const s=IAModels[name];
        if (await get(s.sha) && await get(IARuntime.sha)) return 'ready';
        return await get(key(s,0))?'partial':'empty';
    }
    async function remove(name) {
        const rest=Object.keys(IAModels).filter(n=>n!==name);
        const keep=(await Promise.all(rest.map(n=>get(key(IAModels[n],0))))).some(Boolean);
        await write(store=>{
            erase(store,IAModels[name]);
            if (!keep) erase(store,IARuntime);
        });
    }
    return {state,remove,download,install,load};
})();
