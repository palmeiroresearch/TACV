'use strict';

// El descriptor pertenece a la aplicación, nunca al archivo importado.
const IAStore = {
    name: 'ct-ich-02.tacvia',
    size: 4429755,
    digest: 'cb295d940eda2028f8fd4d6d58531e248b2cd031c3977b4be1881401651ce460',

    async read(file, signal, progress) {
        if (file && file.size !== this.size) throw Error('El tamaño del paquete no coincide. Elige la versión 02 completa.');
        const source = file || await fetch('./models/' + this.name, {
            signal, cache: 'no-store', credentials: 'omit', redirect: 'error'
        });
        if (!file && !source.ok) throw Error('No se pudo descargar el modelo. Reintenta o importa el archivo local.');
        const stream = file ? file.stream() : source.body;
        if (!stream) throw Error('El navegador no permite leer el paquete.');
        const reader = stream.getReader();
        const bytes = new Uint8Array(this.size);
        let pos = 0;
        const cancel = () => reader.cancel().catch(() => {});
        signal.addEventListener('abort', cancel, {once:true});
        try {
            while (!signal.aborted) {
                const {value,done} = await reader.read();
                if (done) break;
                if (pos + value.length > bytes.length) {
                    cancel();
                    throw Error('El paquete supera el tamaño esperado.');
                }
                bytes.set(value,pos);
                pos += value.length;
                progress(pos,bytes.length);
            }
        } finally {
            signal.removeEventListener('abort',cancel);
            reader.releaseLock();
        }
        if (signal.aborted) throw new DOMException('Cancelado','AbortError');
        if (pos !== bytes.length) throw Error('Archivo incompleto. Reintenta la descarga.');
        return bytes;
    },

    async verify(bytes) {
        if (!globalThis.crypto?.subtle) throw Error('Abre TACV por HTTPS para comprobar el modelo.');
        if (!(bytes instanceof Uint8Array) || bytes.length !== this.size)
            throw Error('Archivo incompatible. Selecciona el paquete .tacvia de la versión 02.');
        const digest = new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
        const hex = Array.from(digest,b=>b.toString(16).padStart(2,'0')).join('');
        if (hex !== this.digest) throw Error('La verificación falló. Archivo dañado o de otra versión.');
        // Solo se descomprimen paquetes de la versión exacta comprobada arriba.
        const raw = pako.inflate(bytes);
        const len = new DataView(raw.buffer,raw.byteOffset,4).getUint32(0,true);
        if (len !== 122113*4) throw Error('Pesos incompatibles.');
        const data = JSON.parse(new TextDecoder().decode(raw.subarray(4+len)));
        if (data.version !== 'ct-ich-02') throw Error('Versión incompatible.');
        return {...data,weights:raw.slice(4,4+len),bytes};
    },

    // Una transacción por operación. Leer y comprobar antes de reemplazar.
    transaction(action,value,signal) {
        return new Promise((resolve,reject)=>{
            const open = indexedDB.open('tacv-ia',1);
            open.onupgradeneeded = () => open.result.createObjectStore('pack');
            open.onerror = () => reject(open.error);
            open.onsuccess = () => {
                const db = open.result;
                if (signal?.aborted) {
                    db.close();
                    reject(new DOMException('Cancelado','AbortError'));
                    return;
                }
                try {
                    const tx = db.transaction('pack',action==='get'?'readonly':'readwrite');
                    const store = tx.objectStore('pack');
                    const abort = () => { try { tx.abort(); } catch {} };
                    signal?.addEventListener('abort',abort,{once:true});
                    const req = action==='put' ? store.put(value,this.name) : store[action](this.name);
                    tx.oncomplete = () => {
                        signal?.removeEventListener('abort',abort);
                        resolve(req.result);
                    };
                    tx.onabort = () => reject(tx.error || new DOMException('Cancelado','AbortError'));
                } catch (err) {
                    reject(err);
                } finally { db.close(); }
            };
        });
    }
};
