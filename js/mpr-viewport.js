'use strict';

class MprViewport extends Viewport {
    constructor(cell, id, plane) {
        super(cell, id);
        this.mprPlane       = plane;
        this._mprProgram    = null;
        this._mprUniforms   = {};
        this._sliceFraction = 0.5;
        this._cineInterval  = null;
        this._cineDir       = 1;
        this._mprProjMode   = 0;   // 0=thin, 1=MIP, 2=MinIP, 3=Average
        this._mprSlabN      = 1;

        const labelRow = document.createElement('div');
        labelRow.className = 'viewport-label-row';

        const label = document.createElement('div');
        label.className   = 'viewport-label';
        label.textContent = { axial: 'Axial', coronal: 'Coronal', sagital: 'Sagital' }[plane] || plane;
        labelRow.appendChild(label);

        if (plane !== 'axial') {
            const cineBtn = document.createElement('button');
            cineBtn.className   = 'mpr-cine-btn';
            cineBtn.textContent = '▶';
            cineBtn.title       = 'Cine — recorrer plano';
            cineBtn.addEventListener('click', (e) => { e.stopPropagation(); this.toggleMprCine(); });
            labelRow.appendChild(cineBtn);
            this._cineBtnEl = cineBtn;

            // Modo MIP selector
            const modeSelect = document.createElement('select');
            modeSelect.className = 'mpr-mode-select';
            modeSelect.title = 'Modo de proyección';
            [['Thin', 0], ['MIP', 1], ['MinIP', 2], ['Avg', 3]].forEach(([label, val]) => {
                const opt = document.createElement('option');
                opt.value = val; opt.textContent = label;
                modeSelect.appendChild(opt);
            });
            modeSelect.addEventListener('change', (e) => {
                e.stopPropagation();
                this._mprProjMode = parseInt(e.target.value);
                this.render();
            });
            labelRow.appendChild(modeSelect);
            this._modeSelectEl = modeSelect;

            // Slab thickness slider (oculto cuando Thin)
            const slabLabel = document.createElement('span');
            slabLabel.className = 'mpr-slab-label';
            slabLabel.textContent = 'Slab: ';

            const slabInput = document.createElement('input');
            slabInput.type = 'range'; slabInput.min = 1; slabInput.max = 40; slabInput.value = 1;
            slabInput.className = 'mpr-slab-slider';
            slabInput.title = 'Grosor del slab (voxels)';
            slabInput.addEventListener('input', (e) => {
                e.stopPropagation();
                this._mprSlabN = parseInt(e.target.value);
                slabVal.textContent = e.target.value;
                this.render();
            });
            const slabVal = document.createElement('span');
            slabVal.className = 'mpr-slab-val'; slabVal.textContent = '1';

            const slabRow = document.createElement('div');
            slabRow.className = 'mpr-slab-row hidden';
            slabRow.appendChild(slabLabel);
            slabRow.appendChild(slabInput);
            slabRow.appendChild(slabVal);

            modeSelect.addEventListener('change', () => {
                slabRow.classList.toggle('hidden', this._mprProjMode === 0);
                if (this._mprProjMode === 0) { this._mprSlabN = 1; slabInput.value = 1; slabVal.textContent = '1'; }
            });

            cell.appendChild(slabRow);
            this._slabRowEl = slabRow;

            /* Aviso de espaciado poco fiable.

               Va en la etiqueta del plano y no en un toast: un toast se
               va solo, y la proporcion falsa sigue en pantalla todo el
               rato que dure el caso. El aviso tiene que estar donde
               esta la imagen que deforma. */
            const aviso = document.createElement('span');
            aviso.className = 'mpr-aviso hidden';
            aviso.textContent = String.fromCharCode(0x26A0);
            labelRow.appendChild(aviso);
            this._avisoEl = aviso;
        }

        cell.appendChild(labelRow);

        if (plane !== 'axial' && this.renderer) {
            this._initMprShader();
            this._initMprClickNav();
            // Sobreescribir el handler del padre: el shader MPR también necesita reinit
            this.renderer._onContextRestored = () => {
                this._initMprShader();
                this.render();
            };
        }
    }

    _initMprShader() {
        try {
            const gl = this.renderer.gl;
            this._mprProgram = Shaders.compile(gl, Shaders.VERT, Shaders.FRAG_MPR);
            const p = this._mprProgram;
            this._mprUniforms = {
                transform:   gl.getUniformLocation(p, 'u_transform'),
                volume:      gl.getUniformLocation(p, 'u_volume'),
                colormap:    gl.getUniformLocation(p, 'u_colormap'),
                slope:       gl.getUniformLocation(p, 'u_slope'),
                intercept:   gl.getUniformLocation(p, 'u_intercept'),
                wMin:        gl.getUniformLocation(p, 'u_wMin'),
                wMax:        gl.getUniformLocation(p, 'u_wMax'),
                invert:      gl.getUniformLocation(p, 'u_invert'),
                planeOrigin: gl.getUniformLocation(p, 'u_planeOrigin'),
                planeRight:  gl.getUniformLocation(p, 'u_planeRight'),
                planeUp:     gl.getUniformLocation(p, 'u_planeUp'),
                slabN:       gl.getUniformLocation(p, 'u_slabN'),
                projMode:    gl.getUniformLocation(p, 'u_projMode'),
                slabStep:    gl.getUniformLocation(p, 'u_slabStep'),
            };
        } catch (e) {
            console.error('MPR shader error:', e);
        }
    }

    /* ════════════════════════════════════════════════════════
       La geometria del plano reconstruido

       UNA sola, para el shader, para el clic y para las
       mediciones. Estaba en dos sitios —`_buildMprTransform` y
       `_navigateToClick` calculaban cada uno lo suyo— y se habian
       separado: con la VERTICAL AL REVES el uno del otro.

       Se veia asi: el coronal pinta lo superior arriba, pero
       pinchar arriba saltaba al corte inferior. Nadie lo nota
       mirando, porque los dos extremos de un craneo se parecen lo
       bastante como para que el salto parezca un descuadre del
       dedo. Es el mismo fallo que tenia el axial —dos sitios
       calculando lo mismo, uno mal— y la unica forma de que no
       vuelva es que haya un solo sitio.
       ════════════════════════════════════════════════════════ */

    /**
     * Escalas y giro del plano. `cw`/`ch` se pasan porque el shader
     * trabaja en pixeles de BUFFER y el raton en pixeles CSS, y cada
     * uno tiene que seguir usando los suyos.
     */
    _geomMpr(cw, ch) {
        const dims = MprVolume.getDims();
        if (!dims || !cw || !ch) return null;

        /* El tamanyo FISICO del plano, en milimetros. Es lo que hace
           que un sagital no salga estirado: el eje Z no mide lo mismo
           que el eje X. */
        const physW = this.mprPlane === 'coronal'
            ? dims.width  * dims.spacingX    // X → derecha-izquierda
            : dims.height * dims.spacingY;   // Y → anterior-posterior
        const physH = dims.depth * dims.spacingZ;

        const zoom = this.state.zoom ?? 1;
        const rotDeg = this.state.rotation ?? 0;
        const rot = rotDeg * Math.PI / 180;
        const is90 = (rotDeg === 90 || rotDeg === 270);

        /* Girado 90 o 270, el ancho FISICO del plano pasa a verse a lo
           alto de la pantalla, asi que el encaje se calcula cruzado.

           `base` son pixeles por milimetro, y es UNA sola para los dos
           ejes: eso es justo lo que hace que un cuadrado de 10 mm siga
           siendo un cuadrado despues de girar. Cada escala divide por
           SU tamanyo fisico —`sx` siempre por `physW`— y multiplica por
           el lado de pantalla sobre el que ese eje se dibuja, que es el
           que cambia al girar.

           Copiar aqui la rama de 90 grados del visor axial no habria
           valido: alli las dos escalas se cruzan ENTERAS, y con una
           imagen cuadrada eso da igual porque valen lo mismo. Un plano
           reconstruido no es cuadrado ni de lejos —220 mm de ancho
           contra 200 de alto, pero 512 voxeles contra 40— y cruzarlas
           enteras lo habria dejado estirado al girarlo. */
        const base = is90
            ? Math.min(ch / physW, cw / physH)
            : Math.min(cw / physW, ch / physH);
        const sx = (is90 ? ch : cw) / (base * physW * zoom);
        const sy = (is90 ? cw : ch) / (base * physH * zoom);

        return {
            cw, ch, physW, physH, sx, sy, dims,
            C: Math.cos(rot), S: Math.sin(rot),
            panX: this.state.panX ?? 0,
            panY: this.state.panY ?? 0,
        };
    }

    /**
     * De pixel de canvas a coordenada del plano, en [0,1].
     *
     * Es la cuenta del vertex shader hacia delante, no una inversa
     * escrita a mano — que es lo que permitio que las dos versiones
     * se separaran. El shader recibe
     *
     *     gx = cx/cw - 0,5        gy = 0,5 - cy/ch
     *
     * (la vertical del NDC crece hacia ARRIBA) y devuelve
     * `M·(gx,gy,1) + 0,5`.
     */
    _canvasATexcoord(cx, cy, g) {
        const gx = cx / g.cw - 0.5;
        const gy = 0.5 - cy / g.ch;

        /* El desplazamiento, en espacio de textura.

           La vertical lleva el signo CONTRARIO al del visor axial, y
           se deja asi a proposito: es como se comporta hoy, y
           unificarlo movería la imagen a quien este a mitad de un
           caso. Lo que si se arregla es que ahora gira con el resto. */
        const pX =  g.panX / g.cw;
        const pY = -g.panY / g.ch;

        const ex = gx - pX;
        const ey = gy - pY;

        return {
            x: g.sx * (g.C * ex - g.S * ey) + 0.5,
            y: g.sy * (g.S * ex + g.C * ey) + 0.5,
        };
    }

    /** La inversa exacta de la anterior. */
    _texcoordACanvas(tx, ty, g) {
        const u = (tx - 0.5) / g.sx;
        const v = (ty - 0.5) / g.sy;

        /* Deshacer el giro: es una rotacion, su inversa es la
           traspuesta. */
        const ex =  g.C * u + g.S * v;
        const ey = -g.S * u + g.C * v;

        const gx = ex + g.panX / g.cw;
        const gy = ey - g.panY / g.ch;

        return { x: (gx + 0.5) * g.cw, y: (0.5 - gy) * g.ch };
    }

    /* ── Transform con aspecto físico (mm) ──────────────────── */
    _buildMprTransform() {
        const identity = new Float32Array([1,0,0, 0,1,0, 0,0,1]);
        const rdr = this.renderer;
        const g = this._geomMpr(rdr.canvas.width  || rdr.canvas.offsetWidth,
                                rdr.canvas.height || rdr.canvas.offsetHeight);
        if (!g) return identity;

        /* La matriz se DERIVA de `_canvasATexcoord`, no se escribe
           aparte: las columnas salen de evaluar la misma cuenta en los
           vectores base. Asi no hay dos formulas que mantener a la vez
           —que es como se produjo el fallo de la vertical. */
        const pX =  g.panX / g.cw;
        const pY = -g.panY / g.ch;

        const m00 =  g.sx * g.C;          // dtcX/dgx
        const m01 = -g.sx * g.S;          // dtcX/dgy
        const m10 =  g.sy * g.S;          // dtcY/dgx
        const m11 =  g.sy * g.C;          // dtcY/dgy
        const tx  = -(m00 * pX + m01 * pY);
        const ty  = -(m10 * pX + m11 * pY);

        // mat3 column-major para GLSL
        return new Float32Array([
            m00, m10, 0,
            m01, m11, 0,
            tx,  ty,  1,
        ]);
    }

    /* ════════════════════════════════════════════════════════
       Medir sobre el plano reconstruido

       Las coordenadas son las del PLANO, en voxeles: para el
       coronal, columnas del volumen en la horizontal y cortes en
       la vertical. Asi `computeDistance` y `computeAngle` del
       almacen valen tal cual — solo cambia el espaciado que se
       les pasa, que aqui es anisotropo de verdad (0,43 mm en la
       horizontal contra 5 mm en la vertical) y por eso medir en
       pixeles aqui no habria dado nunca el numero correcto.
       ════════════════════════════════════════════════════════ */

    /** Tamanyo del plano en voxeles: [ancho, alto]. */
    _ladosDelPlano(dims) {
        return this.mprPlane === 'coronal'
            ? [dims.width,  dims.depth]
            : [dims.height, dims.depth];
    }

    /**
     * Milimetros por voxel del plano, en el orden del tag DICOM
     * PixelSpacing: [filas, columnas] = [vertical, horizontal].
     *
     * La vertical es SIEMPRE el espaciado entre cortes, que es el que
     * `ResearchCore.sliceSpacing` calcula proyectando sobre la normal.
     */
    espaciadoDeMedicion() {
        if (this.mprPlane === 'axial') return super.espaciadoDeMedicion();
        const dims = MprVolume.getDims();
        if (!dims) return null;
        return [dims.spacingZ,
                this.mprPlane === 'coronal' ? dims.spacingX : dims.spacingY];
    }

    /**
     * El indice del voxel FIJO del plano: la «posicion» del coronal o
     * del sagital dentro del volumen.
     *
     * Es el equivalente del indice de corte del axial, y por eso se usa
     * como clave de las mediciones. Entero y no la fraccion continua: si
     * la clave fuera la fraccion, mover un pelo el deslizador dejaria
     * las mediciones en un plano al que ya no se puede volver. Un
     * indice es la misma imagen reconstruida.
     */
    indiceDePlano() {
        const d = MprVolume.getDims();
        if (!d) return 0;
        // Coronal: el eje fijo es Y (filas). Sagital: X (columnas).
        const tam = this.mprPlane === 'coronal' ? d.height : d.width;
        return Math.min(tam - 1, Math.max(0, Math.floor(this._sliceFraction * tam)));
    }

    guardarMedicion(m) {
        if (this.mprPlane === 'axial') return super.guardarMedicion(m);

        /* La medicion se lleva consigo el espaciado con el que se
           midio Y los avisos del volumen.

           La vertical de un plano reconstruido ES la distancia entre
           cortes, y esa distancia puede venir de un gantry inclinado,
           de un hueco en la serie o de cortes solapados. Una distancia
           medida aqui arrastra esa incertidumbre; una medida dentro de
           un corte axial, no.

           Va en la medicion y no se consulta al exportar porque el
           volumen puede reconstruirse distinto despues: lo que vale es
           el estado en el que se tomo la cifra. */
        const d = MprVolume.getDims();
        return MeasurementStore.addEnPlano(this.mprPlane, this.indiceDePlano(), {
            ...m,
            espaciadoPlano: this.espaciadoDeMedicion(),
            avisosEspaciado: [...(d?.spacingZWarnings ?? [])],
        });
    }

    medicionesAqui() {
        if (this.mprPlane === 'axial') return super.medicionesAqui();
        return MeasurementStore.getDePlano(this.mprPlane, this.indiceDePlano());
    }

    canvasToImage(cx, cy) {
        if (this.mprPlane === 'axial') return super.canvasToImage(cx, cy);
        const g = this._geomMpr(this.glCanvas.offsetWidth  || this.glCanvas.width,
                                this.glCanvas.offsetHeight || this.glCanvas.height);
        if (!g) return { x: 0, y: 0 };
        const tc = this._canvasATexcoord(cx, cy, g);
        const [ancho, alto] = this._ladosDelPlano(g.dims);
        return { x: tc.x * ancho, y: tc.y * alto };
    }

    imageToCanvas(ix, iy) {
        if (this.mprPlane === 'axial') return super.imageToCanvas(ix, iy);
        const g = this._geomMpr(this.glCanvas.offsetWidth  || this.glCanvas.width,
                                this.glCanvas.offsetHeight || this.glCanvas.height);
        if (!g) return { x: 0, y: 0 };
        const [ancho, alto] = this._ladosDelPlano(g.dims);
        return this._texcoordACanvas(ix / ancho, iy / alto, g);
    }

    /**
     * Unidades Hounsfield bajo un punto del canvas.
     *
     * Sale del VOLUMEN, no de un frame 2D: el plano reconstruido no
     * existe como imagen en ningun sitio, se calcula al dibujarlo. El
     * punto del plano se lleva a coordenadas del volumen con la misma
     * ecuacion que usa el fragment shader —origen + x·derecha + y·arriba—
     * para que la cifra salga del voxel que se esta viendo.
     *
     * La sonda toma el vóxel original y los coeficientes de su corte.
     */
    huEnCanvas(cx, cy) {
        if (this.mprPlane === 'axial') return super.huEnCanvas(cx, cy);

        const g = this._geomMpr(this.glCanvas.offsetWidth  || this.glCanvas.width,
                                this.glCanvas.offsetHeight || this.glCanvas.height);
        if (!g) return null;

        const tc = this._canvasATexcoord(cx, cy, g);
        if (tc.x < 0 || tc.x > 1 || tc.y < 0 || tc.y > 1) return null;

        const plano = this._getPlaneData();
        if (!plano) return null;
        const n = [0, 1, 2].map(i =>
            plano.origin[i] + tc.x * plano.right[i] + tc.y * plano.up[i]);

        const crudo = MprVolume.valorCrudoEn(n[0], n[1], n[2]);
        if (crudo == null) return null;

        const ref = MprVolume._series[Math.floor(n[2] * MprVolume.getDims().depth)];
        if (ref?.rescaleSlopeMissing || ref?.rescaleInterceptMissing) return null;
        return crudo * (ref?.rescaleSlope ?? 1) + (ref?.rescaleIntercept ?? 0);
    }

    render() {
        if (this.mprPlane === 'axial') {
            super.render();
            return;
        }
        if (!this._mprProgram) return;

        // buildForContext verifica internamente si la textura está vigente (version)
        // y la re-sube si hay una serie nueva. Siempre llamarlo — es idempotente.
        if (!MprVolume.isReady() || !MprVolume.buildForContext(this.renderer.gl)) {
            this.clearFrame();
            this._refrescarAviso();
            return;
        }

        const gl  = this.renderer.gl;
        const rdr = this.renderer;

        rdr.resize();
        rdr.uploadColormap(this.state.colorMapId || 'grayscale');
        this._refrescarAviso();

        gl.useProgram(this._mprProgram);
        gl.bindVertexArray(rdr._vao);

        // TEXTURE_3D en slot 2
        gl.activeTexture(gl.TEXTURE2);
        gl.bindTexture(gl.TEXTURE_3D, MprVolume.getTexture(gl));
        gl.uniform1i(this._mprUniforms.volume, 2);

        // Color map en slot 1
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, rdr._texColormap);
        gl.uniform1i(this._mprUniforms.colormap, 1);

        // Windowing
        const ww  = this.state.windowWidth;
        const wc  = this.state.windowCenter;
        gl.uniform1f(this._mprUniforms.slope, 1);
        gl.uniform1f(this._mprUniforms.intercept, 0);
        gl.uniform1f(this._mprUniforms.wMin, wc - ww / 2);
        gl.uniform1f(this._mprUniforms.wMax, wc + ww / 2);
        gl.uniform1i(this._mprUniforms.invert, this.state.isInverted ? 1 : 0);

        // Transform con aspecto físico correcto
        gl.uniformMatrix3fv(this._mprUniforms.transform, false, this._buildMprTransform());

        // Plano de corte
        const plane = this._getPlaneData();
        gl.uniform3fv(this._mprUniforms.planeOrigin, plane.origin);
        gl.uniform3fv(this._mprUniforms.planeRight,  plane.right);
        gl.uniform3fv(this._mprUniforms.planeUp,     plane.up);

        // Thick MPR / MIP
        gl.uniform1i(this._mprUniforms.slabN,    this._mprSlabN);
        gl.uniform1i(this._mprUniforms.projMode, this._mprProjMode);
        gl.uniform3fv(this._mprUniforms.slabStep, this._computeSlabStep());

        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.drawArrays(gl.TRIANGLES, 0, 6);

        OverlayRenderer.render(this);
    }

    /**
     * Ensenya o esconde el aviso de espaciado entre cortes.
     *
     * Se llama desde `render()` y no desde el constructor porque las
     * dimensiones del volumen no existen hasta que hay serie cargada, y
     * la serie puede cambiar sin que la celda se vuelva a construir.
     */
    _refrescarAviso() {
        const el = this._avisoEl;
        if (!el) return;
        const d = MprVolume.getDims();
        const avisos = d?.spacingZWarnings ?? [];
        el.classList.toggle('hidden', avisos.length === 0);
        if (avisos.length) {
            el.title = 'La proporcion de esta reconstruccion puede no ser fiel:\n\n'
                + avisos.join('\n');
        }
    }

    setSliceFraction(f) {
        if (ToolState.activeViewport === this) ToolState.cancelInteraction();
        this._sliceFraction = Math.max(0.01, Math.min(0.99, f));
        this.render();
        if (typeof ViewportLayout !== 'undefined') {
            ViewportLayout.getAll().forEach(vp => { if (vp !== this) vp.render(); });
        }
    }

    /* ── Cine MPR ─────────────────────────────────────── */
    destroy() {
        this.stopMprCine();
        super.destroy();
    }

    startMprCine() {
        if (this._cineInterval || !MprVolume.isReady()) return;
        ToolState.cancelInteraction();
        if (this._cineBtnEl) { this._cineBtnEl.textContent = '⏸'; }
        this._cineInterval = setInterval(() => {
            this._sliceFraction += this._cineDir * 0.025;
            if (this._sliceFraction >= 0.99) { this._sliceFraction = 0.99; this._cineDir = -1; }
            if (this._sliceFraction <= 0.01) { this._sliceFraction = 0.01; this._cineDir =  1; }
            this.render();
            ViewportLayout.getAll().forEach(vp => { if (vp !== this) vp.render(); });
        }, 1000 / 12);
    }

    stopMprCine() {
        if (!this._cineInterval) return;
        clearInterval(this._cineInterval);
        this._cineInterval = null;
        if (this._cineBtnEl) { this._cineBtnEl.textContent = '▶'; }
    }

    toggleMprCine() { this._cineInterval ? this.stopMprCine() : this.startMprCine(); }

    /* ── Navegación por click (A5) ────────────────────── */
    _initMprClickNav() {
        let downX = 0, downY = 0;
        const gc = this.glCanvas;
        gc.addEventListener('mousedown', (e) => { if (e.button === 0) { downX = e.clientX; downY = e.clientY; } });
        gc.addEventListener('mouseup',   (e) => {
            if (e.button !== 0 || ToolState.activeTool !== TOOL_IDS.POINTER) return;
            if (Math.hypot(e.clientX - downX, e.clientY - downY) < 6) {
                this._navigateToClick(e.clientX, e.clientY);
            }
        });
    }

    _navigateToClick(clientX, clientY) {
        if (!MprVolume.isReady()) return;

        const g = this._geomMpr(this.glCanvas.offsetWidth  || this.glCanvas.width,
                                this.glCanvas.offsetHeight || this.glCanvas.height);
        if (!g) return;

        const rect = this.glCanvas.getBoundingClientRect();
        const tc = this._canvasATexcoord(clientX - rect.left, clientY - rect.top, g);

        /* La vertical del plano es la PROFUNDIDAD: lleva al corte axial.

           `tc.y = 1` es la parte de ARRIBA de la imagen, y arriba
           siempre es lo superior del craneo: con la serie ascendente
           el shader usa origen z=0 y up=+1, y con la descendente
           origen z=1 y up=-1. Por eso el indice se invierte en el
           segundo caso y no en el primero.

           Esto estaba al reves. `tc.y` se calculaba aqui con el signo
           contrario al del shader, asi que pinchar arriba —donde se ve
           lo superior— saltaba al corte inferior. */
        const zFrac = Math.max(0.01, Math.min(0.99, tc.y));
        const zAsc  = g.dims.zAscending ?? true;
        const series = SeriesPanel.getSeries();
        if (series.length > 0) {
            const frac = zAsc ? zFrac : (1 - zFrac);
            SeriesPanel.jumpTo(Math.round(frac * (series.length - 1)));
        }

        // La horizontal lleva al OTRO plano reconstruido.
        const xFrac      = Math.max(0.01, Math.min(0.99, tc.x));
        const otherPlane = this.mprPlane === 'coronal' ? 'sagital' : 'coronal';
        const otherVp    = ViewportLayout.getAll()
            .find(v => v instanceof MprViewport && v.mprPlane === otherPlane);
        if (otherVp) otherVp.setSliceFraction(xFrac);
    }

    _getPlaneData() {
        const f = this._sliceFraction;
        switch (this.mprPlane) {
            case 'coronal':  return MprVolume.getCoronalPlane(f);
            case 'sagital':  return MprVolume.getSagittalPlane(f);
            default:         return MprVolume.getAxialPlane(0);
        }
    }

    _computeSlabStep() {
        const dims = MprVolume.getDims();
        if (!dims) return new Float32Array([0, 0, 0]);
        // Normal direction in texture space (1 voxel step)
        if (this.mprPlane === 'coronal') {
            return new Float32Array([0, 1 / dims.height, 0]);
        } else {
            return new Float32Array([1 / dims.width, 0, 0]);
        }
    }
}
