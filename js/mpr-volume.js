'use strict';

const MprVolume = {
    _series:   null,
    _dims:     null,
    _rawData:  null,       // Float32Array en UH, ya alineado para la GPU
    _textures: new Map(),  // WebGLRenderingContext → { tex, version }
    _version:  0,          // incrementa en setSeries para invalidar texturas cacheadas
    avisoDeMemoria: null,  // por que no hay volumen, cuando no lo hay

    /* ── Preparar buffer CPU (sin GPU) ──────────────── */
    setSeries(series) {
        this.clear();
        this.avisoDeMemoria = null;
        if (!series || series.length === 0) return false;
        this._series = series;

        const first = series[0];
        const W = first.cols, H = first.rows, D = series.length;

        // La proyección sobre la normal da el espaciado entre planos.
        // Las dimensiones se conservan para explicar por qué se bloqueó el MPR.
        const sp = ResearchCore.sliceSpacing(series);
        const spacingZ = (sp && sp.mean > 0 ? sp.mean : 0)
            || first.sliceThickness || 1;

        const [spacingY, spacingX] = first.pixelSpacing || [null, null];
        const { assumed, normal } = ResearchCore.sliceNormal(first.imageOrientation);
        // Este visor etiqueta los planos de una pila axial. No interpretar
        // una adquisición coronal o sagital como si fuese axial.
        const axial = !assumed && Math.abs(normal[2]) > Math.SQRT1_2 &&
            Math.abs(first.imageOrientation[0]) > Math.SQRT1_2 &&
            Math.abs(first.imageOrientation[4]) > Math.SQRT1_2;
        const invalid = D < 2 || !axial || sp.irregular || !(sp.min > 0) ||
            !spacingX || !spacingY || series.some(f => f.localizer || !f.imagePosition || f.cols !== W || f.rows !== H ||
                f.pixelSpacing?.[0] !== spacingY || f.pixelSpacing?.[1] !== spacingX ||
                first.imageOrientation.some((v, i) => v !== f.imageOrientation?.[i]));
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

        if (invalid) {
            this._dims.spacingZWarnings.push('MPR no disponible. Comprueba la orientación, las posiciones y la escala de la serie.');
            return false;
        }

        // Rejilla ortogonal centrada en el corte medio. Para cada origen real,
        // proyectar su desplazamiento sobre las dos direcciones en el plano.
        // No basta con ajustar el paso Z cuando hay inclinación del gantry.
        const reference = series[Math.floor(D / 2)].imagePosition;
        const axis = first.imageOrientation;
        const shifts = series.map(f => {
            const delta = f.imagePosition.map((v, i) => v - reference[i]);
            const along = start => delta.reduce((sum, v, i) => sum + v * axis[start+i], 0);
            return [along(0) / spacingX, along(3) / spacingY].map(v => Math.abs(v) < 1e-5 ? 0 : v);
        });
        this._dims.shifts = shifts;
        if (shifts.some(([x,y]) => x || y)) {
            this._dims.spacingZWarnings.push('Reconstrucción alineada por posición. Los bordes fuera del campo quedan recortados.');
        }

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
            const slope = frame.rescaleSlope ?? 1, intercept = frame.rescaleIntercept ?? 0;
            const offset = z * W * H;
            const [dx, dy] = shifts[z];
            if (!dx && !dy) {
                for (let k = 0; k < W*H; k++) this._rawData[offset+k] = pd[k]*slope + intercept;
                return;
            }
            // Interpolación solo para visualización. La sonda lee el original.
            for (let y = 0; y < H; y++) {
                const sy = y - dy, y0 = Math.floor(sy), fy = sy - y0;
                for (let x = 0; x < W; x++) {
                    const sx = x - dx, x0 = Math.floor(sx), fx = sx - x0;
                    const k = offset + y*W + x;
                    if (sx < 0 || sy < 0 || sx > W-1 || sy > H-1) {
                        this._rawData[k] = -1024;
                        continue;
                    }
                    const i = y0*W, j = Math.min(y0+1,H-1)*W, x1 = Math.min(x0+1,W-1);
                    const a = pd[i+x0]*(1-fx) + pd[i+x1]*fx;
                    const b = pd[j+x0]*(1-fx) + pd[j+x1]*fx;
                    this._rawData[k] = (a*(1-fy) + b*fy)*slope + intercept;
                }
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
        const filter = gl.getExtension('OES_texture_float_linear') ? gl.LINEAR : gl.NEAREST;

        const tex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_3D, tex);
        gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, filter);
        gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, filter);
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
        this._series = null;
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
        const z = Math.floor(nz * D);
        if (!(z >= 0 && z < D) || nx < 0 || ny < 0 || nx >= 1 || ny >= 1) return null;
        const [dx, dy] = this._dims.shifts[z];
        const x = Math.floor(nx * W - dx);
        const y = Math.floor(ny * H - dy);
        if (x < 0 || x >= W || y < 0 || y >= H || z < 0 || z >= D) return null;

        return this._series[z].pixelData[y * W + x];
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
