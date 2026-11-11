'use strict';

/* ============================================================
   El espaciado entre cortes del MPR.

   El MPR no mide: ninguna cifra publicada sale de aqui. Lo que
   sale es la PROPORCION del coronal y del sagital, y una
   reconstruccion deformada puede enganyar a un juicio visual
   igual que una cifra mala enganya a un calculo.

   Antes, `MprVolume.setSeries` calculaba el espaciado con los dos
   primeros cortes y la componente Z en bruto. Estas pruebas fijan
   los tres casos en los que eso se equivoca — y los tres los
   produce el equipo del hospital:

     1. un hueco en la serie o dos protocolos mezclados;
     2. el gantry inclinado;
     3. cortes solapados.

   Se carga el codigo REAL en un contexto vm, con research-core.js
   delante, que es el orden en el que los carga index.html.
   ============================================================ */

const test   = require('node:test');
const assert = require('node:assert/strict');
const fs     = require('node:fs');
const path   = require('node:path');
const vm     = require('node:vm');

const ROOT = path.join(__dirname, '..');

function montar({ sinMemoria = false } = {}) {
    const sandbox = { console: { warn() {}, log() {}, error() {} }, setTimeout, clearTimeout };
    const ctx = vm.createContext(sandbox);
    for (const f of ['js/config.js', 'js/research-core.js', 'js/mpr-volume.js']) {
        vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), ctx, { filename: f });
    }
    if (sinMemoria) {
        /* Como falla de verdad una tableta: la reserva lanza. Se
           sustituye el constructor DESPUES de cargar el modulo, para
           que lo que falle sea la reserva del volumen y nada mas. */
        vm.runInContext(
            'Float32Array = function () { ' +
            'throw new RangeError("Array buffer allocation failed"); };', ctx);
    }
    return vm.runInContext('MprVolume', ctx);
}

const LADO = 4;

/** Un corte con la geometria que se quiera y pixeles a cero. */
function corte(imagePosition, extra = {}) {
    return {
        cols: LADO, rows: LADO,
        pixelData: new Int16Array(LADO * LADO),
        pixelSpacing: [0.5, 0.5],
        sliceThickness: 5,
        imageOrientation: [1, 0, 0, 0, 1, 0],
        sliceLocation: imagePosition[2],
        imagePosition,
        ...extra,
    };
}

test('una serie regular da el espaciado real y no avisa de nada', () => {
    /* Si avisara siempre, los avisos dejarian de leerse. */
    const MprVolume = montar();
    MprVolume.setSeries([0, 5, 10, 15].map(z => corte([0, 0, z])));
    const d = MprVolume.getDims();

    assert.equal(d.spacingZ, 5);
    assert.equal(d.spacingZSource, 'ImagePositionPatient');
    /* Se copia a un array del host: `deepEqual` estricto compara
       prototipos, y lo que sale del vm trae el suyo. */
    assert.deepEqual([...d.spacingZWarnings], []);
});

test('con un hueco NO se usa el primer par', () => {
    /* El fallo que se arreglo: con 0, 5, 30, 35 el primer par dice
       5 mm y el resto de la serie dice otra cosa. Construir el
       volumen entero con 5 aplasta el coronal a un sexto de su
       altura real. */
    const MprVolume = montar();
    MprVolume.setSeries([0, 5, 30, 35].map(z => corte([0, 0, z])));
    const d = MprVolume.getDims();

    assert.notEqual(d.spacingZ, 5, 'sigue usando el primer par');
    assert.ok(d.spacingZ > 10, `espaciado medio inesperado: ${d.spacingZ}`);
    assert.ok(d.spacingZWarnings.some(a => a.includes('equidistantes')),
        JSON.stringify(d.spacingZWarnings));
});

test('con el gantry inclinado se proyecta sobre la normal del corte', () => {
    /* Cortes separados 5 mm de verdad, con el gantry a 30 grados.
       La diferencia de Z entre centros es 5*cos(30) = 4,33 — y ese
       era el numero que se usaba, un 13 % corto. */
    const MprVolume = montar();
    const t = Math.PI / 6;
    const serie = [0, 1, 2, 3].map(k => corte(
        [0, -k * 5 * Math.sin(t), k * 5 * Math.cos(t)],
        { imageOrientation: [1, 0, 0, 0, Math.cos(t), Math.sin(t)] },
    ));
    MprVolume.setSeries(serie);
    const d = MprVolume.getDims();

    assert.ok(Math.abs(d.spacingZ - 5) < 1e-6,
        `deberia ser 5 mm, no la componente Z (4,33): ${d.spacingZ}`);
});

test('avisa de los cortes solapados', () => {
    /* Espaciado 2 mm con un haz de 5 mm: el volumen por planimetria
       se sobreestima, y el coronal sale estirado. */
    const MprVolume = montar();
    MprVolume.setSeries([0, 2, 4, 6].map(z => corte([0, 0, z])));
    const d = MprVolume.getDims();

    assert.equal(d.spacingZ, 2);
    assert.ok(d.spacingZWarnings.some(a => a.includes('solapados')),
        JSON.stringify(d.spacingZWarnings));
});

test('sin posiciones cae a SliceThickness y lo dice', () => {
    const MprVolume = montar();
    MprVolume.setSeries([0, 1, 2, 3].map(() => {
        const c = corte([0, 0, 0]);
        delete c.imagePosition;
        c.sliceLocation = null;
        return c;
    }));
    const d = MprVolume.getDims();

    assert.equal(d.spacingZ, 5, 'deberia caer al grosor del haz');
    assert.equal(d.spacingZSource, 'sliceThickness');
});

test('un solo corte no revienta ni da espaciado cero', () => {
    /* Un espaciado 0 haria una division por cero en el transform y
       dejaria el coronal en negro. */
    const MprVolume = montar();
    MprVolume.setSeries([corte([0, 0, 0])]);
    assert.ok(MprVolume.getDims().spacingZ > 0);
});

test('si el volumen no cabe en memoria, no se lleva la serie por delante', () => {
    /* Es el fallo que dejaba el visor inservible en la tableta: la
       reserva del volumen iba sin red, la excepcion subia hasta
       `_activateSeries` y mataba la activacion ENTERA — con lo que no
       se perdia el MPR, se perdia la tira de cortes y la posibilidad
       de avanzar.

       512x512x40 son 42 MB; 300 cortes, 315 MB. En un equipo de
       sobremesa eso se reserva sin pestanyear. */
    const MprVolume = montar({ sinMemoria: true });

    const ok = MprVolume.setSeries([0, 5, 10].map(z => corte([0, 0, z])));

    assert.equal(ok, false, 'deberia avisar de que no pudo, no lanzar');
    assert.equal(MprVolume.isReady(), false);
    assert.match(MprVolume.avisoDeMemoria, /memoria/i);
    assert.match(MprVolume.avisoDeMemoria, /MB/, 'el aviso tiene que decir cuanto hacia falta');
});

test('y cuando si cabe, no queda ningun aviso colgando', () => {
    /* Si el aviso sobreviviera a una serie que si cabe, la aplicacion
       diria que no hay MPR teniendolo. */
    const MprVolume = montar();
    assert.equal(MprVolume.setSeries([0, 5, 10].map(z => corte([0, 0, z]))), true);
    assert.equal(MprVolume.avisoDeMemoria, null);
});
