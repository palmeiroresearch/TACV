'use strict';
/* ============================================================
   Comprueba el SITIO DESPLEGADO, no el código local.

   `npm test` dice si el visor está bien. Esto dice si lo que hay
   publicado es ese visor y si llega entero. Son preguntas
   distintas, y la segunda falla de formas que no dan ningún
   error: una cabecera de caché mal puesta sirve la versión vieja
   durante horas, el despliegue sale verde y nadie se entera.

   La versión esperada se lee de `js/config.js`, así que esto
   también responde «¿está publicado lo que tengo delante?».

   Uso:
     npm run test:sitio                      el dominio de producción
     npm run test:sitio -- https://x.pages.dev   una URL concreta

   Perfil desechable y se mata por PID: el Edge del usuario no se
   toca ni se cierra.
   ============================================================ */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { ws } = require('./helpers/cdp.cjs');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const RAIZ = path.join(__dirname, '..');
const SITIO = (process.argv[2] || 'https://tacv.palmeiromed.com/').replace(/\/?$/, '/');
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

/** La versión que debería estar publicada: la de este árbol. */
const VERSION = (() => {
    const m = /APP_VERSION\s*=\s*'([^']+)'/.exec(
        fs.readFileSync(path.join(RAIZ, 'js/config.js'), 'utf8'));
    if (!m) throw new Error('no se encontró APP_VERSION en js/config.js');
    return m[1];
})();

/* Las rutas que NO pueden cachearse en el borde: ninguna lleva hash en
   el nombre, así que una versión nueva reutiliza su misma URL. Es lo
   mismo que comprueba `scripts/publicar.js` sobre el archivo
   `_headers`; aquí se comprueba sobre la respuesta de verdad, que es
   donde se vería un panel mal configurado. */
const SIN_CACHE = ['sw.js', 'index.html', '', 'js/app.js', 'css/main.css'];

(async () => {
    const r = [];
    const cumple = (nombre, ok, real) => r.push({ ok: !!ok, nombre, real });

    console.log('');
    console.log('  ' + SITIO + '  (se espera la versión ' + VERSION + ')');
    console.log('');

    /* ── Las cabeceras, antes de abrir un navegador ─────────── */
    for (const ruta of SIN_CACHE) {
        /* Se reintenta: en una conexión con pérdidas un `fetch` suelto que
           falla no es evidencia de nada sobre el sitio. Lo que se quiere
           comprobar es la CABECERA, no la suerte que tuvo la petición.
           Si fallan los tres intentos, entonces sí hay algo que mirar. */
        let cc = null, codigo = 0, fallo = null;
        for (let i = 0; i < 3; i++) {
            try {
                const res = await fetch(SITIO + ruta, { redirect: 'follow' });
                codigo = res.status;
                cc = (res.headers.get('cache-control') || '').toLowerCase();
                fallo = null;
                break;
            } catch (e) {
                fallo = e.message;
                await esperar(1500);
            }
        }
        if (fallo) { cumple('responde /' + ruta, false, fallo); continue; }
        const revalida = cc.includes('max-age=0') || cc.includes('no-cache')
                      || cc.includes('no-store');
        cumple('/' + ruta + ' se revalida en el borde',
            codigo === 200 && revalida, { codigo, cc });
    }

    /* ── Y lo que solo se ve con un navegador de verdad ─────── */
    const perfil = fs.mkdtempSync(path.join(os.tmpdir(), 'tacv-sitio-'));
    const dp = 9500 + Math.floor(Math.random() * 80);
    const hijo = spawn(EDGE, ['--headless=new', '--remote-debugging-port=' + dp,
        '--user-data-dir=' + perfil, '--no-first-run', '--no-default-browser-check',
        '--window-size=1400,900', 'about:blank'], { stdio: 'ignore' });

    let cli = null, codigo = 1;
    try {
        for (let i = 0; i < 80; i++) {
            try { await (await fetch('http://127.0.0.1:' + dp + '/json/version')).json(); break; }
            catch { await esperar(250); }
        }
        const lista = await (await fetch('http://127.0.0.1:' + dp + '/json/list')).json();
        cli = await ws(lista.find((t) => t.type === 'page').webSocketDebuggerUrl);
        await cli.enviar('Runtime.enable');
        await cli.enviar('Page.enable');
        await cli.enviar('Network.enable');

        /* Se espera a una CONDICIÓN, no a un reloj: con una espera fija
           esto fallaba unas veces y pasaba otras sobre el mismo sitio,
           según lo cargada que estuviera la red. Una prueba así no dice
           nada de lo que se quería comprobar, y enseña a desconfiar de
           sus propios fallos. */
        const listo = async (etiqueta) => {
            for (let i = 0; i < 60; i++) {
                const ok = await cli.ev('String(typeof APP_VERSION !== "undefined"'
                    + ' && !!document.getElementById("appShell"))');
                if (ok === 'true') return true;
                await esperar(500);
            }
            console.log('  (' + etiqueta + ': no acabó de cargar en 30 s)');
            return false;
        };

        await cli.enviar('Page.navigate', { url: SITIO });
        await listo('primera carga');

        /* El service worker se registra al FINAL de app.js, y la instalación
           precachea decenas de archivos: en una conexión lenta eso tarda.

           Esto esperaba 2,5 segundos fijos, y daba «no se registra» mientras
           las comprobaciones de más abajo —que necesitan un worker vivo— sí
           pasaban. El mismo error que ya se había corregido una capa más
           arriba: esperar por reloj en vez de por condición. */
        const swListo = async () => {
            for (let i = 0; i < 60; i++) {
                const ok = await cli.ev(
                    '(async () => String(!!(await navigator.serviceWorker.getRegistration())'
                    + ' && !!(await navigator.serviceWorker.ready).active))()');
                if (ok === 'true') return true;
                await esperar(500);
            }
            return false;
        };
        await swListo();

        const vivo = JSON.parse(await cli.ev(`JSON.stringify({
            version: typeof APP_VERSION !== 'undefined' ? APP_VERSION : null,
            botones: document.querySelectorAll('.toolbar-section button').length,
            armazon: !!document.getElementById('appShell'),
        })`) || '{}');
        cumple('el visor arranca', vivo.armazon === true && vivo.botones > 20, vivo);
        cumple('lo publicado es esta versión', vivo.version === VERSION, vivo.version);

        const sw = JSON.parse(await cli.ev(`(async () => {
            const reg = await navigator.serviceWorker.getRegistration();
            if (!reg) return JSON.stringify({ registrado: false });
            await navigator.serviceWorker.ready;
            const activo = navigator.serviceWorker.controller || reg.active;
            const version = await new Promise((res) => {
                const ch = new MessageChannel();
                ch.port1.onmessage = (e) => res(e.data);
                setTimeout(() => res(null), 4000);
                activo.postMessage({ type: 'GET_VERSION' }, [ch.port2]);
            });
            return JSON.stringify({ registrado: true, version, caches: await caches.keys() });
        })()`) || '{}');
        cumple('el service worker se registra', sw.registrado === true, sw);
        cumple('y es el de esta versión', sw.version?.version === 'v' + VERSION, sw.version);
        cumple('su caché lleva el nombre de la versión',
            (sw.caches || []).includes('tac-viewer-v' + VERSION), sw.caches);

        /* La congelación del modo investigación, contra el worker que
           está sirviendo de verdad. Es lo que garantiza que el código no
           cambie a mitad de una sesión de medición, y la marca se guarda
           en la caché —no en una variable— porque el navegador para y
           reinicia el worker cuando quiere. */
        const marca = async (tipo) => JSON.parse(await cli.ev(`(async () => {
            const reg = await navigator.serviceWorker.ready;
            const sw = navigator.serviceWorker.controller || reg.active;
            sw.postMessage({ type: '${tipo}' });
            await new Promise(r => setTimeout(r, 900));
            return JSON.stringify(await new Promise((res) => {
                const ch = new MessageChannel();
                ch.port1.onmessage = (e) => res(e.data);
                setTimeout(() => res(null), 4000);
                sw.postMessage({ type: 'GET_VERSION' }, [ch.port2]);
            }));
        })()`) || '{}');
        cumple('el modo investigación congela las actualizaciones',
            (await marca('RESEARCH_FREEZE')).frozen === true);
        cumple('y al salir se descongela',
            (await marca('RESEARCH_UNFREEZE')).frozen === false);

        /* Sin red. No que la caché exista: que el visor ABRA con el
           origen inalcanzable, que es la mitad de la razón de ser de una
           PWA en un hospital. */
        await cli.enviar('Network.emulateNetworkConditions', {
            offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0,
        });
        cli.errores.length = 0;
        await cli.enviar('Page.reload', { ignoreCache: false });
        await listo('recarga sin red');

        const sinRed = JSON.parse(await cli.ev(`JSON.stringify({
            armazon: !!document.getElementById('appShell'),
            botones: document.querySelectorAll('.toolbar-section button').length,
            version: typeof APP_VERSION !== 'undefined' ? APP_VERSION : null,
        })`) || '{}');
        cumple('SIN RED el visor sigue abriendo',
            sinRed.armazon === true && sinRed.botones > 20 && sinRed.version === VERSION,
            sinRed);

        /* Y por `/index.html`, que es donde arrancan las instalaciones
           antiguas (`start_url` era `./index.html`) y que Cloudflare
           redirige a `/`. Navegar solo a `/` fue lo que dejó pasar el fallo
           de Safari: «Response served by service worker has redirections». */
        await cli.enviar('Page.navigate', { url: SITIO + 'index.html' });
        await listo('/index.html sin red');
        const porIndex = JSON.parse(await cli.ev(`JSON.stringify({
            url: location.href,
            armazon: !!document.getElementById('appShell'),
            version: typeof APP_VERSION !== 'undefined' ? APP_VERSION : null,
        })`) || '{}');
        cumple('SIN RED tambien abre por /index.html',
            porIndex.armazon === true && porIndex.version === VERSION, porIndex);

        await cli.enviar('Network.emulateNetworkConditions', {
            offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1,
        });

        const RUIDO = ['favicon', 'net::ERR_INTERNET_DISCONNECTED', 'Failed to fetch'];
        const errs = [...new Set(cli.errores)].filter((e) => !RUIDO.some((n) => e.includes(n)));
        cumple('sin errores de consola', errs.length === 0, errs.slice(0, 3));
    } catch (e) {
        cumple('la comprobación llegó al final', false, e.message);
    } finally {
        if (cli) cli.cerrar();
        try { hijo.kill(); } catch { /* ya murió */ }
        try { fs.rmSync(perfil, { recursive: true, force: true }); } catch { /* da igual */ }
    }

    let fallan = 0;
    for (const x of r) {
        if (!x.ok) fallan++;
        console.log('  ' + (x.ok ? 'OK   ' : 'FALLA') + ' ' + x.nombre +
            (x.ok || x.real === undefined ? '' : '  real=' + JSON.stringify(x.real)));
    }
    console.log('');
    console.log('  ' + (r.length - fallan) + '/' + r.length + ' comprobaciones');
    console.log('');
    process.exit(fallan ? 1 : 0);
})();
