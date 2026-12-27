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
            const req=read?store[read](key):write(store);
            tx.oncomplete=()=>resolve(req?.result);
            tx.onabort=()=>reject(tx.error);
        });
    }
    const get=key=>transaction('get',key);
    const exists=key=>transaction('getKey',key);
    const write=fn=>transaction(false,null,fn);
    const count=s=>Math.ceil(s.size/s.part);
    const key=(s,i)=>s.sha+':'+i;
    function erase(store,s) {
        store.delete(s.sha);
        for(let i=0;i<count(s);i++) store.delete(key(s,i));
    }
    async function verify(bytes,s,i) {
        const size=Math.min(s.part,s.size-i*s.part);
        const expected=s.blocks?.[i] ?? (count(s)===1?s.sha:null);
        if (!bytes || bytes.byteLength!==size || !expected) return false;
        const hash=await crypto.subtle.digest('SHA-256',bytes);
        const hex=Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('');
        return hex===expected;
    }
    // Volver a comprobar cada bloque incluso si fue instalado en una versión anterior.
    // Si se daña uno, conservar el resto para que Reanudar pueda repararlo.
    async function checked(s,i) {
        const part=await get(key(s,i));
        if(await verify(part,s,i)) return part;
        await write(store=>{
            store.delete(key(s,i));
            store.delete(s.sha);
        });
        return null;
    }
    const wrongFile=()=>Error('Archivo incompleto o alterado. Comprueba la versión del paquete.');
    async function download(name,signal,progress) {
        const specs=[IARuntime,IAModels[name]];
        const total=specs[0].size+specs[1].size;
        let done=0;
        for(const s of specs) {
            for(let i=0;i<count(s);i++) {
                signal.throwIfAborted();
                const size=Math.min(s.part,s.size-i*s.part);
                if (!(await exists(key(s,i))) || !(await checked(s,i))) {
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
                    if (!await verify(part,s,i)) throw wrongFile();
                    signal.throwIfAborted();
                    await write(store=>store.put(part.buffer,key(s,i)));
                }
                done+=size;
                progress(done,total);
            }
            signal.throwIfAborted();
            await write(store=>store.put(true,s.sha));
        }
    }
    async function load(s,signal) {
        const data=new Uint8Array(s.size);
        for(let i=0;i<count(s);i++) {
            signal.throwIfAborted();
            const part=await checked(s,i);
            if(!part) throw Error('Falta un bloque o está dañado. Reanuda la descarga o importa el paquete.');
            data.set(new Uint8Array(part),i*s.part);
        }
        signal.throwIfAborted();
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
        // El fichero es inmutable. Validar todo antes de modificar IndexedDB.
        // Usar una segunda lectura acotada para no retener el paquete entero en RAM.
        for(const s of specs) {
            for(let i=0;i<count(s);i++) {
                signal.throwIfAborted();
                const end=Math.min(s.size,(i+1)*s.part);
                const part=await file.slice(offset+i*s.part,offset+end).arrayBuffer();
                if(!await verify(part,s,i)) throw wrongFile();
                progress(offset+end,file.size*2);
            }
            offset+=s.size;
        }
        offset=0;
        for(const s of specs) {
            for(let i=0;i<count(s);i++) {
                signal.throwIfAborted();
                const end=Math.min(s.size,(i+1)*s.part);
                const part=await file.slice(offset+i*s.part,offset+end).arrayBuffer();
                if(!await verify(part,s,i)) throw wrongFile();
                signal.throwIfAborted();
                await write(store=>store.put(part,key(s,i)));
                progress(file.size+offset+end,file.size*2);
            }
            await write(store=>store.put(true,s.sha));
            offset+=s.size;
        }
    }
    async function state(name) {
        const s=IAModels[name];
        if (await get(s.sha) && await get(IARuntime.sha)) return 'ready';
        for(let i=0;i<count(s);i++) if(await exists(key(s,i))) return 'partial';
        return 'empty';
    }
    async function remove(name) {
        const rest=Object.keys(IAModels).filter(n=>n!==name);
        const keep=(await Promise.all(rest.map(state))).some(v=>v!=='empty');
        await write(store=>{
            erase(store,IAModels[name]);
            if (!keep) erase(store,IARuntime);
        });
    }
    return {state,remove,download,install,load};
})();
