'use strict';

/* ============================================================
   El plano reconstruido: lo que se ve, lo que se señala y lo
   que se mide.

   En el MPR la cuenta vivía en dos sitios —`_buildMprTransform`
   para el shader y `_navigateToClick` para el ratón— y se habían
   separado con la VERTICAL AL REVÉS el uno del otro.

   El síntoma: el coronal pinta lo superior arriba, pero pinchar
   arriba saltaba al corte inferior. No se nota mirando, porque
   los dos extremos de un cráneo se parecen lo bastante como para
   que el salto parezca un descuadre del dedo.

   Se cargan los módulos REALES —volumen, almacén y viewport— y
   lo que se compara es la matriz que `_buildMprTransform` manda a
   la GPU, evaluada con las tres líneas del vertex shader.
   ============================================================ */

const test   = require('node:test');
const assert = require('node:assert/strict');
const fs     = require('node:fs');
const path   = require('node:path');
const vm     = require('node:vm');

const ROOT = path.join(__dirname, '..');

/* ── Un volumen pequeño y DELIBERADAMENTE deforme ────────────
   8 columnas de 0,25 mm contra 4 cortes de 5 mm: 2 mm de ancho
   físico contra 20 de alto. Con un cubo isótropo, media docena
   de errores de ejes dan el mismo resultado que el código
   correcto. */
const W = 8, H = 6, D = 4;
const SP_X = 0.25, SP_Y = 0.5, SP_Z = 5;

/** El valor de cada vóxel codifica su posición: z·100 + y·10 + x. */
function serieSintetica() {
    return Array.from({ length: D }, (_, z) => {
        const pixelData = new Int16Array(W * H);
        for (let y = 0; y < H; y++) {
            for (let x = 0; x < W; x++) pixelData[y * W + x] = z * 100 + y * 10 + x;
        }
        return {
            cols: W, rows: H, pixelData,
            pixelSpacing: [SP_Y, SP_X],        // [filas, columnas]
            sliceThickness: SP_Z,
            imageOrientation: [1, 0, 0, 0, 1, 0],
            imagePosition: [0, 0, z * SP_Z],
            sliceLocation: z * SP_Z,
            rescaleSlope: 1, rescaleIntercept: -1024,
        };
    });
}

const SERIE = serieSintetica();

const sandbox = {
    console, document: {}, window: {},
    Storage: {
        saveMeasurements: () => Promise.resolve(),
        loadMeasurements: () => Promise.resolve(null),
        dispatch() {}, on() {},
    },
    SeriesPanel: { getSeries: () => SERIE },
    setTimeout, clearTimeout,
};
const ctx = vm.createContext(sandbox);
for (const f of ['js/config.js', 'js/research-core.js', 'js/measurement-store.js',
                 'js/mpr-volume.js', 'js/viewport.js', 'js/mpr-viewport.js']) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), ctx, { filename: f });
}
const { MprViewport, MprVolume, MeasurementStore } =
    vm.runInContext('({ MprViewport, MprVolume, MeasurementStore })', ctx);

assert.equal(MprVolume.setSeries(SERIE), true, 'el volumen de prueba no se construyó');
const DIMS = MprVolume.getDims();

/** Una celda MPR de mentira: estos métodos solo miran esto. */
function celda(v) {
    return Object.assign(Object.create(MprViewport.prototype), {
        mprPlane: v.plano,
        _sliceFraction: v.fraccion ?? 0.5,
        state: { zoom: v.zoom, panX: v.panX, panY: v.panY, rotation: v.rotation },
        glCanvas: { offsetWidth: v.cw, offsetHeight: v.ch, width: v.cw, height: v.ch },
        renderer: { canvas: { width: v.cw, height: v.ch } },
    });
}

const geom = (v) => { const c = celda(v); return { c, g: c._geomMpr(v.cw, v.ch) }; };
const aPlano  = (v, cx, cy) => { const { c, g } = geom(v); return c._canvasATexcoord(cx, cy, g); };
const aCanvas = (v, tx, ty) => { const { c, g } = geom(v); return c._texcoordACanvas(tx, ty, g); };

/**
 * Dónde cae un píxel de canvas SEGÚN EL SHADER.
 *
 * La matriz sale del `_buildMprTransform` real. Lo de después es el
 * vertex shader de shaders.js, tal cual:
 *
 *     vec2 tc = a_position * 0.5 + 0.5;
 *     vec2 centered = tc - 0.5;
 *     vec2 transformed = (u_transform * vec3(centered, 1.0)).xy + 0.5;
 */
function segunElShader(v, cx, cy) {
    const M = celda(v)._buildMprTransform();
    const gx = cx / v.cw - 0.5;
    const gy = 0.5 - cy / v.ch;   // la vertical del NDC crece hacia ARRIBA
    // uniformMatrix3fv con transpose=false: el array va por COLUMNAS.
    return {
        x: M[0] * gx + M[3] * gy + M[6] + 0.5,
        y: M[1] * gx + M[4] * gy + M[7] + 0.5,
    };
}

function* casos() {
    for (const plano of ['coronal', 'sagital']) {
        for (const rotation of [0, 90, 180, 270]) {
            for (const [cw, ch] of [[600, 900], [900, 600], [800, 800]]) {
                for (const [zoom, panX, panY] of [[1, 0, 0], [0.6, -80, 44], [2.3, 31, -17]]) {
                    yield { plano, rotation, cw, ch, zoom, panX, panY };
                }
            }
        }
    }
}

/* ════════════════════════════════════════════════════════════
   Lo que se ve y lo que se señala
   ════════════════════════════════════════════════════════════ */

test('donde se señala es donde el shader dibuja', () => {
    /* El margen es 1e-5 y no cero porque la matriz viaja a la GPU como
       `Float32Array`: el shader trabaja con la precisión de un float de
       32 bits, y las texcoord van en [0,1]. */
    let n = 0, peor = 0, dondePeor = null;
    for (const v of casos()) {
        for (const [cx, cy] of [[0, 0], [v.cw, v.ch], [v.cw / 2, v.ch / 2], [123, 456]]) {
            const mio = aPlano(v, cx, cy);
            const suyo = segunElShader(v, cx, cy);
            const d = Math.hypot(mio.x - suyo.x, mio.y - suyo.y);
            if (d > peor) { peor = d; dondePeor = { ...v, cx, cy }; }
            n++;
        }
    }
    assert.ok(n >= 280, `solo se probaron ${n} puntos`);
    assert.ok(peor < 1e-5,
        `el peor desvío fue ${peor.toExponential(2)} en ${JSON.stringify(dondePeor)}`);
});

test('ida y vuelta: de canvas a plano y de vuelta', () => {
    for (const v of casos()) {
        for (const [cx, cy] of [[10, 20], [v.cw - 5, 7], [v.cw / 3, v.ch / 7]]) {
            const tc = aPlano(v, cx, cy);
            const otra = aCanvas(v, tc.x, tc.y);
            assert.ok(Math.hypot(otra.x - cx, otra.y - cy) < 1e-6,
                `${JSON.stringify(v)}: (${cx},${cy}) volvió como (${otra.x},${otra.y})`);
        }
    }
});

test('ARRIBA en la pantalla es la parte superior del volumen', () => {
    /* El invariante que importa de verdad, y el que estaba roto. */
    for (const plano of ['coronal', 'sagital']) {
        const v = { plano, rotation: 0, cw: 800, ch: 800, zoom: 1, panX: 0, panY: 0 };
        const arriba = aPlano(v, v.cw / 2, 0);
        const abajo  = aPlano(v, v.cw / 2, v.ch);
        assert.ok(arriba.y > abajo.y,
            `${plano}: arriba dio ${arriba.y.toFixed(3)} y abajo ${abajo.y.toFixed(3)}`);
    }
});

test('y la fórmula vieja del clic lo decía justo al revés', () => {
    /* La prueba de que el fallo existía. Si alguien «simplifica» la
       vertical de vuelta a como estaba, esta cae. La fórmula vieja va
       escrita entera, tal como estaba en `_navigateToClick`. */
    const v = { plano: 'coronal', rotation: 0, cw: 800, ch: 800,
                zoom: 1, panX: 0, panY: 0 };
    const physW = DIMS.width * DIMS.spacingX;
    const physH = DIMS.depth * DIMS.spacingZ;
    const base  = Math.min(v.cw / physW, v.ch / physH);
    const sy    = v.ch / (base * physH * v.zoom);
    const vieja = (cy) => sy * (cy / v.ch - 0.5) + 0.5;

    assert.ok(aPlano(v, v.cw / 2, 0).y > 0.9,
        'el borde de arriba debería caer cerca de 1');
    assert.ok(vieja(0) < 0.1, `la vieja daba ~0 para el mismo punto: ${vieja(0)}`);
});

/* ════════════════════════════════════════════════════════════
   La rotación
   ════════════════════════════════════════════════════════════ */

test('un cuadrado en milímetros sigue siendo un cuadrado, gire o no', () => {
    /* El invariante que destapó que copiar la rama de 90° del axial no
       valía: allí las dos escalas se cruzan ENTERAS, y con una imagen
       cuadrada eso da igual porque valen lo mismo. Un plano
       reconstruido no es cuadrado ni de lejos. */
    const MM = 0.4;
    for (const plano of ['coronal', 'sagital']) {
        for (const rotation of [0, 90, 180, 270]) {
            for (const [cw, ch] of [[600, 900], [900, 600], [800, 800]]) {
                const { c, g } = geom({ plano, rotation, cw, ch,
                                        zoom: 1, panX: 0, panY: 0 });
                const o  = c._texcoordACanvas(0.5, 0.5, g);
                const eX = c._texcoordACanvas(0.5 + MM / g.physW, 0.5, g);
                const eY = c._texcoordACanvas(0.5, 0.5 + MM / g.physH, g);
                const lx = Math.hypot(eX.x - o.x, eX.y - o.y);
                const ly = Math.hypot(eY.x - o.x, eY.y - o.y);
                assert.ok(Math.abs(lx - ly) < 1e-6,
                    `${plano} a ${rotation}° en ${cw}x${ch}: ${MM} mm miden ` +
                    `${lx.toFixed(3)} px en un eje y ${ly.toFixed(3)} en el otro`);
            }
        }
    }
});

test('girado 90°, el plano sigue cabiendo entero en la celda', () => {
    /* Que no se deforme no basta: también tiene que caber. */
    for (const [cw, ch] of [[600, 900], [900, 600]]) {
        const { c, g } = geom({ plano: 'coronal', rotation: 90, cw, ch,
                                zoom: 1, panX: 0, panY: 0 });
        for (const [x, y] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
            const e = c._texcoordACanvas(x, y, g);
            assert.ok(e.x >= -0.5 && e.x <= cw + 0.5 && e.y >= -0.5 && e.y <= ch + 0.5,
                `una esquina cayó en (${e.x.toFixed(1)}, ${e.y.toFixed(1)}) fuera de ${cw}x${ch}`);
        }
    }
});

/* ════════════════════════════════════════════════════════════
   Medir sobre el plano
   ════════════════════════════════════════════════════════════ */

test('el espaciado del plano es anisótropo, y en el orden del tag', () => {
    /* PixelSpacing es [filas, columnas]. La vertical de un plano
       reconstruido es SIEMPRE la distancia entre cortes. */
    const cor = celda({ plano: 'coronal', rotation: 0, cw: 800, ch: 800,
                        zoom: 1, panX: 0, panY: 0 }).espaciadoDeMedicion();
    const sag = celda({ plano: 'sagital', rotation: 0, cw: 800, ch: 800,
                        zoom: 1, panX: 0, panY: 0 }).espaciadoDeMedicion();

    assert.deepEqual([...cor], [SP_Z, SP_X]);
    assert.deepEqual([...sag], [SP_Z, SP_Y]);
    assert.notEqual(cor[0], cor[1], 'sin anisotropía esta prueba no prueba nada');
});

test('diez milímetros sobre el plano miden diez milímetros', () => {
    /* La prueba que autoriza a medir aquí algún día: se toman dos
       puntos separados una distancia conocida EN MILÍMETROS, se pasan
       por `canvasToImage` y se miden con el `computeDistance` real.

       Es donde se vería un eje cruzado: con el espaciado al revés,
       0,25 y 5 mm se confunden por un factor de veinte. */
    for (const plano of ['coronal', 'sagital']) {
        for (const rotation of [0, 90, 180, 270]) {
            const v = { plano, rotation, cw: 800, ch: 800, zoom: 1, panX: 0, panY: 0 };
            const c = celda(v);
            const g = c._geomMpr(v.cw, v.ch);
            const esp = c.espaciadoDeMedicion();

            for (const [dxMm, dyMm] of [[0.4, 0], [0, 7.5], [0.4, 7.5]]) {
                const a = c._texcoordACanvas(0.3, 0.3, g);
                const b = c._texcoordACanvas(0.3 + dxMm / g.physW,
                                             0.3 + dyMm / g.physH, g);
                const pa = c.canvasToImage(a.x, a.y);
                const pb = c.canvasToImage(b.x, b.y);

                const medido  = MeasurementStore.computeDistance(pa, pb, esp);
                const esperado = Math.hypot(dxMm, dyMm);
                assert.ok(Math.abs(medido - esperado) < 1e-6,
                    `${plano} a ${rotation}°: ${esperado.toFixed(3)} mm medidos ` +
                    `como ${medido.toFixed(3)}`);
            }
        }
    }
});

test('canvasToImage e imageToCanvas son inversas también en el plano', () => {
    for (const v of casos()) {
        const c = celda(v);
        for (const [cx, cy] of [[10, 20], [v.cw / 3, v.ch / 7]]) {
            const p = c.canvasToImage(cx, cy);
            const q = c.imageToCanvas(p.x, p.y);
            assert.ok(Math.hypot(q.x - cx, q.y - cy) < 1e-6,
                `${JSON.stringify(v)}: (${cx},${cy}) volvió como (${q.x},${q.y})`);
        }
    }
});

/* ════════════════════════════════════════════════════════════
   La sonda
   ════════════════════════════════════════════════════════════ */

test('la sonda lee el vóxel que se está viendo', () => {
    /* Cada vóxel del volumen de prueba vale z·100 + y·10 + x, así que
       el número que devuelve la sonda dice de dónde salió.

       El coronal a fracción 0,5 mira la fila y = 3 de cada corte. */
    const v = { plano: 'coronal', rotation: 0, cw: 800, ch: 800,
                zoom: 1, panX: 0, panY: 0, fraccion: 0.5 };
    const c = celda(v);
    const g = c._geomMpr(v.cw, v.ch);

    const leer = (tx, ty) => {
        const p = c._texcoordACanvas(tx, ty, g);
        const hu = c.huEnCanvas(p.x, p.y);
        assert.notEqual(hu, null, `sin dato en (${tx}, ${ty})`);
        const crudo = hu + 1024;          // deshacer el RescaleIntercept
        return { x: crudo % 10, y: Math.floor(crudo / 10) % 10, z: Math.floor(crudo / 100) };
    };

    const izqArriba = leer(0.05, 0.95);
    const derAbajo  = leer(0.95, 0.05);

    assert.equal(izqArriba.y, Math.floor(0.5 * H), 'no está mirando la fila del plano');
    assert.ok(izqArriba.x < derAbajo.x,
        `la horizontal va al revés: ${izqArriba.x} vs ${derAbajo.x}`);
    /* Arriba es superior. Con la serie ascendente, superior es el
       último corte: el z de arriba tiene que ser el MAYOR. */
    assert.ok(izqArriba.z > derAbajo.z,
        `la vertical va al revés: arriba z=${izqArriba.z}, abajo z=${derAbajo.z}`);
});

test('la sonda aplica la pendiente y el intercepto del estudio', () => {
    /* Sin esto devolvería valores crudos, que no son unidades
       Hounsfield y no se distinguen de serlo a simple vista. */
    const v = { plano: 'coronal', rotation: 0, cw: 800, ch: 800,
                zoom: 1, panX: 0, panY: 0, fraccion: 0.5 };
    const c = celda(v);
    const g = c._geomMpr(v.cw, v.ch);
    const p = c._texcoordACanvas(0.5, 0.5, g);
    const hu = c.huEnCanvas(p.x, p.y);

    assert.ok(hu < 0, `con intercepto -1024 un valor pequeño sale negativo: ${hu}`);
    assert.ok(Number.isInteger(hu + 1024));
});

test('fuera del plano la sonda dice que no hay dato', () => {
    /* `null` y no cero: cero es una densidad válida —agua— y
       confundirlos pondría agua donde no hay nada. */
    const v = { plano: 'coronal', rotation: 0, cw: 800, ch: 800,
                zoom: 1, panX: 0, panY: 0, fraccion: 0.5 };
    const c = celda(v);
    const g = c._geomMpr(v.cw, v.ch);
    const fuera = c._texcoordACanvas(1.6, 0.5, g);
    assert.equal(c.huEnCanvas(fuera.x, fuera.y), null);
});

test('sin volumen no hay geometría, y no revienta', () => {
    const previo = MprVolume.getDims();
    MprVolume.clear();
    try {
        const c = celda({ plano: 'coronal', rotation: 0, cw: 800, ch: 800,
                          zoom: 1, panX: 0, panY: 0 });
        assert.equal(c._geomMpr(800, 800), null);
        assert.equal(c.huEnCanvas(400, 400), null);
        assert.equal(c.espaciadoDeMedicion(), null);
        /* Y el shader recibe la identidad, no una matriz con NaN: un
           NaN en el transform deja el plano en negro sin ningún error
           que mirar. */
        assert.ok([...c._buildMprTransform()].every(Number.isFinite));
    } finally {
        MprVolume.setSeries(SERIE);
        assert.deepEqual(MprVolume.getDims().depth, previo.depth);
    }
});

/* ════════════════════════════════════════════════════════════
   Dónde viven las mediciones de un plano

   La decisión, por escrito y comprobada: en su propio espacio,
   nunca en la lista de cortes axiales. De esa lista salen el
   bloque de ROI de la exportación y, de ahí, el NWU, el volumen
   por planimetría y el ABC/2. Una medida tomada sobre un coronal
   no pertenece a ningún corte y no puede entrar en esas cuentas.
   ════════════════════════════════════════════════════════════ */

function conPlano(plano, fraccion) {
    const v = { plano, rotation: 0, cw: 800, ch: 800,
                zoom: 1, panX: 0, panY: 0, fraccion };
    const c = celda(v);
    c.state.sliceIndex = 0;   // el que tendría de verdad: nunca se mueve
    return c;
}

test('una medición de plano NO entra en la lista de cortes axiales', () => {
    /* El invariante que protege las cifras del estudio. */
    MeasurementStore.init('prueba-planos');
    MeasurementStore._store.clear();
    MeasurementStore._planos.clear();

    MeasurementStore.add(0, { type: 'distance', distanceMm: 11 });
    conPlano('coronal', 0.5).guardarMedicion({ type: 'distance', distanceMm: 22 });

    const axiales = MeasurementStore.getAll();
    const dePlano = MeasurementStore.getTodasDePlano();

    assert.equal(axiales.length, 1, 'se coló una medición de plano entre las axiales');
    assert.equal(axiales[0].distanceMm, 11);
    assert.equal(dePlano.length, 1);
    assert.equal(dePlano[0].distanceMm, 22);
    assert.equal(MeasurementStore.get(0).length, 1,
        'la del coronal acabó en el corte 0, que es un corte de verdad');
});

test('se guarda con su plano, su índice, su espaciado y sus avisos', () => {
    MeasurementStore._planos.clear();
    const c = conPlano('coronal', 0.5);
    const m = c.guardarMedicion({ type: 'distance', distanceMm: 7 });

    assert.equal(m.plano, 'coronal');
    assert.equal(m.indice, c.indiceDePlano());
    assert.deepEqual([...m.espaciadoPlano], [SP_Z, SP_X]);
    assert.ok(Array.isArray(m.avisosEspaciado),
        'sin los avisos del volumen, nadie sabría si la vertical era de fiar');
});

test('el índice del plano es discreto: mover un pelo no esconde nada', () => {
    /* Si la clave fuera la fracción continua, deslizar el plano un
       milímetro dejaría las mediciones en un sitio al que no se puede
       volver. Un índice de vóxel es la misma imagen reconstruida. */
    const a = conPlano('coronal', 0.500).indiceDePlano();
    const b = conPlano('coronal', 0.5001).indiceDePlano();
    assert.equal(a, b);

    const lejos = conPlano('coronal', 0.9).indiceDePlano();
    assert.notEqual(a, lejos, 'dos planos distintos comparten clave');
});

test('coronal y sagital no comparten clave aunque coincida el índice', () => {
    MeasurementStore._planos.clear();
    conPlano('coronal', 0.5).guardarMedicion({ type: 'distance', distanceMm: 1 });
    conPlano('sagital', 0.5).guardarMedicion({ type: 'distance', distanceMm: 2 });

    const cor = conPlano('coronal', 0.5).medicionesAqui();
    const sag = conPlano('sagital', 0.5).medicionesAqui();
    assert.equal(cor.length, 1);
    assert.equal(sag.length, 1);
    assert.notEqual(cor[0].distanceMm, sag[0].distanceMm);
});

test('borrar y editar funcionan igual se haya medido donde se haya medido', () => {
    MeasurementStore._store.clear();
    MeasurementStore._planos.clear();
    const axial = MeasurementStore.add(0, { type: 'distance', distanceMm: 5 });
    const plano = conPlano('coronal', 0.5).guardarMedicion({ type: 'distance', distanceMm: 6 });

    assert.notEqual(axial.id, plano.id, 'los identificadores se repiten entre almacenes');

    assert.equal(MeasurementStore.update(plano.id, { distanceMm: 60 }), true);
    assert.equal(MeasurementStore.getTodasDePlano()[0].distanceMm, 60);

    assert.equal(MeasurementStore.delete(plano.id), true);
    assert.equal(MeasurementStore.getTodasDePlano().length, 0);
    assert.equal(MeasurementStore.getAll().length, 1, 'se llevó por delante la axial');
});

test('no se mezclan entre series', () => {
    /* Las de un caso no pueden aparecer en el siguiente: es el mismo
       fallo que tenía la confirmación de la línea media. */
    MeasurementStore._store.clear();
    MeasurementStore._planos.clear();

    conPlano('coronal', 0.5).guardarMedicion({ type: 'distance', distanceMm: 42 });
    MeasurementStore.saveForSeries('serie-A');

    MeasurementStore.loadForSeries('serie-B');
    assert.equal(MeasurementStore.getTodasDePlano().length, 0,
        'la medición del caso anterior sigue ahí');

    MeasurementStore.loadForSeries('serie-A');
    assert.equal(MeasurementStore.getTodasDePlano()[0].distanceMm, 42,
        'al volver al caso, su medición se perdió');
});

test('sobreviven a una recarga, como las axiales', () => {
    MeasurementStore._store.clear();
    MeasurementStore._planos.clear();
    conPlano('sagital', 0.25).guardarMedicion({ type: 'angle', angleDeg: 33 });

    /* Lo que `_persist` manda a IndexedDB, releído por `restore`. */
    const serializado = {};
    MeasurementStore._store.forEach((arr, k) => { serializado[k] = arr; });
    const planos = {};
    MeasurementStore._planos.forEach((arr, k) => { planos[k] = arr; });
    serializado['_planos'] = planos;

    MeasurementStore._planos.clear();
    MeasurementStore._store.clear();
    sandbox.Storage.loadMeasurements = () => Promise.resolve(serializado);

    return MeasurementStore.restore('prueba-planos').then(() => {
        const todas = MeasurementStore.getTodasDePlano();
        assert.equal(todas.length, 1);
        assert.equal(todas[0].angleDeg, 33);
        assert.equal(todas[0].plano, 'sagital');
        assert.equal(MeasurementStore.getAll().length, 0,
            'al releer acabaron entre las axiales');
    });
});
