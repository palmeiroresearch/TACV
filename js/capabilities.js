'use strict';

/* ============================================================
   Capabilities — Detección de dispositivo/navegador
   Se ejecuta INMEDIATAMENTE al cargar (antes que cualquier
   otro script). Define el objeto global Capabilities.
   No toca WebGL — solo userAgent + maxTouchPoints.

   Para lo que SI depende de la GPU esta `SoporteGL`, al final de
   este archivo: no se evalua al cargar, y no pregunta por el
   modelo del dispositivo sino por lo que la GPU hace.
   ============================================================ */

const Capabilities = (() => {
    const ua      = navigator.userAgent;

    // iOS: iPhone, iPod, iPad clásico, y iPad moderno (reporta MacIntel con touch)
    const isIOS    = /iPad|iPhone|iPod/.test(ua) ||
                     (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

    // Safari: no es Chrome ni Android
    const isSafari = /^((?!chrome|android).)*safari/i.test(ua);

    // Cualquier dispositivo táctil
    const isTouch  = navigator.maxTouchPoints > 0;

    // Teléfono: táctil y pantalla pequeña (< 600px en dimensión menor)
    const isMobile = isTouch && Math.min(screen.width, screen.height) < 600;

    // Tablet: táctil pero no phone-size
    const isTablet = isTouch && !isMobile;

    // Agregar clases al <html> para CSS targeting — antes de que el DOM se pinte
    if (isTouch)  document.documentElement.classList.add('is-touch');
    if (isIOS)    document.documentElement.classList.add('is-ios');
    if (isMobile) document.documentElement.classList.add('is-mobile');
    if (isTablet) document.documentElement.classList.add('is-tablet');

    return Object.freeze({ isIOS, isSafari, isTouch, isMobile, isTablet });
})();


/* ============================================================
   SoporteGL — lo que la GPU puede, MEDIDO.

   Los filtros de post-proceso estaban apagados en iOS por el
   modelo del dispositivo: `if (Capabilities.isIOS) return`.
   Cuando se escribio, Safari no sabia renderizar a una textura
   RGBA32F y la decision era correcta. Ya no lo es: un iPad
   moderno lo hace sin problema, y apagarlo por el nombre del
   aparato le quita una funcion que si tiene.

   Preguntar por el modelo del dispositivo era el problema, no la
   respuesta. Esto no pregunta quien eres: monta el mismo
   framebuffer que usan los filtros y mira si queda completo. Asi
   se enciende en el iPad que puede, se apaga en el que no, y
   tambien protege a un equipo de sobremesa viejo que hasta ahora
   no miraba nadie.

   El sondeo se hace UNA vez y se guarda: crea un contexto WebGL
   y los dispositivos tactiles admiten pocos a la vez, asi que se
   suelta en cuanto termina.
   ============================================================ */
const SoporteGL = {
    _filtros: null,
    _mpr: null,

    /** ¿Puede esta GPU con los filtros de post-proceso? */
    filtros() {
        if (this._filtros === null) this._filtros = this._probarFiltros();
        return this._filtros;
    },

    /** ¿Y con la reconstruccion MPR? */
    mpr() {
        if (this._mpr === null) this._mpr = this._probarMpr();
        return this._mpr;
    },

    _probarFiltros() {
        let gl = null;
        try {
            const lienzo = document.createElement('canvas');
            lienzo.width = lienzo.height = 2;
            gl = lienzo.getContext('webgl2',
                { antialias: false, depth: false, stencil: false });
            if (!gl) return false;

            /* Las dos extensiones que los filtros usan de verdad:
               una para RENDERIZAR a una textura de coma flotante y
               la otra para LEERLA con filtrado lineal. Sin la
               segunda la imagen sale negra, que es peor que no
               tener el boton. */
            if (!gl.getExtension('EXT_color_buffer_float')) return false;
            if (!gl.getExtension('OES_texture_float_linear')) return false;

            const tex = gl.createTexture();
            gl.bindTexture(gl.TEXTURE_2D, tex);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, 2, 2, 0,
                          gl.RGBA, gl.FLOAT, null);

            const fbo = gl.createFramebuffer();
            gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0,
                                    gl.TEXTURE_2D, tex, 0);
            const completo =
                gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;

            gl.deleteFramebuffer(fbo);
            gl.deleteTexture(tex);
            return completo;
        } catch {
            /* Un sondeo que falla es un «no puede». Nunca un error. */
            return false;
        } finally {
            try { gl?.getExtension('WEBGL_lose_context')?.loseContext(); }
            catch { /* el contexto se soltara solo */ }
        }
    },

    /**
     * El MPR pide cosas DISTINTAS que los filtros, y por eso es otro
     * sondeo y no el mismo.
     *
     * El MPR no RENDERIZA a coma flotante: sube el volumen entero como
     * una textura 3D de un canal y la muestrea. Asi que no necesita
     * `EXT_color_buffer_float`, y si necesita dos cosas que los
     * filtros no piden: `TEXTURE_3D` con formato R32F, y poder leerla
     * con filtrado LINEAL — que es lo que hace que un corte oblicuo no
     * salga a bloques.
     *
     * Pedir la union de las dos listas habria apagado el MPR en una
     * GPU que puede con el, o al reves. Son dos preguntas.
     */
    _probarMpr() {
        let gl = null;
        try {
            const lienzo = document.createElement('canvas');
            lienzo.width = lienzo.height = 2;
            gl = lienzo.getContext('webgl2',
                { antialias: false, depth: false, stencil: false });
            if (!gl) return false;
            if (!gl.getExtension('OES_texture_float_linear')) return false;

            const tex = gl.createTexture();
            gl.bindTexture(gl.TEXTURE_3D, tex);
            gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
            gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
            gl.texImage3D(gl.TEXTURE_3D, 0, gl.R32F, 2, 2, 2, 0,
                          gl.RED, gl.FLOAT, new Float32Array(8));

            /* Se mira el error de GL, no una excepcion: WebGL casi
               nunca lanza — deja el error puesto y sigue. Un formato
               que el driver no acepta se ve asi y de ninguna otra
               forma. */
            const ok = gl.getError() === gl.NO_ERROR;
            gl.deleteTexture(tex);
            return ok;
        } catch {
            return false;
        } finally {
            try { gl?.getExtension('WEBGL_lose_context')?.loseContext(); }
            catch { /* el contexto se soltara solo */ }
        }
    },
};
