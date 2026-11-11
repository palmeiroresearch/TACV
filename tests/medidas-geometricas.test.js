'use strict';

/* ============================================================
   Dos reglas de las mediciones geometricas.

   1. El ANGULO se mide en milimetros, no en pixeles.

      Antes se median los dos brazos en coordenadas de pixel. Con
      PixelSpacing isotropico eso da el mismo numero; con filas y
      columnas distintas, no da el angulo del paciente. El equipo
      del hospital entrega 0,4297 x 0,4297, asi que no afectaba a
      ningun caso medido — pero si a un estudio de otro tomografo,
      y un angulo equivocado no se delata solo.

   2. La ROI RECTANGULAR comprueba sus DOS lados.

      Solo comprobaba la anchura, asi que un rectangulo de 200 x 1
      pixeles se guardaba como region de interes, con una media
      sacada de una sola fila. La elipse ya comprobaba rx y ry.
   ============================================================ */

const test   = require('node:test');
const assert = require('node:assert/strict');
const fs     = require('node:fs');
const path   = require('node:path');
const vm     = require('node:vm');

const ROOT = path.join(__dirname, '..');

function montar() {
    const sandbox = {
        console,
        Storage: { saveMeasurements: () => Promise.resolve(), loadMeasurements: () => Promise.resolve(null),
                   dispatch() {}, on() {} },
        ToolHandlers: {},
        setTimeout, clearTimeout,
    };
    const ctx = vm.createContext(sandbox);
    for (const f of ['js/config.js', 'js/research-core.js', 'js/measurement-store.js',
                     'js/tools-measure.js']) {
        vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), ctx, { filename: f });
    }
    return {
        MeasurementStore: vm.runInContext('MeasurementStore', ctx),
        ToolHandlers:     sandbox.ToolHandlers,
        TOOL_IDS:         vm.runInContext('TOOL_IDS', ctx),
    };
}

/* ── El angulo ───────────────────────────────────────────── */

/* Los dos brazos van FUERA de los ejes a proposito.

   Con un brazo sobre el eje X, escalar las columnas no le cambia el
   angulo —atan2(0, algo) es 0 pase lo que pase— y una prueba asi se
   queda contenta aunque solo la mitad del arreglo este puesta. Se
   descubrio desactivando el arreglo a medias: la prueba seguia en
   verde. */
const V  = { x: 0, y: 0 };
const P1 = { x: 2, y: 1 };
const P2 = { x: 1, y: 2 };

/** El angulo entre dos vectores, en grados. La definicion, sin mas. */
const entre = (ax, ay, bx, by) =>
    Math.abs(Math.atan2(ay, ax) - Math.atan2(by, bx)) * 180 / Math.PI;

test('con pixel cuadrado el angulo no cambia', () => {
    /* La comprobacion que autoriza el cambio: todo lo medido hasta hoy
       salio de un equipo con pixel cuadrado, y ahi el numero tiene que
       ser identico al de la formula vieja — la que no recibia
       espaciado ninguno. */
    const { MeasurementStore } = montar();
    const sinEspaciado = MeasurementStore.computeAngle(P1, V, P2);

    assert.ok(Math.abs(sinEspaciado - entre(2, 1, 1, 2)) < 1e-9);
    for (const k of [0.4297, 1, 2.5]) {
        assert.equal(MeasurementStore.computeAngle(P1, V, P2, [k, k]), sinEspaciado,
            `con espaciado ${k} isotropico el angulo deberia ser el mismo`);
    }
});

test('con pixel NO cuadrado da el angulo real, no el de la pantalla', () => {
    /* Columnas de 4 mm y filas de 1 mm, que es [filas, columnas] =
       [1, 4]. Los brazos, que en pantalla son (2,1) y (1,2), en el
       paciente son (8,1) y (4,2): 19,4 grados en vez de 36,9. */
    const { MeasurementStore } = montar();
    const real = entre(2 * 4, 1 * 1, 1 * 4, 2 * 1);
    const enPantalla = entre(2, 1, 1, 2);

    const enMm = MeasurementStore.computeAngle(P1, V, P2, [1, 4]);

    assert.ok(Math.abs(enMm - real) < 1e-9, `deberia dar ${real}, dio ${enMm}`);
    assert.ok(Math.abs(enMm - enPantalla) > 10, 'sigue midiendo en pixeles');
});

test('sin espaciado se asume cuadrado, que es lo unico que se puede suponer', () => {
    const { MeasurementStore } = montar();
    assert.equal(MeasurementStore.computeAngle(P1, V, P2, null),
                 MeasurementStore.computeAngle(P1, V, P2, [1, 1]));
});

test('el angulo nunca pasa de 180 grados', () => {
    /* Un angulo de 190 grados y uno de 170 son el mismo angulo; que
       salieran los dos haria que dos lecturas del mismo sitio no
       cuadraran. */
    const { MeasurementStore } = montar();
    for (const sp of [[1, 1], [1, 2], [2, 1], [0.4297, 0.4297]]) {
        for (let g = 0; g < 360; g += 7) {
            const r = g * Math.PI / 180;
            const d = MeasurementStore.computeAngle(
                P1, V, { x: Math.cos(r), y: Math.sin(r) }, sp);
            assert.ok(d >= 0 && d <= 180 + 1e-9, `${g} grados dio ${d} con ${sp}`);
        }
    }
});

/* ── La ROI rectangular ──────────────────────────────────── */

/** Un viewport de mentira con un rectangulo ya arrastrado. */
function conRectangulo(x1, y1, x2, y2) {
    const guardadas = [];
    const vp = {
        state: {
            sliceIndex: 0,
            frame: null,   // sin frame no se calculan estadisticas, y da igual
            liveMeasurement: { type: 'rectangle', x1, y1, x2, y2, imageW: 512, imageH: 512 },
        },
        canvasToImage: (x, y) => ({ x, y }),
    };
    return { vp, guardadas };
}

test('un rectangulo de un pixel de alto NO se guarda', () => {
    const { ToolHandlers, TOOL_IDS, MeasurementStore } = montar();
    const { vp } = conRectangulo(10, 50, 210, 51);   // 200 x 1
    const guardadas = [];
    MeasurementStore.add = (z, m) => { guardadas.push(m); };

    ToolHandlers[TOOL_IDS.RECTANGLE].onUp(vp, { x: 210, y: 51 }, { data: {} });

    assert.equal(guardadas.length, 0, 'se guardo una tira de un pixel');
    assert.equal(vp.state.liveMeasurement, null);
});

test('ni uno de un pixel de ancho', () => {
    /* La anchura ya se comprobaba. Va aqui para que si alguien
       reescribe la condicion, caiga por los dos lados. */
    const { ToolHandlers, TOOL_IDS, MeasurementStore } = montar();
    const { vp } = conRectangulo(10, 50, 11, 250);   // 1 x 200
    const guardadas = [];
    MeasurementStore.add = (z, m) => { guardadas.push(m); };

    ToolHandlers[TOOL_IDS.RECTANGLE].onUp(vp, { x: 11, y: 250 }, { data: {} });

    assert.equal(guardadas.length, 0);
});

test('uno de tamanyo normal si se guarda', () => {
    /* Sin esto, el arreglo podria ser «no guardar nunca nada». */
    const { ToolHandlers, TOOL_IDS, MeasurementStore } = montar();
    const { vp } = conRectangulo(10, 50, 110, 150);
    const guardadas = [];
    MeasurementStore.add = (z, m) => { guardadas.push(m); };

    ToolHandlers[TOOL_IDS.RECTANGLE].onUp(vp, { x: 110, y: 150 }, { data: {} });

    assert.equal(guardadas.length, 1);
    assert.equal(guardadas[0].type, 'rectangle');
});
