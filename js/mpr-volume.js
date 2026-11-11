'use strict';

const MprVolume = {
    _series:   null,
    _dims:     null,
    _rawData:  null,       // Float32Array — Int16 como float, una vez en CPU
    _textures: new Map(),  // WebGLRenderingContext → { tex, version }
    _version:  0,          // incrementa en setSeries para invalidar texturas cacheadas
    avisoDeMemoria: null,  // por que no hay volumen, cuando no lo hay

    /* ── Preparar buffer CPU (sin GPU) ──────────────── */
    setSeries(series) {
        if (!series || series.length === 0) return false;
        this._series = series;

        const first = series[0];
        const W = first.cols, H = first.rows, D = series.length;

        /* ── Espaciado entre cortes ────────────────────────────
           Se delega en ResearchCore.sliceSpacing, que es el mismo
           calculo que usan el volumen por planimetria y la exportacion.

           Antes esto se calculaba aqui con los DOS PRIMEROS cortes y la
           componente Z en bruto, y eso se equivoca en tres casos que el
           equipo del hospital produce de verdad:

             · un hueco en la serie, o dos protocolos mezclados: el
               primer par no representa al resto;
             · el gantry inclinado: la distancia entre centros es la
               proyeccion sobre la NORMAL del corte, no la diferencia
               de Z;
             · cortes solapados: el espaciado real es menor que el
               SliceThickness.

           En los tres, el coronal y el sagital salian con proporciones
           falsas y nada lo decia. El MPR es solo de mirar —no mide— asi
           que esto no mueve ninguna cifra; pero una reconstruccion
           deformada si puede enganyar a un juicio visual.

           Los avisos viajan en `_dims` para que la vista pueda
           enseniarlos: calcularlos y callarlos no serviria de nada. */
        const sp = (typeof ResearchCore !== 'undefined')
            ? ResearchCore.sliceSpacing(series)
            : null;
        const spacingZ = (sp && sp.mean > 0 ? sp.mean : 0)
            || first.sliceThickness || 1;

        // PixelSpacing[0] = row spacing (Y direction), PixelSpacing[1] = col spacing (X direction)
        // Si ambos son 1.0 (fallback) y el volumen tiene resolución típica de CT (~512px),
        // el sagital quedaría 2.5× estirado. Intentar alternativas antes de usar 1.
        const ps = first.pixelSpacing;
        const rawSpX = ps?.[1] || ps?.[0] || 0;  // col spacing → X
        const rawSpY = ps?.[0] || ps?.[1] || 0;  // row spacing → Y
        // Si aún es 0 o 1 y el slice thickness da pista, usar estimación razonable
        const spacingX = rawSpX > 0.05 ? rawSpX : 1;
        const spacingY = rawSpY > 0.05 ? rawSpY : 1;

        if (spacingX === 1 && spacingY === 1) {
            console.warn('[MPR] PixelSpacing no encontrado en DICOM (x00280030). ' +
                'Usando 1mm — el sagital/coronal puede aparecer distorsionado. ' +
                'Verificá el tag x00280030 en el panel de metadata.');
        }

        // Detectar dirección de adquisición: si Z crece a lo largo de la serie
        // (inferior→superior) o decrece (superior→inferior).
        // Esto determina si up=[0,0,+1] o [0,0,-1] en coronal/sagital.
        const z0    = series[0].imagePosition?.[2]               ?? series[0].sliceLocation               ?? 0;
        const zLast = series[series.length - 1].imagePosition?.[2] ?? series[series.length - 1].sliceLocation ?? 0;
        const zAscending = series.length < 2 || zLast >= z0;

        this._dims = {
            width: W, height: H, depth: D,
            spacingX,
            spacingY,
            spacingZ,
            zAscending,
            /* De donde salio el espaciado y que hay que mirar con
               recelo. `source` distingue el caso bueno
               (ImagePositionPatient) de los dos de respaldo. */
            spacingZSource: sp?.source ?? 'sliceThickness',
            spacingZWarnings: sp?.warnings ?? [],
        };

        // Invalidar texturas GPU cacheadas de la serie anterior
        this._version++;

        /* El volumen entero en memoria, como Float32.

           Son W x H x D x 4 bytes: una serie de 512x512 y 40 cortes son
           42 MB, y una de 300 cortes, 315 MB. En un equipo de sobremesa
           eso se reserva sin pestanyear; en una tableta puede no haber.

           Antes esto iba sin red. Si la reserva fallaba, la excepcion
           subia hasta `_activateSeries` y mataba la activacion ENTERA
           de la serie — con lo que no era el MPR lo que se perdia, sino
           la tira de cortes y la posibilidad de avanzar. Perder la
           reconstruccion es un problema; perder el visor por culpa de
           la reconstruccion no tiene ninguna justificacion.

           Asi que si no cabe, se dice y se sigue sin MPR. */
        const mb = Math.round(W * H * D * 4 / (1024 * 1024));
        try {
            this._rawData = new Float32Array(W * H * D);
        } catch (e) {
            this._rawData = null;
            this._dims    = null;
            this.avisoDeMemoria =
                `No hay memoria para la reconstruccion MPR de esta serie ` +
                `(${W}x${H}x${D}, ${mb} MB). El visor funciona igual; ` +
                `el coronal y el sagital, no.`;
            console.warn('[MPR]', this.avisoDeMemoria, e);
            return false;
        }

        this.avisoDeMemoria = null;
        series.forEach((frame, z) => {
            const pd = frame.pixelData;
            const offset = z * W * H;
            for (let k = 0; k < W * H; k++) {
                this._rawData[offset + k] = pd[k];
            }
        });

        return true;
    },

    /* ── Subir R32F TEXTURE_3D para este contexto GL ── */
    buildForContext(gl) {
        if (!this._rawData || !this._dims) return false;

        const cached = this._textures.get(gl);
        // Si ya existe y es de la versión actual, no hay que re-subir
        if (cached && cached.version === this._version) return true;

        // Liberar textura anterior si existía
        if (cached) gl.deleteTexture(cached.tex);

        const { width, height, depth } = this._dims;

        // Habilitar filtrado lineal de float textures si está disponible
        gl.getExtension('OES_texture_float_linear');

        const tex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_3D, tex);
        gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);

        gl.texImage3D(
            gl.TEXTURE_3D, 0,
            gl.R32F,
            width, height, depth, 0,
            gl.RED, gl.FLOAT,
            this._rawData
        );

        gl.bindTexture(gl.TEXTURE_3D, null);
        this._textures.set(gl, { tex, version: this._version });
        return true;
    },

    clear() {
        // Liberar texturas GPU antes de soltar los datos CPU
        this._textures.forEach(({ tex }, gl) => { try { gl.deleteTexture(tex); } catch {} });
        this._textures.clear();
        this._rawData = null;
        this._dims    = null;
    },

    getTexture(gl)        { return this._textures.get(gl)?.tex || null; },
    isReadyForContext(gl) { return !!this._textures.get(gl) && !!this._dims; },
    isReady()             { return !!this._rawData && !!this._dims; },

    getDims()             { return this._dims; },

    /**
     * Valor CRUDO del voxel en coordenadas normalizadas [0,1].
     *
     * Vecino mas proximo, no interpolado, y es deliberado: una sonda
     * tiene que decir el valor de UN voxel del archivo. Interpolando
     * diria un promedio que no esta en ningun sitio del estudio, y en
     * una isquemia precoz —donde todo se juega en seis unidades
     * Hounsfield— ese promedio es justo lo que no se puede ensenyar.
     *
     * Devuelve `null` fuera del volumen, para distinguirlo de un cero
     * que si es un valor.
     */
    valorCrudoEn(nx, ny, nz) {
        if (!this._rawData || !this._dims) return null;
        const { width: W, height: H, depth: D } = this._dims;

        /* `floor(n * tamanyo)` y no `round(n * (tamanyo-1))`: es la
           convencion de texel, la misma con la que muestrea GL, y la
           que hace que el rango [0,1] abarque `tamanyo` voxeles
           enteros. Con la otra, el plano medido seria un voxel mas
           corto que el plano dibujado — un 0,2 % sobre 512 columnas,
           que en una medida de 50 mm son 0,1 mm de los que nadie
           sabria el origen. */
        const x = Math.floor(nx * W);
        const y = Math.floor(ny * H);
        const z = Math.floor(nz * D);
        if (x < 0 || x >= W || y < 0 || y >= H || z < 0 || z >= D) return null;

        return this._rawData[z * W * H + y * W + x];
    },

    getAxialPlane(sliceIdx) {
        const z = this._dims ? (sliceIdx + 0.5) / this._dims.depth : 0.5;
        return { origin: [0, 0, z], right: [1, 0, 0], up: [0, 1, 0] };
    },
    getCoronalPlane(yFraction = 0.5) {
        // Si Z crece inferior→superior: tc.y=1 → Z=1 = superior ✓ (up=+1, origin.z=0)
        // Si Z crece superior→inferior: tc.y=1 debe → Z=0 = superior ✓ (up=-1, origin.z=1)
        const asc = this._dims?.zAscending ?? true;
        return { origin: [0, yFraction, asc ? 0 : 1], right: [1, 0, 0], up: [0, 0, asc ? 1 : -1] };
    },
    getSagittalPlane(xFraction = 0.5) {
        const asc = this._dims?.zAscending ?? true;
        return { origin: [xFraction, 0, asc ? 0 : 1], right: [0, 1, 0], up: [0, 0, asc ? 1 : -1] };
    },
};
