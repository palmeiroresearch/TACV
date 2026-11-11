'use strict';

/* ============================================================
   La imagen y sus mediciones tienen que estar en el mismo sitio.

   Esta es la juntura mas delicada del visor: el shader decide
   donde SE VE cada pixel y `canvasToImage` decide donde SE MIDE.
   Si se separan, la ROI se traza sobre un sitio y las cifras
   salen de otro — y no hay nada en pantalla que lo delate.

   Se separaban. `canvasToImage` calculaba `sxAbs` y `syAbs` y no
   los usaba: devolvia con la escala isotropa. Con imagen cuadrada
   las dos escalas valen lo mismo y no pasaba nada; con una imagen
   rectangular girada 90 o 270 grados, cientos de pixeles.

   Lo que se compara aqui NO es una reimplementacion: se llama al
   `_buildTransform` REAL de renderer-gl.js —el que arma la matriz
   que se sube a la GPU— y se evalua la cuenta del vertex shader,
   que son tres lineas copiadas de shaders.js.
   ============================================================ */

const test   = require('node:test');
const assert = require('node:assert/strict');
const fs     = require('node:fs');
const path   = require('node:path');
const vm     = require('node:vm');

const ROOT = path.join(__dirname, '..');

function cargar(archivo, nombre) {
    const ctx = vm.createContext({ console, Math, Float32Array, document: {}, window: {} });
    vm.runInContext(fs.readFileSync(path.join(ROOT, archivo), 'utf8'), ctx, { filename: archivo });
    /* `class X` crea un enlace lexico del script, no una propiedad del
       sandbox: hay que sacarlo evaluando su nombre. */
    return vm.runInContext(nombre, ctx);
}

const RendererGL = cargar('js/renderer-gl.js', 'RendererGL');
const Viewport   = cargar('js/viewport.js', 'Viewport');

/**
 * Un viewport de mentira: estas funciones solo miran esto.
 *
 * Hereda de `Viewport.prototype` —y no es un objeto suelto— porque
 * `canvasToImage` se apoya en `this._geom()`, que es justo lo que
 * garantiza que las dos conversiones usen la MISMA geometria.
 */
function vista(v) {
    return Object.assign(Object.create(Viewport.prototype), {
        state: {
            frame: { cols: v.cols, rows: v.rows },
            zoom: v.zoom, panX: v.panX, panY: v.panY,
            rotation: v.rotation, flipH: v.flipH, flipV: v.flipV,
        },
        glCanvas: { offsetWidth: v.cw, offsetHeight: v.ch, width: v.cw, height: v.ch },
    });
}

const aImagen = (v, cx, cy) =>
    Viewport.prototype.canvasToImage.call(vista(v), cx, cy);
const aCanvas = (v, ix, iy) =>
    Viewport.prototype.imageToCanvas.call(vista(v), ix, iy);

/**
 * Donde cae un pixel de canvas SEGUN EL SHADER.
 *
 * La matriz sale del `_buildTransform` real. Las tres lineas de
 * despues son el vertex shader de shaders.js, tal cual:
 *
 *     vec2 tc = a_position * 0.5 + 0.5;
 *     vec2 centered = tc - 0.5;
 *     vec2 transformed = (u_transform * vec3(centered, 1.0)).xy + 0.5;
 */
function segunElShader(v, cx, cy) {
    const M = RendererGL.prototype._buildTransform.call(
        { canvas: { width: v.cw, height: v.ch } },
        { cols: v.cols, rows: v.rows },
        { zoom: v.zoom, panX: v.panX, panY: v.panY,
          rotation: v.rotation, flipH: v.flipH, flipV: v.flipV },
    );

    // NDC del pixel de canvas. El eje Y del canvas crece hacia abajo.
    const ax = 2 * cx / v.cw - 1;
    const ay = 1 - 2 * cy / v.ch;
    const ex = ax * 0.5, ey = ay * 0.5;

    // uniformMatrix3fv con transpose=false: el array va por COLUMNAS.
    const u = M[0] * ex + M[3] * ey + M[6] + 0.5;
    const w = M[1] * ex + M[4] * ey + M[7] + 0.5;

    return { x: u * v.cols, y: w * v.rows };
}

/** Las combinaciones que importan, con y sin giro, cuadradas y no. */
function* casos() {
    for (const [cols, rows] of [[512, 512], [512, 256], [256, 512], [512, 37]]) {
        for (const rotation of [0, 90, 180, 270]) {
            for (const [flipH, flipV] of [[false, false], [true, false], [false, true]]) {
                for (const [cw, ch] of [[600, 900], [900, 600], [800, 800]]) {
                    yield { cols, rows, rotation, flipH, flipV, cw, ch,
                            zoom: 0.6, panX: -80, panY: 44 };
                }
            }
        }
    }
}

test('donde se mide es donde el shader dibuja', () => {
    /* El margen es 1e-3 px y no cero por una razon concreta: la matriz
       que viaja a la GPU es un `Float32Array`, asi que el shader
       trabaja con la precision de un float de 32 bits. Multiplicada por
       512 columnas, esa precision son unas milesimas de pixel. Exigir
       igualdad exacta seria exigir que el float32 no existiera; exigir
       1 px dejaria pasar un error de verdad.

       Se guarda el PEOR de todos los casos, no se corta en el primero:
       asi el mensaje dice cuanto se desvia como maximo, que es el
       numero que hay que mirar si esto cae algun dia. */
    let n = 0, peor = 0, dondePeor = null;
    for (const v of casos()) {
        for (const [cx, cy] of [[0, 0], [v.cw, v.ch], [v.cw / 2, v.ch / 2], [123, 456]]) {
            const mio = aImagen(v, cx, cy);
            const suyo = segunElShader(v, cx, cy);
            const d = Math.hypot(mio.x - suyo.x, mio.y - suyo.y);
            if (d > peor) { peor = d; dondePeor = { ...v, cx, cy }; }
            n++;
        }
    }
    assert.ok(n >= 400, `solo se probaron ${n} puntos`);
    assert.ok(peor < 1e-3,
        `el peor desvio fue ${peor.toExponential(2)} px en ${JSON.stringify(dondePeor)}`);
});

test('ida y vuelta: imageToCanvas deshace canvasToImage', () => {
    for (const v of casos()) {
        for (const [cx, cy] of [[10, 20], [v.cw - 5, 7], [v.cw / 3, v.ch / 7]]) {
            const img = aImagen(v, cx, cy);
            const otra = aCanvas(v, img.x, img.y);
            assert.ok(Math.hypot(otra.x - cx, otra.y - cy) < 1e-6,
                `${JSON.stringify(v)}: (${cx},${cy}) volvio como (${otra.x},${otra.y})`);
        }
    }
});

test('en imagen CUADRADA no se movio ni un pixel', () => {
    /* La comprobacion que autoriza el cambio. Todo lo medido hasta hoy
       son cortes axiales de 512x512, y para esos la formula vieja era
       correcta. Si el arreglo moviera algo aqui, moveria mediciones ya
       hechas — y eso no se hace sin decidirlo con las cifras delante.

       La formula vieja va escrita entera, no llamada: es la que habia
       en viewport.js antes del arreglo. */
    const vieja = (v, cx, cy) => {
        const is90 = (v.rotation === 90 || v.rotation === 270);
        const effW = is90 ? v.rows : v.cols;
        const effH = is90 ? v.cols : v.rows;
        const base = Math.min(v.cw / effW, v.ch / effH);
        const z    = v.zoom * base;
        const rot  = v.rotation * Math.PI / 180;
        const cos  = Math.cos(rot), sin = Math.sin(rot);
        const dx = cx - (v.cw / 2 + v.panX);
        const dy = cy - (v.ch / 2 + v.panY);
        const rdx =  cos * dx + sin * dy;
        const rdy = -sin * dx + cos * dy;
        return {
            x:  rdx / (z * (v.flipH ? -1 : 1)) + v.cols / 2,
            y: -rdy / (z * (v.flipV ? -1 : 1)) + v.rows / 2,
        };
    };

    for (const v of casos()) {
        if (v.cols !== v.rows) continue;
        for (const [cx, cy] of [[0, 0], [v.cw, v.ch], [321, 123]]) {
            const a = aImagen(v, cx, cy), b = vieja(v, cx, cy);
            assert.ok(Math.hypot(a.x - b.x, a.y - b.y) < 1e-9,
                `${JSON.stringify(v)}: la imagen cuadrada se movio`);
        }
    }
});

test('y en imagen RECTANGULAR girada, la formula vieja se iba cientos de pixeles', () => {
    /* La prueba de que el fallo existia de verdad y de cuanto valia.
       Si alguien revierte el arreglo, esta cae por el otro lado. */
    const v = { cols: 512, rows: 256, rotation: 90, flipH: true, flipV: false,
                cw: 600, ch: 900, zoom: 0.6, panX: -80, panY: 44 };
    const bueno = segunElShader(v, 0, 0);
    const malo = {
        x:  ((0 - (v.ch / 2 + v.panY)) * 1) / (v.zoom * Math.min(v.cw / v.rows, v.ch / v.cols) * -1)
            + v.cols / 2,
    };
    assert.ok(Math.abs(bueno.x - malo.x) > 100,
        `la desviacion era de ${Math.abs(bueno.x - malo.x).toFixed(1)} px`);
});
