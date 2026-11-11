'use strict';
/* ============================================================
   Cliente CDP a mano.

   Hablar el protocolo de depuracion de Chrome son cien lineas de
   WebSocket; una libreria de automatizacion son doscientos
   megabytes y un navegador propio que habria que mantener al dia.
   Esto se queda.

   Lo usa `tests/navegador.cjs`, que es la unica forma de probar el
   codigo que toca el DOM sin anyadir dependencias.
   ============================================================ */
const net = require('node:net');
const crypto = require('node:crypto');

function ws(url) {
    return new Promise((resolve, reject) => {
        const u = new URL(url);
        const clave = crypto.randomBytes(16).toString('base64');
        const sock = net.connect(Number(u.port), u.hostname, () => {
            sock.write('GET ' + u.pathname + u.search + ' HTTP/1.1\r\nHost: ' + u.host + '\r\n' +
                'Upgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ' + clave + '\r\n' +
                'Sec-WebSocket-Version: 13\r\n\r\n');
        });
        let buf = Buffer.alloc(0), abierto = false;
        const oyentes = [];
        sock.on('error', reject);
        sock.on('data', (c) => {
            buf = Buffer.concat([buf, c]);
            if (!abierto) {
                const i = buf.indexOf('\r\n\r\n');
                if (i < 0) return;
                if (!/101/.test(buf.slice(0, i).toString())) return reject(new Error('sin upgrade'));
                buf = buf.slice(i + 4); abierto = true; resolve(api);
            }
            for (;;) {
                if (buf.length < 2) return;
                const fin = buf[0] & 0x80, op = buf[0] & 0x0f;
                let len = buf[1] & 0x7f, off = 2;
                if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; }
                else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); off = 10; }
                if (buf.length < off + len) return;
                const carga = buf.slice(off, off + len); buf = buf.slice(off + len);
                if (op === 1 && fin) { const t = carga.toString('utf8'); oyentes.forEach(f => f(t)); }
            }
        });
        function mandar(texto) {
            const d = Buffer.from(texto, 'utf8'), mask = crypto.randomBytes(4);
            let cab;
            if (d.length < 126) cab = Buffer.from([0x81, 0x80 | d.length]);
            else if (d.length < 65536) { cab = Buffer.alloc(4); cab[0] = 0x81; cab[1] = 0xfe; cab.writeUInt16BE(d.length, 2); }
            else { cab = Buffer.alloc(10); cab[0] = 0x81; cab[1] = 0xff; cab.writeBigUInt64BE(BigInt(d.length), 2); }
            const m = Buffer.alloc(d.length);
            for (let i = 0; i < d.length; i++) m[i] = d[i] ^ mask[i % 4];
            sock.write(Buffer.concat([cab, mask, m]));
        }
        let id = 0; const pend = new Map();
        const api = {
            errores: [],
            cerrar: () => sock.destroy(),
            enviar(metodo, params = {}) {
                const n = ++id;
                mandar(JSON.stringify({ id: n, method: metodo, params }));
                return new Promise((res, rej) => {
                    pend.set(n, { res, rej });
                    setTimeout(() => { if (pend.has(n)) { pend.delete(n); rej(new Error('timeout ' + metodo)); } }, 60000);
                });
            },
            async ev(expr) {
                const res = await api.enviar('Runtime.evaluate',
                    { expression: expr, returnByValue: true, awaitPromise: true });
                if (res.exceptionDetails) {
                    throw new Error(res.exceptionDetails.exception?.description || 'error');
                }
                return res.result.value;
            },
        };
        oyentes.push((t) => {
            let m; try { m = JSON.parse(t); } catch { return; }
            if (m.id && pend.has(m.id)) {
                const { res, rej } = pend.get(m.id); pend.delete(m.id);
                m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result);
            } else if (m.method === 'Runtime.exceptionThrown') {
                api.errores.push(m.params.exceptionDetails.exception?.description
                    || m.params.exceptionDetails.text);
            } else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
                api.errores.push(m.params.args.map(a => a.value ?? a.description ?? '?').join(' '));
            }
        });
    });
}

module.exports = { ws };
