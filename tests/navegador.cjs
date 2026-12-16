'use strict';
/* ============================================================
   Comprobaciones en navegador de verdad.

   El codigo que toca el DOM no se puede probar en Node sin
   anyadir una dependencia, y no se anyade ninguna: se levanta un
   servidor sobre la carpeta del visor y se habla CDP a mano.

   Perfil desechable y el navegador se mata por PID: el Edge del
   usuario no se toca ni se cierra.

   Lo que se fija aqui es el fallo del iPad y su mecanismo: cuando
   algo lanzaba durante la activacion de una serie, el cerrojo se
   quedaba echado para siempre y la tira de cortes no volvia
   nunca. Eso no se ve en una prueba de Node.

   Uso:  npm run test:nav
   ============================================================ */

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const { spawn } = require('node:child_process');
const { ws } = require('./helpers/cdp.cjs');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const RAIZ = path.join(__dirname, '..');
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

const TIPOS = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json',
    '.woff2': 'font/woff2',
    '.png': 'image/png',
};

/* Los errores de consola que no son del visor, o que provoca la
   propia prueba. Se comparan por texto para no meter una expresion
   regular por una lista de cuatro cosas. */
const RUIDO = ['favicon', 'sw.js', 'ServiceWorker', 'fallo de prueba'];

(async () => {
    const srv = http.createServer((req, res) => {
        let rel = decodeURIComponent((req.url || '/').split('?')[0]);
        /* Como Cloudflare Pages: `/index.html` redirige a `/` con un 308.
           Un servidor de prueba que no lo hiciera esconderia justo el fallo
           que rompio el visor en el iPad tras la migracion. */
        if (rel === '/index.html') {
            res.writeHead(308, { Location: '/', 'Cache-Control': 'no-store' });
            return res.end();
        }
        if (rel === '/') rel = '/index.html';
        const abs = path.resolve(RAIZ, '.' + rel);
        if (!abs.startsWith(RAIZ) || !fs.existsSync(abs) || fs.statSync(abs).isDirectory()) {
            res.writeHead(404); return res.end();
        }
        res.writeHead(200, {
            'Content-Type': TIPOS[path.extname(abs).toLowerCase()] || 'application/octet-stream',
            'Cache-Control': 'no-store',
        });
        res.end(fs.readFileSync(abs));
    });
    const puerto = 41900 + Math.floor(Math.random() * 60);
    await new Promise((r) => srv.listen(puerto, '127.0.0.1', r));

    const perfil = fs.mkdtempSync(path.join(os.tmpdir(), 'tacv-nav-'));
    const dp = 9400 + Math.floor(Math.random() * 80);
    const hijo = spawn(EDGE, ['--headless=new', '--remote-debugging-port=' + dp,
        '--user-data-dir=' + perfil, '--no-first-run', '--no-default-browser-check',
        '--window-size=1500,950', 'about:blank'], { stdio: 'ignore' });

    const r = [];
    const cumple = (nombre, ok, real) => r.push({ ok: !!ok, nombre, real });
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
        await cli.enviar('Page.navigate', { url: 'http://127.0.0.1:' + puerto + '/' });
        await esperar(4000);

        /* ── Que el visor arranco y lleva los arreglos dentro ── */
        const base = JSON.parse(await cli.ev(`JSON.stringify({
            geom: typeof Viewport.prototype._geom,
            angulo: MeasurementStore.computeAngle.length,
            refrescar: typeof MprViewport.prototype._refrescarAviso,
            botones: document.querySelectorAll('.toolbar-section button').length,
            aviso: [...document.styleSheets].some(h => { try {
                return [...h.cssRules].some(x => x.selectorText === '.mpr-aviso');
            } catch { return false; } }),
        })`) || '{}');
        cumple('el visor arranca', base.botones > 20, base.botones);
        cumple('canvasToImage usa la geometria del shader', base.geom === 'function', base.geom);
        cumple('el angulo recibe el espaciado', base.angulo === 4, base.angulo);
        cumple('el MPR puede avisar del espaciado', base.refrescar === 'function', base.refrescar);
        cumple('el aviso del MPR tiene estilo', base.aviso === true, base.aviso);

        /* ── Los filtros, decididos sondeando la GPU ───────── */
        /* Lo que se comprueba no es que haya filtros —eso depende de
           la GPU de quien ejecute esto— sino que el BOTON y la GPU
           digan lo mismo. Un boton que esta y no funciona, o que no
           esta pudiendo funcionar, son los dos fallos posibles. */
        const gpu = JSON.parse(await cli.ev(`(() => {
            const puede = SoporteGL.filtros();
            return JSON.stringify({
                puede,
                tipo: typeof puede,
                guardado: SoporteGL._filtros !== null,
                boton: !!document.getElementById('btnFilters'),
            });
        })()`) || '{}');
        cumple('el sondeo de la GPU responde si o no', gpu.tipo === 'boolean', gpu);
        cumple('y se guarda, no se repite en cada pregunta', gpu.guardado === true, gpu);
        cumple('el boton de filtros concuerda con lo que la GPU puede',
            gpu.boton === gpu.puede, gpu);

        /* El MPR pide cosas distintas que los filtros —textura 3D en vez
           de renderizar a coma flotante— asi que es otro sondeo. Que
           sean dos se comprueba aqui: si alguien los junta en uno, una
           GPU que puede con uno y no con el otro acaba mal clasificada. */
        const gpuMpr = JSON.parse(await cli.ev(`(() => {
            const puede = SoporteGL.mpr();
            return JSON.stringify({
                puede,
                tipo: typeof puede,
                guardado: SoporteGL._mpr !== null,
                boton: !!document.querySelector('.layout-btn[data-layout="mpr"]'),
                sonDos: SoporteGL._probarMpr !== SoporteGL._probarFiltros,
            });
        })()`) || '{}');
        cumple('el sondeo del MPR responde si o no', gpuMpr.tipo === 'boolean', gpuMpr);
        cumple('y es un sondeo APARTE del de los filtros', gpuMpr.sonDos === true, gpuMpr);
        cumple('la disposicion MPR concuerda con lo que la GPU puede',
            gpuMpr.boton === gpuMpr.puede, gpuMpr);

        /* ── Un mapa de color por celda ────────────────────── */
        /* Lo que se pedia: en 2x2, una celda en gris y otra en
           arcoiris a la vez. `colorMapId` siempre fue por celda; lo
           que lo impedia era el boton, que lo escribia en todas. */
        const mapas = JSON.parse(await cli.ev(`(() => {
            ViewportLayout.setLayout('2x2');
            ViewportLayout.syncEnabled = false;
            const celdas = ViewportLayout.getAll();
            const pulsa = (id) => document.querySelector(
                '.tool-btn[data-map="' + id + '"]').click();

            ToolState.setActiveViewport(celdas[0]); pulsa('hotIron');
            ToolState.setActiveViewport(celdas[1]); pulsa('spectrum');

            const sueltas = celdas.map(v => v.state.colorMapId);

            // Y con sincronizar encendido, a todas a la vez.
            ViewportLayout.syncEnabled = true;
            ToolState.setActiveViewport(celdas[0]); pulsa('grayscale');
            const juntas = celdas.map(v => v.state.colorMapId);

            ViewportLayout.syncEnabled = false;
            return JSON.stringify({ sueltas, juntas, n: celdas.length });
        })()`) || '{}');
        cumple('en 2x2 hay cuatro celdas', mapas.n === 4, mapas.n);
        cumple('cada celda guarda SU mapa de color',
            mapas.sueltas && mapas.sueltas[0] === 'hotIron'
            && mapas.sueltas[1] === 'spectrum', mapas.sueltas);
        cumple('y las demas no se tocan',
            mapas.sueltas && mapas.sueltas[2] === 'grayscale'
            && mapas.sueltas[3] === 'grayscale', mapas.sueltas);
        cumple('con sincronizar encendido si van todas juntas',
            mapas.juntas && mapas.juntas.every(m => m === 'grayscale'), mapas.juntas);

        /* ── Sobre el plano reconstruido ───────────────────── */
        /* Geometria si; estadisticas de unidades Hounsfield no. Una
           ROI no es geometria: sale de `ResearchCore.maskStats` sobre
           el frame axial, y es de donde salen las cifras del estudio. */
        const enPlano = JSON.parse(await cli.ev(`(() => {
            const coronal = { mprPlane: 'coronal' };
            const p = (t, v) => ToolState._permitidaEnEsteViewport(t, v);
            return JSON.stringify({
                mirar:     ['WINDOWING','PAN','ZOOM','PROBE','POINTER']
                             .every(k => p(TOOL_IDS[k], coronal)),
                distancia: p(TOOL_IDS.DISTANCE, coronal),
                angulo:    p(TOOL_IDS.ANGLE, coronal),
                roi:       ['ELLIPSE','RECTANGLE','FREEHAND'].some(k => p(TOOL_IDS[k], coronal)),
                nwu:       p(TOOL_IDS.NWU_LESION, coronal),
                enAxial:   p(TOOL_IDS.ELLIPSE, { mprPlane: 'axial' }),
                enNormal:  p(TOOL_IDS.ELLIPSE, {}),
                giraIgual: MprViewport.prototype.rotateCW === Viewport.prototype.rotateCW,
                geom:      typeof MprViewport.prototype._geomMpr,
                sonda:     typeof MprViewport.prototype.huEnCanvas,
                guarda:    typeof MprViewport.prototype.guardarMedicion,
            });
        })()`) || '{}');
        cumple('sobre el coronal se puede mirar, sondear y seleccionar',
            enPlano.mirar === true, enPlano);
        cumple('y medir distancias y angulos',
            enPlano.distancia === true && enPlano.angulo === true, enPlano);
        cumple('pero NO trazar ROI', enPlano.roi === false, enPlano);
        cumple('ni ROI de NWU', enPlano.nwu === false, enPlano);
        cumple('en el axial no se bloquea nada',
            enPlano.enAxial === true && enPlano.enNormal === true, enPlano);
        cumple('el MPR gira con los mismos botones que el axial',
            enPlano.giraIgual === true, enPlano);
        cumple('y tiene geometria, sonda y almacen propios',
            enPlano.geom === 'function' && enPlano.sonda === 'function'
            && enPlano.guarda === 'function', enPlano);

        /* Lo que protege las cifras del estudio: una medicion de plano
           no puede aparecer en la lista de la que sale el bloque de ROI. */
        const aislado = JSON.parse(await cli.ev(`(() => {
            MeasurementStore._store.clear();
            MeasurementStore._planos.clear();
            MeasurementStore.add(0, { type: 'distance', distanceMm: 11 });
            MeasurementStore.addEnPlano('coronal', 247, { type: 'distance', distanceMm: 22 });
            const r = {
                axiales: MeasurementStore.getAll().length,
                planos: MeasurementStore.getTodasDePlano().length,
                enCorte0: MeasurementStore.get(0).length,
            };
            MeasurementStore._store.clear();
            MeasurementStore._planos.clear();
            return JSON.stringify(r);
        })()`) || '{}');
        cumple('una medicion de plano no entra entre las axiales',
            aislado.axiales === 1 && aislado.enCorte0 === 1, aislado);
        cumple('y si en su propio espacio', aislado.planos === 1, aislado);

        /* ── La tira de cortes ─────────────────────────────── */
        await cli.ev(`window.__falsos = (n) => Array.from({ length: n }, (_, i) => ({
            cols: 16, rows: 16, pixelData: new Int16Array(256),
            instanceNumber: i + 1, rescaleSlope: 1, rescaleIntercept: -1024,
        }));`);

        const tira = JSON.parse(await cli.ev(`(() => {
            SeriesPanel.init(window.__falsos(12));
            return JSON.stringify({
                cortes: document.querySelectorAll('#thumbnailStrip .thumb-item').length,
                contador: document.getElementById('sliceCounter').textContent,
            });
        })()`) || '{}');
        cumple('la tira se construye con un corte por imagen', tira.cortes === 12, tira.cortes);
        cumple('y el contador dice cuantos hay', tira.contador === '1 / 12', tira.contador);

        /* Si falta un nodo de la tira, antes se lanzaba DESPUES de haber
           vaciado la tira: se quedaba sin cortes, y en una pantalla
           tactil eso es quedarse sin forma de cambiar de corte. */
        const sinContador = JSON.parse(await cli.ev(`(() => {
            const c = document.getElementById('sliceCounter');
            const padre = c.parentNode; padre.removeChild(c);
            let lanzo = null;
            try { SeriesPanel.init(window.__falsos(12)); }
            catch (e) { lanzo = String((e && e.message) || e); }
            const n = document.querySelectorAll('#thumbnailStrip .thumb-item').length;
            padre.appendChild(c);
            return JSON.stringify({ lanzo, cortes: n });
        })()`) || '{}');
        cumple('sin el contador la tira NO se queda vacia', sinContador.cortes === 12, sinContador);
        cumple('y no lanza por un rotulo', sinContador.lanzo === null, sinContador.lanzo);

        /* ── El cerrojo de activacion ──────────────────────── */
        /* El mecanismo del fallo del iPad: si algo lanza durante la
           activacion, el cerrojo tiene que quedar suelto igual. Si no,
           ninguna serie se activa ya nunca y la tira no vuelve. */
        const cerrojo = JSON.parse(await cli.ev(`(() => {
            const original = SeriesManager.setActive;
            SeriesManager.setActive = () => { throw new Error('fallo de prueba'); };
            let lanzoFuera = null;
            try { _activateSeries(0); }
            catch (e) { lanzoFuera = String((e && e.message) || e); }
            const atascado = _seriesActivating;
            SeriesManager.setActive = original;
            return JSON.stringify({ atascado, lanzoFuera });
        })()`) || '{}');
        cumple('un fallo al activar NO deja el cerrojo echado',
            cerrojo.atascado === false, cerrojo);
        cumple('y no se propaga hacia fuera', cerrojo.lanzoFuera === null, cerrojo.lanzoFuera);

        /* Y despues del fallo, la tira se tiene que poder reconstruir. */
        const tras = await cli.ev(`(() => {
            SeriesPanel.init(window.__falsos(7));
            return String(document.querySelectorAll('#thumbnailStrip .thumb-item').length);
        })()`);
        cumple('y la tira se reconstruye despues del fallo', tras === '7', tras);

        // Dos pacientes sintéticos y dos series del mismo estudio.
        const identidad = JSON.parse(await cli.ev(`(async () => {
            const make = (patient, series, reverse = false) => window.__falsos(3).map((f,i) => ({
                ...f, patientID: 'PRUEBA-' + patient, patientName: 'PRUEBA-' + patient,
                studyDesc: 'CAMPO-PRIVADO', studyInstanceUID: '2.25.' + patient,
                seriesInstanceUID: '2.25.4.' + series, sopInstanceUID: '2.25.5.' + series + '.' + i,
                imageKey: series + '-' + i, pixelSpacing: [0.9,0.9], sliceThickness: 5,
                imageOrientation: reverse ? [-1,0,0,0,-1,0] : [1,0,0,0,1,0],
                imagePosition: [0,0,[0,10,5][i]], allTags: {}
            }));
            const r = {};
            const tick = () => new Promise(resolve => setTimeout(resolve, 60));
            const click = layout => document.querySelector('.layout-btn[data-layout="'+layout+'"]').click();
            click('2x1');
            const [a,b] = ViewportLayout.getAll();
            function markers() {
                const ctx = a.overlayCtx, orig = ctx.fillText, text = [];
                ctx.fillText = t => text.push(t);
                try { OverlayRenderer.drawOrientationMarkers(a); }
                finally { ctx.fillText = orig; }
                return text.join('');
            }
            activateFrames(make(1,1));
            await tick();
            r.normal = markers();
            a.flipH();
            r.mirror = markers();
            a.flipH();
            a.rotateCW();
            r.rotated = markers();
            a.rotateCCW();
            SeriesPanel.jumpTo(2);
            r.slice = MetadataPanel._currentFrame === a.state.frame && a.state.frame.instanceNumber === 2;
            SeriesPanel.jumpTo(0);
            ToolState.setActiveViewport(b);
            activateFrames(make(2,2));
            await tick();
            ToolState.setTool(TOOL_IDS.DISTANCE);
            for (const [type,x] of [['mousedown',0.35],['mousemove',0.65],['mouseup',0.65]]) {
                const box = a.glCanvas.getBoundingClientRect();
                a.glCanvas.dispatchEvent(new MouseEvent(type, {bubbles:true, button:0,
                    clientX:box.left + x*box.width, clientY:box.top + box.height/2}));
            }
            await tick();
            r.panels = a.medicionesAqui().length === 1 && !b.medicionesAqui().length &&
                MetadataPanel._currentFrame === a.state.frame && SeriesPanel.getSeries()[0] === a.state.frame;
            MeasurementStore.setNote(0,'NOTA-PRIVADA');
            MeasurementStore.addEnPlano('coronal', 1, {type:'distance',p1:{x:1,y:1},p2:{x:5,y:1},distanceMm:3.6});
            a.toggleAnonymize();
            const doc = Export.buildResearchDocument();
            r.mask = !/PRUEBA-|CAMPO-PRIVADO|NOTA-PRIVADA|2\.25\.5\./.test(JSON.stringify(doc)) &&
                !document.getElementById('patientInfo').innerText.includes('PRUEBA-') &&
                !document.getElementById('statusStudy').innerText && b.state.anonymized;
            a.toggleAnonymize();
            const read = obj => Export.importResearchJSON(new File([JSON.stringify(obj)], 'prueba.json'));
            MeasurementStore.clearAll();
            await read(doc);
            r.roundTrip = doc.measurements[0]?.imageKey === '1-0' &&
                a.medicionesAqui().length === 1 && MeasurementStore.getDePlano('coronal',1).length === 1;
            activateFrames(make(1,1).slice(1));
            r.partial = !a.medicionesAqui().length && !MeasurementStore.getNote(0) &&
                !MeasurementStore.getTodasDePlano().length;
            activateFrames(make(1,3,true));
            await tick();
            r.reverse = markers();
            MeasurementStore.setNote(0,'CONSERVAR');
            const confirm = window.confirm;
            let prompts = 0;
            window.confirm = () => { prompts++; return true; };
            try { await read({...doc, planos:[]}); }
            finally { window.confirm = confirm; }
            r.block = prompts === 0 && MeasurementStore.getNote(0)?.text === 'CONSERVAR' &&
                !MeasurementStore.getAll().length;
            const invalid = make(3,4); invalid[1].seriesInstanceUID = '';
            r.invalid = activateFrames(invalid) === -1 && SeriesPanel.getSeries()[0].patientID === 'PRUEBA-1';
            closeAll();
            click('2x2');
            const main = ViewportLayout.getActive();
            r.close = main.state.frame === MetadataPanel._currentFrame && main.hasCurrentImage();
            if (SoporteGL.mpr()) {
                SeriesPanel.jumpTo(0);
                const previous = main.state.frame;
                click('mpr');
                const axial = ViewportLayout.getActive();
                const p = axial.canvasToImage(axial.glCanvas.offsetWidth / 2, axial.glCanvas.offsetHeight / 2);
                r.mpr = axial.state.frame === previous && MetadataPanel._currentFrame === previous &&
                    p.x === previous.cols / 2 && p.y === previous.rows / 2;
            }
            return JSON.stringify(r);
        })()`) || '{}');
        cumple('los marcadores siguen la orientación DICOM', identidad.normal === 'APRL' && identidad.reverse === 'PALR', identidad);
        cumple('los marcadores siguen la inversión y el giro', identidad.mirror === 'APLR' &&
            identidad.rotated === 'RLPA', identidad);
        if (identidad.mpr !== undefined) cumple('el MPR conserva el corte y el centro axial', identidad.mpr, identidad);
        for (const [key, label] of Object.entries({
            slice: 'el panel sigue al corte en orden físico', panels: 'medición aislada en 2x1',
            mask: 'datos ocultos y JSON sin notas ni UID original', roundTrip: 'reimportación axial y coronal',
            partial: 'recarga parcial sin reasignación', block: 'importación incompatible conserva el original',
            invalid: 'identidad incompleta no sustituye el caso', close: 'cierre y cambio a 2x2 mantienen el contexto',
        })) cumple(label, identidad[key] === true, identidad);

        /* ── La app instalada arranca en /index.html ────────── */
        /* El fallo del iPad tras la migracion a Cloudflare: el service
           worker precacheaba `/index.html` siguiendo el 308 a `/`, guardaba
           la respuesta MARCADA como redirigida, y Safari se niega a servir
           una navegacion con ella («Response served by service worker has
           redirections»). Las pruebas no lo vieron porque todas navegaban a
           `/`. Esta navega donde arranca una instalacion antigua — su
           `start_url` era `./index.html` — con red y sin ella. */
        for (let i = 0; i < 40; i++) {
            const ok = await cli.ev('String(!!navigator.serviceWorker.controller)');
            if (ok === 'true') break;
            await esperar(500);
        }
        const abrePor = async (ruta, sinRed) => {
            await cli.enviar('Network.enable');
            await cli.enviar('Network.emulateNetworkConditions', {
                offline: sinRed, latency: 0,
                downloadThroughput: sinRed ? 0 : -1, uploadThroughput: sinRed ? 0 : -1,
            });
            await cli.enviar('Page.navigate', { url: 'http://127.0.0.1:' + puerto + ruta });
            let r = {};
            for (let i = 0; i < 30; i++) {
                r = JSON.parse(await cli.ev(`JSON.stringify({ url: location.href,
                    listo: typeof APP_VERSION !== 'undefined'
                           && !!document.getElementById('appShell') })`) || '{}');
                if (r.listo) break;
                await esperar(500);
            }
            return r;
        };
        const conRed = await abrePor('/index.html', false);
        cumple('la app abre por /index.html, donde arranca una instalacion antigua',
            conRed.listo === true, conRed);
        const sinRedIdx = await abrePor('/index.html', true);
        cumple('y por /index.html SIN RED', sinRedIdx.listo === true, sinRedIdx);
        await abrePor('/', false);

        console.log('');
        let fallan = 0;
        for (const x of r) {
            if (!x.ok) fallan++;
            console.log('  ' + (x.ok ? 'OK   ' : 'FALLA') + ' ' + x.nombre +
                (x.ok ? '' : '  real=' + JSON.stringify(x.real)));
        }
        const errs = [...new Set(cli.errores)]
            .filter((e) => !RUIDO.some((n) => e.includes(n)));
        if (errs.length) {
            console.log('');
            console.log('errores de consola:');
            errs.slice(0, 6).forEach((e) => console.log('   ' + e.slice(0, 200)));
            fallan++;
        }
        console.log('');
        console.log('  ' + (r.length - fallan) + '/' + r.length + ' comprobaciones');
        codigo = fallan ? 1 : 0;
    } catch (e) {
        console.error('fallo:', e.message);
    } finally {
        if (cli) cli.cerrar();
        try { hijo.kill(); } catch { /* ya murio */ }
        try { srv.close(); } catch { /* ya cerrado */ }
        try { fs.rmSync(perfil, { recursive: true, force: true }); } catch { /* da igual */ }
    }
    process.exit(codigo);
})();
