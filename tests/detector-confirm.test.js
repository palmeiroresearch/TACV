'use strict';

/* ============================================================
   La confirmación de la línea media.

   El panel del detector la llama OBLIGATORIA, y con razón: tres
   grados de error en la línea media bastan para producir un mapa
   de asimetría falso en todo el cerebro. Una barrera así solo
   sirve si no se puede satisfacer sin mirar.

   Se podía, de dos formas distintas, y las dos están fijadas
   aquí. La confirmación vivía en `Detector._confirmed`, un Set de
   ÍNDICES de corte:

     · Un índice no sabe de qué serie es. El corte 12 del caso
       anterior dejaba confirmado el 12 del siguiente.
     · Y no sabe de qué LÍNEA es. Confirmar el corte 12 y volver a
       trazar después la línea dejaba la nueva marcada como
       revisada.

   En los dos casos el panel decía «confirmada», el botón
   «Analizar» se habilitaba, `_collectMidlines` mandaba
   `source: 'confirmed'` al worker y el análisis NO avisaba de que
   se apoyaba en una estimación sin revisar. Es la dirección
   peligrosa: la barrera no falla ruidosamente, se satisface sola.

   Ahora la confirmación es un campo de la propia línea, que se
   guarda por serie y se persiste con ella. Se cargan el
   `detector.js` y el `measurement-store.js` REALES —no un doble—
   porque lo que importa es justamente cómo se hablan los dos.
   ============================================================ */

const test   = require('node:test');
const assert = require('node:assert/strict');
const fs     = require('node:fs');
const path   = require('node:path');
const vm     = require('node:vm');

const ROOT = path.join(__dirname, '..');

/**
 * Monta el Detector sobre el almacén de verdad.
 *
 * `oyentes` guarda lo que registra `Storage.on`, para poder disparar
 * 'seriesChanged' exactamente como lo dispara SeriesManager.
 */
function montar() {
    const oyentes = new Map();
    const sandbox = {
        console,
        document: { getElementById: () => null },
        Storage: {
            on(evento, fn) { oyentes.set(evento, fn); },
            dispatch() {},
            saveMeasurements() { return Promise.resolve(); },
            loadMeasurements() { return Promise.resolve(null); },
        },
        ResearchMode: { isActive: () => false },
        UI: { showToast() {} },
        DetectorPanel: { refresh() {}, open() {} },
        ViewportLayout: { getAll: () => [] },
        ToolHandlers: {},
        TOOL_IDS: { ASPECTS_SEED: 'aspects_seed' },
        setTimeout, clearTimeout,
    };
    const ctx = vm.createContext(sandbox);
    for (const f of ['js/config.js', 'js/research-core.js',
                     'js/measurement-store.js', 'js/detector.js']) {
        vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), ctx, { filename: f });
    }
    /* `const X` crea un enlace léxico del script, no una propiedad del
       sandbox: hay que sacarlo evaluando su nombre. */
    const api = vm.runInContext('({ Detector, MeasurementStore })', ctx);
    api.MeasurementStore.init('prueba');
    api.Detector.init();

    const A = { x: 256, y: 40 }, P = { x: 256, y: 470 };
    return {
        ...api,
        /** Traza (o vuelve a trazar) la línea media de un corte. */
        trazar: (z, source) => api.MeasurementStore.setMidline(z, A, P, source),
        /** Lo que hace SeriesManager al cambiar de serie. */
        cambiarDeSerie: () => {
            api.MeasurementStore.loadForSeries('otra-serie');
            oyentes.get('seriesChanged')();
        },
    };
}

test('una línea automática no nace confirmada', () => {
    const { Detector, trazar } = montar();
    trazar(12, 'auto');
    assert.equal(Detector.isMidlineConfirmed(12), false);
});

test('una línea trazada a mano cuenta como revisada sin confirmar aparte', () => {
    /* No es un atajo: trazarla A MANO es revisarla. Lo que no vale es
       que lo haga la máquina y nadie mire. */
    const { Detector, trazar } = montar();
    trazar(7, 'manual');
    assert.equal(Detector.isMidlineConfirmed(7), true);

    trazar(8, 'auto-adjusted');
    assert.equal(Detector.isMidlineConfirmed(8), true);
});

test('confirmar queda guardado EN la línea, no en un registro aparte', () => {
    /* Que el campo esté en la medición es lo que le da persistencia y
       ámbito de serie gratis: se guarda y se restaura con ella. */
    const { Detector, MeasurementStore, trazar } = montar();
    trazar(12, 'auto');
    Detector.confirmMidline(12);

    assert.equal(Detector.isMidlineConfirmed(12), true);
    assert.equal(MeasurementStore.getMidline(12).confirmed, true);
});

test('la confirmación NO sobrevive a un cambio de serie', () => {
    const { Detector, trazar, cambiarDeSerie } = montar();

    trazar(12, 'auto');
    Detector.confirmMidline(12);
    assert.equal(Detector.isMidlineConfirmed(12), true);

    cambiarDeSerie();
    trazar(12, 'auto');

    assert.equal(Detector.isMidlineConfirmed(12), false,
        'el corte 12 del caso anterior está confirmando el de este');
});

test('ni a volver a trazar la línea en el mismo corte', () => {
    /* El segundo agujero, y el más fácil de pisar sin darse cuenta:
       confirmás, y después corregís la línea. La línea nueva no la ha
       revisado nadie. */
    const { Detector, trazar } = montar();

    trazar(12, 'auto');
    Detector.confirmMidline(12);
    trazar(12, 'auto');

    assert.equal(Detector.isMidlineConfirmed(12), false,
        'la línea nueva heredó la confirmación de la anterior');
});

test('y el worker recibe «auto», no «confirmed», en los dos casos', () => {
    /* Las pruebas de arriba miran el botón; esta mira lo que sale hacia
       el análisis, que es lo que decide si se avisa o no. */
    const { Detector, trazar, cambiarDeSerie } = montar();
    const frames = Array.from({ length: 20 }, () => ({}));

    trazar(12, 'auto');
    Detector.confirmMidline(12);
    assert.equal(Detector._collectMidlines(frames)[12].source, 'confirmed',
        'donde SÍ se confirmó debe ir como confirmada');

    trazar(12, 'auto');
    assert.equal(Detector._collectMidlines(frames)[12].source, 'auto',
        'el análisis creería que esta línea fue revisada');

    cambiarDeSerie();
    trazar(12, 'auto');
    assert.equal(Detector._collectMidlines(frames)[12].source, 'auto');
});

test('apagar la superposición NO descarta la confirmación', () => {
    /* `clear()` corre al apagar la superposición y al entrar en modo
       investigación. Ahí la línea media sigue revisada: obligar a
       reconfirmarla sería ruido, y el ruido acaba en que nadie lee los
       avisos. */
    const { Detector, trazar } = montar();

    trazar(12, 'auto');
    Detector.confirmMidline(12);
    Detector.clear();

    assert.equal(Detector.isMidlineConfirmed(12), true);
});

test('sin línea media no hay confirmación posible', () => {
    const { Detector } = montar();
    assert.equal(Detector.isMidlineConfirmed(3), false);
    assert.equal(Detector.confirmMidline(3), false);
});

test('Las sondas de asimetría no producen puntuación ASPECTS ni eligen por número de corte',()=>{
    const { Detector,MeasurementStore }=montar();
    const m={type:'aspects_probe',regionId:'C',flagged:false,deltaHu:-1};
    MeasurementStore.add(20,m);
    assert.equal(Detector.aspectsScore().score,null);
    MeasurementStore.add(1,{...m,flagged:true,deltaHu:-6});
    for(const r of Detector.ASPECTS_REGIONS.slice(1)) MeasurementStore.add(2,{...m,regionId:r.id});
    const state=Detector.aspectsScore();
    assert.equal(state.regions[0].probe.sliceIndex,1);
    assert.equal(state.score,null);
    assert.equal(state.complete,false);
});
