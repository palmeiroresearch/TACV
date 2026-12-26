'use strict';

/* ============================================================
   Viewport — Maneja una celda de visualización CT
   Contiene: canvas WebGL (imagen) + canvas 2D (overlays)
   ============================================================ */

class Viewport {
    constructor(cell, id) {
        this.id   = id;
        this.cell = cell;

        // Canvas WebGL (imagen CT)
        this.glCanvas = document.createElement('canvas');
        this.glCanvas.className = 'gl-canvas';
        cell.appendChild(this.glCanvas);

        // Canvas TV (Total Variation — entre GL y overlay, oculto por defecto)
        this.tvCanvas = document.createElement('canvas');
        this.tvCanvas.className = 'tv-canvas hidden';
        this.tvCtx = this.tvCanvas.getContext('2d');
        cell.appendChild(this.tvCanvas);

        // Canvas 2D (overlays — encima del WebGL)
        this.overlayCanvas = document.createElement('canvas');
        this.overlayCanvas.className = 'overlay-canvas';
        this.overlayCtx = this.overlayCanvas.getContext('2d');
        cell.appendChild(this.overlayCanvas);

        // Motor WebGL2
        try {
            this.renderer = new RendererGL(this.glCanvas);
            this.renderer._onContextRestored = () => this.render();
        } catch (err) {
            cell.innerHTML = `<div style="color:red;padding:20px">WebGL2 no disponible: ${err.message}</div>`;
            return;
        }

        // Estado del viewport
        const preset = WINDOWING_PRESETS[DEFAULT_PRESET];
        this.state = {
            frame:         null,
            sliceIndex:    0,
            totalSlices:   0,

            // Windowing
            windowWidth:   preset.width,
            windowCenter:  preset.center,
            presetId:      DEFAULT_PRESET,

            // Transforms
            zoom:       1,
            panX:       0,
            panY:       0,
            flipH:      false,
            flipV:      true,   // Convención radiológica: anterior (ojos) arriba = fila 0 abajo en GL
            rotation:   0,

            // Opciones de visualización
            isInverted:          false,
            isSuperResEnabled:   false,
            isMultiWindowEnabled: false,
            multiWindowStrength:  0.85,
            anonymized:          MetadataPanel.hidden,
            colorMapId:          'grayscale',

            // Filtros de post-procesamiento
            bicubicEnabled:    false,
            usmEnabled:        false,
            usmStrength:       1.0,
            usmRadius:         1.5,
            usmThreshold:      0.01,
            bilateralEnabled:  false,
            bilateralSigmaS:   2.0,
            bilateralSigmaR:   0.1,
            anisoEnabled:      false,
            anisoIterations:   10,
            anisoK:            0.1,
            anisoLambda:       0.2,
            anisoFunc:         0,
            claheEnabled:      false,
            claheClipLimit:    2.0,
            claheStrength:     0.7,
            claheTileSize:     64,
            retinexEnabled:    false,
            retinexGain:       0.5,
            retinexOffset:     0.5,
            retinexSigmaS:     15,
            retinexSigmaM:     60,
            retinexSigmaL:     120,

            // Orientación (para overlays)

            // Tool state
            activeTool:      null,
            mousePos:        null,
            liveMeasurement: null,

            // A/B Comparator
            abMode:   false,
            abSplitX: 0.5,

            // Total Variation denoising (CPU worker, Chambolle 2004)
            tvEnabled:    false,
            tvLambda:     0.12,
            tvIterations: 50,
        };

        this._tvWorker        = null;
        this._tvBusy          = false;
        this._tvDenoisedPixels = null;

        this._resizeObs = new ResizeObserver(() => this.render());
        this._resizeObs.observe(cell);
        this._bindEvents();
    }

    /* ── Cargar un DicomFrame ──────────────────────────── */
    loadFrame(frame, sliceIndex, totalSlices) {
        if (this._tvBusy && frame !== this.state.frame) {
            this._tvWorker?.terminate();
            this._tvWorker = null;
        }
        // Limpiar cache TV al cambiar de frame
        this._tvDenoisedPixels = null;
        this._tvBusy = false;
        this.state.frame       = frame;
        this.state.sliceIndex  = sliceIndex ?? this.state.sliceIndex;
        this.state.totalSlices = totalSlices ?? this.state.totalSlices;
        this.render();
        this._updateStatusBar();
        // El overlay del detector se genera por corte: hay que pedir el nuevo.
        // Aquí y no en cada ruta de navegación, que son varias.
        if (typeof Detector !== 'undefined' && this === ViewportLayout.getActive()) {
            Detector.onSliceChanged();
        }
    }

    /* ── Render principal ──────────────────────────────── */
    render() {
        if (!this.renderer) return;

        // Si TV está activo y hay pixels denoised, renderizar con ellos (mismo pipeline: transforms, colormap)
        const renderFrame = (this.state.tvEnabled && this._tvDenoisedPixels && this.state.frame)
            ? { ...this.state.frame, pixelData: this._tvDenoisedPixels,
                sopInstanceUID: this.state.frame.sopInstanceUID + '_tv' }
            : this.state.frame;

        this.renderer.render(renderFrame, this.state);

        // A/B mode: render clean (no-filter) version to secondary canvas
        if (this.state.abMode) {
            this._ensureAbRenderer();
            if (this._abRenderer) {
                const clean = {
                    ...this.state,
                    bicubicEnabled: false, usmEnabled: false, bilateralEnabled: false,
                    anisoEnabled: false, claheEnabled: false, retinexEnabled: false,
                    isSuperResEnabled: false,
                };
                this._abRenderer.render(this.state.frame, clean);
            }
        }

        OverlayRenderer.render(this);
        if (typeof HistogramPanel !== 'undefined' && this === ViewportLayout.getActive()) {
            HistogramPanel.redraw();
        }
        if (typeof Loupe !== 'undefined' && Loupe.isActive(this)) Loupe.refresh(this);

        // TV denoising: lanzar worker si está activo y no hay resultado para el frame actual
        if (this.state.tvEnabled && this.state.frame && !this._tvBusy && !this._tvDenoisedPixels) {
            this._triggerTV();
        }
    }

    /* ── Total Variation denoising ────────────────────────── */
    // Opera sobre frame.pixelData (HU raw) → resultado en el pipeline normal de rendering
    _triggerTV() {
        const frame = this.state.frame;
        if (!frame?.pixelData) return;

        if (!this._tvWorker) {
            this._tvWorker = new Worker('js/tv-worker.js');
            this._tvWorker.onmessage = (e) => {
                this._tvBusy = false;
                if (!this.state.tvEnabled || !this.state.frame || this._tvFrame !== this.state.frame) return;
                const { result, width, height } = e.data;

                // Convertir float [0,1] de vuelta a raw Int16 (inverso del windowing)
                const f = this.state.frame;
                const wc  = this.state.windowCenter ?? f.windowCenter;
                const ww  = this.state.windowWidth  ?? f.windowWidth;
                const wMin = wc - ww / 2, wMax = wc + ww / 2;
                const wide = f.pixelData instanceof Uint16Array;
                const denoised = wide ? new Uint16Array(width * height) : new Int16Array(width * height);
                for (let i = 0; i < width * height; i++) {
                    const hu  = result[i] * (wMax - wMin) + wMin;
                    const raw = (hu - f.rescaleIntercept) / f.rescaleSlope;
                    denoised[i] = Math.max(wide ? 0 : -32768, Math.min(wide ? 65535 : 32767, Math.round(raw)));
                }
                this._tvDenoisedPixels = denoised;

                // Re-render con los pixels denoised (mismo pipeline: transforms, colormap, etc.)
                const tvFrame = { ...f, pixelData: denoised, sopInstanceUID: f.sopInstanceUID + '_tv' };
                this.renderer.render(tvFrame, this.state);
                OverlayRenderer.render(this);
            };
        }

        this._tvFrame = frame;
        this._tvBusy = true;

        // Convertir HU a [0,1] usando la ventana actual
        const wc = this.state.windowCenter ?? frame.windowCenter;
        const ww = this.state.windowWidth  ?? frame.windowWidth;
        const wMin = wc - ww / 2, wMax = wc + ww / 2;
        const N = frame.rows * frame.cols;
        const float32 = new Float32Array(N);
        for (let i = 0; i < N; i++) {
            const hu = frame.pixelData[i] * frame.rescaleSlope + frame.rescaleIntercept;
            float32[i] = Math.min(1, Math.max(0, (hu - wMin) / (wMax - wMin)));
        }

        this._tvWorker.postMessage(
            { float32Data: float32, width: frame.cols, height: frame.rows,
              lambda: this.state.tvLambda ?? 0.12, iterations: this.state.tvIterations ?? 50 },
            [float32.buffer]
        );
    }

    /* ── Guarda de modo investigación ──────────────────────
       Un único punto de control: si el modo está activo, ningún
       procesamiento que genere o altere valores de píxel puede
       encenderse, ni desde la toolbar ni desde el panel de filtros
       ni restaurando el estado de una serie visitada antes.
       La ventana/nivel no pasa por aquí: sigue libre. */
    _blockedByResearch(key) {
        if (typeof ResearchMode === 'undefined' || !ResearchMode.isActive()) return false;
        if (!RESEARCH_BLOCKED_FILTERS.includes(key)) return false;
        if (typeof UI !== 'undefined') {
            UI.showToast('Modo investigación activo: el procesamiento está bloqueado para ' +
                         'preservar los valores originales', 'warning', 3500);
        }
        return true;
    }

    toggleTV() {
        if (this._blockedByResearch('tvEnabled')) return;
        this.state.tvEnabled = !this.state.tvEnabled;
        document.getElementById('btnTV')?.classList.toggle('on', this.state.tvEnabled);
        if (!this.state.tvEnabled) {
            this._tvBusy = false;
            this._tvDenoisedPixels = null;
        }
        this.render();
    }

    _ensureAbRenderer() {
        const w = this.glCanvas.offsetWidth  || this.glCanvas.width;
        const h = this.glCanvas.offsetHeight || this.glCanvas.height;
        if (this._abCanvas && this._abCanvas.width === w && this._abCanvas.height === h) return;
        try {
            if (!this._abCanvas) this._abCanvas = document.createElement('canvas');
            this._abCanvas.width  = w;
            this._abCanvas.height = h;
            this._abRenderer = new RendererGL(this._abCanvas);
        } catch (e) { this._abRenderer = null; }
    }

    toggleAbMode() {
        this.state.abMode = !this.state.abMode;
        document.getElementById('btnAbMode')?.classList.toggle('on', this.state.abMode);
        this.render();
    }

    /* ── Fit to window ─────────────────────────────────── */
    fitToWindow() {
        this.state.zoom = 1;
        this.state.panX = 0;
        this.state.panY = 0;
    }

    /* ── Zoom centrado en un punto del canvas ──────────── */
    zoomAt(cx, cy, factor) {
        const newZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, this.state.zoom * factor));
        if (newZoom === this.state.zoom) return;
        const scale  = newZoom / this.state.zoom;
        const cw = this.glCanvas.offsetWidth  || this.glCanvas.width;
        const ch = this.glCanvas.offsetHeight || this.glCanvas.height;
        // Mantiene fijo el píxel bajo el cursor.
        // Derivado de: texcoord_cursor = constante antes/después del zoom.
        // panX: texcoord.x = (cx-cw/2-panX)/(b·iw·z) → panX_new = scale·panX - (scale-1)·(cx-cw/2)
        // panY: texcoord.y = (cy-ch/2-panY)/(b·ih·z) → panY_new = scale·panY + (scale-1)·(ch/2-cy)
        this.state.panX = scale * this.state.panX - (scale - 1) * (cx - cw / 2);
        this.state.panY = scale * this.state.panY + (scale - 1) * (ch / 2 - cy);
        this.state.zoom = newZoom;
        document.getElementById('statusZoom').textContent = `Zoom: ${Math.round(newZoom * 100)}%`;
    }

    /* ── Auto W/L desde histograma del slice ────────────── */
    autoWindow() {
        const f = this.state.frame;
        if (!f?.pixelData) return;
        const slope     = f.rescaleSlope     ?? 1;
        const intercept = f.rescaleIntercept ?? -1024;
        const pd = f.pixelData;
        const n  = pd.length;

        // Histograma rápido (O(n)) en lugar de sort (O(n log n))
        const BINS = 4096, rawMin = -32768;
        const hist  = new Uint32Array(BINS);
        const scale = (BINS - 1) / 65535;
        for (let i = 0; i < n; i++) hist[Math.round((pd[i] - rawMin) * scale)]++;

        const p005 = n * 0.005, p995 = n * 0.995;
        let cum = 0, lo = rawMin, hi = 32767;
        let foundLo = false;
        for (let b = 0; b < BINS; b++) {
            cum += hist[b];
            if (!foundLo && cum >= p005) { lo = rawMin + b / scale; foundLo = true; }
            if (cum >= p995) { hi = rawMin + b / scale; break; }
        }

        this.state.windowCenter = ((lo + hi) / 2) * slope + intercept;
        this.state.windowWidth  = Math.max(1, (hi - lo) * slope);
        const sel = document.getElementById('presetSelect');
        if (sel) sel.value = '';    // ningún preset activo tras auto
        this._updateStatusBar();
        this.render();
    }

    /* ── Preset de ventana ─────────────────────────────── */
    applyPreset(presetId) {
        const p = WINDOWING_PRESETS[presetId];
        if (!p) return;
        this.state.presetId    = presetId;
        this.state.windowWidth  = p.width;
        this.state.windowCenter = p.center;
        const sel = document.getElementById('presetSelect');
        if (sel) sel.value = presetId;
        Storage.setSetting('activePreset', presetId);
        this._updateStatusBar();
        this.render();
    }

    /* ── Flip / Rotate ─────────────────────────────────── */
    flipH()  { this.state.flipH = !this.state.flipH; this.render(); }
    flipV()  { this.state.flipV = !this.state.flipV; this.render(); }
    rotateCW()  { this.state.rotation = (this.state.rotation + 90) % 360; this.render(); }
    rotateCCW() { this.state.rotation = ((this.state.rotation - 90) + 360) % 360; this.render(); }
    toggleInvert() {
        this.state.isInverted = !this.state.isInverted;
        document.getElementById('btnInvert').classList.toggle('on', this.state.isInverted);
        this.render();
    }

    toggleSuperRes() {
        if (this._blockedByResearch('isSuperResEnabled')) return;
        this.state.isSuperResEnabled = !this.state.isSuperResEnabled;
        document.getElementById('btnSuperRes')?.classList.toggle('on', this.state.isSuperResEnabled);
        this.render();
    }

    toggleMultiWindow() {
        this.state.isMultiWindowEnabled = !this.state.isMultiWindowEnabled;
        document.getElementById('btnMultiWindow')?.classList.toggle('on', this.state.isMultiWindowEnabled);
        this.render();
    }

    toggleAnonymize() {
        MetadataPanel.togglePrivacy();
    }

    // Setter genérico para cualquier campo de filtro
    setFilter(key, value) {
        // Solo se bloquea ENCENDER: apagar un filtro siempre está permitido
        if (value && this._blockedByResearch(key)) return;
        this.state[key] = value;
        this.render();
    }

    toggleFilter(key, btnId) {
        if (!this.state[key] && this._blockedByResearch(key)) return;
        this.state[key] = !this.state[key];
        if (btnId) document.getElementById(btnId)?.classList.toggle('on', this.state[key]);
        this.render();
    }

    /* ── Conversión canvas ↔ imagen ─────────────────────── */
    // Estas funciones deben ser el INVERSO exacto de _buildTransform en renderer-gl.js.
    // El invariante: imageToCanvas(canvasToImage(p)) === p para todo p visible.

    /**
     * La geometria que comparten las dos conversiones.
     *
     * Es la MISMA que arma `RendererGL._buildTransform` para el shader,
     * y vive en un solo sitio a proposito: cuando lo que se ve y lo que
     * se mide se calculan por separado, se separan.
     *
     * Eso es justo lo que pasaba antes aqui. `canvasToImage` calculaba
     * `sxAbs` y `syAbs` —el intercambio de escalas que el shader aplica
     * a 90 y 270 grados— y LUEGO NO LOS USABA: devolvia con la escala
     * isotropa. Con la imagen cuadrada da igual, porque las dos escalas
     * valen lo mismo; con una imagen rectangular girada, la imagen y
     * sus mediciones se separaban cientos de pixeles.
     *
     * No se alcanzaba todavia —lo unico rotable era el axial, y un
     * corte axial es 512x512— pero era una trampa puesta para el dia
     * que el MPR, que si es rectangular, pudiera rotarse o medirse.
     */
    _geom() {
        const f    = this.state.frame;
        const cw   = this.glCanvas.offsetWidth  || this.glCanvas.width;
        const ch   = this.glCanvas.offsetHeight || this.glCanvas.height;
        const iw   = f.cols, ih = f.rows;
        const zoom = this.state.zoom ?? 1;
        const panX = this.state.panX ?? 0;
        const panY = this.state.panY ?? 0;

        const rotDeg = this.state.rotation ?? 0;
        const rot    = rotDeg * Math.PI / 180;
        const is90   = (rotDeg === 90 || rotDeg === 270);

        /* A 90 y 270 las dimensiones efectivas de pantalla se invierten:
           la X de la textura se ve en el eje Y de la pantalla. */
        const base = Math.min(cw / (is90 ? ih : iw), ch / (is90 ? iw : ih));

        const sxAbs = is90 ? ch / (base * ih * zoom) : cw / (base * iw * zoom);
        const syAbs = is90 ? cw / (base * iw * zoom) : ch / (base * ih * zoom);

        const C = Math.cos(rot), S = Math.sin(rot);
        const fxSign = this.state.flipH ? -1 : 1;
        const fySign = this.state.flipV ? -1 : 1;

        /* El pan, en espacio de textura. Copiado de `_buildTransform`. */
        const tx = -fxSign * sxAbs * (C * panX / cw + S * panY / ch);
        const ty =  fySign * syAbs * (C * panY / ch - S * panX / cw);

        return { cw, ch, iw, ih, sxAbs, syAbs, fxSign, fySign, C, S, tx, ty };
    }

    /**
     * De pixel de pantalla a pixel de imagen.
     *
     * No es una inversa escrita a mano: es la MISMA cuenta que hace el
     * vertex shader, hacia delante. El shader, para un pixel de canvas,
     * calcula
     *
     *     ndc      = (2*cx/cw - 1 , 1 - 2*cy/ch)
     *     centrado = ndc * 0,5
     *     texcoord = M * vec3(centrado, 1) + 0,5
     *
     * y muestrea ahi. Aqui se evalua eso y se multiplica por las
     * dimensiones de la imagen. Escribirla como evaluacion y no como
     * inversa quita la unica forma que tenia de desviarse del shader.
     */
    canvasToImage(cx, cy) {
        if (!this.state.frame) return { x: 0, y: 0 };
        const g = this._geom();

        const ex = cx / g.cw - 0.5;
        const ey = 0.5 - cy / g.ch;   // el canvas crece hacia abajo; la textura, hacia arriba

        const u = g.sxAbs * g.fxSign * (g.C * ex - g.S * ey) + g.tx + 0.5;
        const v = g.syAbs * g.fySign * (g.S * ex + g.C * ey) + g.ty + 0.5;

        return { x: u * g.iw, y: v * g.ih };
    }

    /**
     * De pixel de imagen a pixel de pantalla.
     *
     * La inversa exacta de la anterior: se deshace la escala, se
     * deshace el giro —que es una rotacion, asi que su inversa es la
     * traspuesta— y se vuelve a pixeles de canvas.
     */
    imageToCanvas(ix, iy) {
        if (!this.state.frame) return { x: 0, y: 0 };
        const g = this._geom();

        const P = (ix / g.iw - 0.5 - g.tx) / (g.sxAbs * g.fxSign);
        const Q = (iy / g.ih - 0.5 - g.ty) / (g.syAbs * g.fySign);

        const ex =  g.C * P + g.S * Q;
        const ey = -g.S * P + g.C * Q;

        return { x: (ex + 0.5) * g.cw, y: (0.5 - ey) * g.ch };
    }

    /**
     * Guarda una medicion donde corresponda a ESTE viewport.
     *
     * El axial la guarda por indice de corte. Un plano reconstruido no
     * tiene indice de corte y la guarda en su propio espacio — ver
     * `MprViewport`. La herramienta no tiene por que saber cual es.
     */
    hasCurrentImage() {
        const {frame, sliceIndex} = this.state;
        return !!frame && SeriesPanel.getSeries()[sliceIndex] === frame;
    }

    guardarMedicion(m) {
        if (!this.hasCurrentImage()) return;
        return MeasurementStore.add(this.state.sliceIndex, m);
    }

    /** Las mediciones que se ven en este viewport. */
    medicionesAqui() {
        return this.hasCurrentImage() ? MeasurementStore.get(this.state.sliceIndex) : [];
    }

    /** Que medicion de ESTE viewport cae bajo un punto de la imagen. */
    hitTestAqui(ix, iy, radio = 8) {
        return MeasurementStore.hitTestEn(this.medicionesAqui(), ix, iy, radio);
    }

    /**
     * Milimetros por pixel, en el orden del tag DICOM PixelSpacing:
     * [filas, columnas] = [vertical, horizontal].
     *
     * Lo pregunta el viewport y no se lee `state.frame` directamente
     * porque un plano reconstruido no tiene frame: su espaciado sale
     * del volumen, y la vertical es la distancia entre cortes. Ver la
     * version de `MprViewport`.
     */
    espaciadoDeMedicion() {
        return this.state.frame?.pixelSpacing ?? null;
    }

    /**
     * Unidades Hounsfield bajo un punto del canvas.
     *
     * Vive en el viewport y no en la herramienta porque cada tipo de
     * viewport lee de un sitio distinto: el axial de un frame 2D, el
     * MPR del volumen. La herramienta solo pregunta.
     *
     * `null` si ahi no hay dato — fuera de la imagen, o sin serie.
     */
    huEnCanvas(cx, cy) {
        const f = this.state.frame;
        if (!f || f.rescaleSlopeMissing || f.rescaleInterceptMissing) return null;
        const p = this.canvasToImage(cx, cy);
        const x = Math.floor(p.x), y = Math.floor(p.y);
        if (x < 0 || x >= f.cols || y < 0 || y >= f.rows) return null;
        return f.pixelData[y * f.cols + x] * f.rescaleSlope + f.rescaleIntercept;
    }

    /* ── Bindings de eventos ─────────────────────────── */
    _bindEvents() {
        // Los overlayCanvas no capturan eventos (pointer-events: none en CSS)
        // El glCanvas captura todo
        const gc = this.glCanvas;
        gc.addEventListener('mousedown',   (e) => ToolState.onMouseDown(this, e));
        gc.addEventListener('mousemove',   (e) => ToolState.onMouseMove(this, e));
        gc.addEventListener('mouseup',     (e) => ToolState.onMouseUp(this, e));
        gc.addEventListener('mouseleave',  ()  => ToolState.onMouseLeave(this));
        gc.addEventListener('wheel',       (e) => ToolState.onWheel(this, e), { passive: false });
        gc.addEventListener('contextmenu', (e) => ToolState.onContextMenu(e));
        // La activación ocurre solo en mousedown, no en hover (ver onMouseDown).

        // A/B divider drag
        let abDragging = false;
        gc.addEventListener('mousedown', (e) => {
            if (!this.state.abMode || e.button !== 0) return;
            const splitX = Math.round((this.state.abSplitX ?? 0.5) * gc.offsetWidth);
            if (Math.abs(e.offsetX - splitX) < 10) { abDragging = true; e.stopImmediatePropagation(); }
        }, true);
        gc.addEventListener('mousemove', (e) => {
            if (!abDragging) return;
            this.state.abSplitX = Math.max(0.05, Math.min(0.95, e.offsetX / gc.offsetWidth));
            OverlayRenderer.render(this);
            e.stopImmediatePropagation();
        }, true);
        window.addEventListener('mouseup', () => { abDragging = false; });

        // Touch multi-gesture: single-finger = tool drag, two-finger = pinch-zoom + pan
        const _tprev = {};   // { touchId: {x, y} } — posición previa de cada dedo

        gc.addEventListener('touchstart', (e) => {
            const rect = gc.getBoundingClientRect();
            [...e.changedTouches].forEach(t => {
                _tprev[t.identifier] = { x: t.clientX - rect.left, y: t.clientY - rect.top };
            });
            if (e.touches.length === 1) {
                const t = e.touches[0];
                ToolState.onMouseDown(this, { clientX: t.clientX, clientY: t.clientY, button: 0 });
            } else if (e.touches.length >= 2) {
                ToolState.onMouseLeave(this);   // cancelar drag single-touch activo
            }
        }, { passive: true });

        gc.addEventListener('touchmove', (e) => {
            e.preventDefault();
            const rect = gc.getBoundingClientRect();

            if (e.touches.length === 1) {
                const t = e.touches[0];
                ToolState.onMouseMove(this, { clientX: t.clientX, clientY: t.clientY, button: 0 });
                _tprev[t.identifier] = { x: t.clientX - rect.left, y: t.clientY - rect.top };
            } else if (e.touches.length >= 2) {
                const t0 = e.touches[0], t1 = e.touches[1];
                const cur0 = { x: t0.clientX - rect.left, y: t0.clientY - rect.top };
                const cur1 = { x: t1.clientX - rect.left, y: t1.clientY - rect.top };
                const prv0 = _tprev[t0.identifier] || cur0;
                const prv1 = _tprev[t1.identifier] || cur1;

                // Pinch: ratio de distancias → zoom
                const prevDist = Math.hypot(prv1.x - prv0.x, prv1.y - prv0.y);
                const curDist  = Math.hypot(cur1.x - cur0.x, cur1.y - cur0.y);
                if (prevDist > 8) {
                    const cx = (prv0.x + prv1.x) / 2;
                    const cy = (prv0.y + prv1.y) / 2;
                    this.zoomAt(cx, cy, curDist / prevDist);
                }

                // Traslación del punto medio → pan
                const prevMX = (prv0.x + prv1.x) / 2, prevMY = (prv0.y + prv1.y) / 2;
                const curMX  = (cur0.x + cur1.x) / 2, curMY  = (cur0.y + cur1.y) / 2;
                this.state.panX += curMX - prevMX;
                this.state.panY += curMY - prevMY;

                _tprev[t0.identifier] = cur0;
                _tprev[t1.identifier] = cur1;
                this.render();
            }
        }, { passive: false });

        gc.addEventListener('touchend', (e) => {
            [...e.changedTouches].forEach(t => delete _tprev[t.identifier]);
            if (e.touches.length === 0) {
                const t = e.changedTouches[0];
                ToolState.onMouseUp(this, { clientX: t.clientX, clientY: t.clientY, button: 0 });
            }
        }, { passive: true });

        gc.addEventListener('touchcancel', (e) => {
            [...e.changedTouches].forEach(t => delete _tprev[t.identifier]);
            ToolState.onMouseLeave(this);
        }, { passive: true });
    }

    _updateStatusBar() {
        const s = this.state;
        document.getElementById('statusSlice').textContent =
            `Slice: ${s.sliceIndex + 1} / ${s.totalSlices || 1}`;
        document.getElementById('statusWL').textContent =
            `W: ${Math.round(s.windowWidth)} L: ${Math.round(s.windowCenter)}`;
        document.getElementById('statusZoom').textContent =
            `Zoom: ${Math.round((s.zoom || 1) * 100)}%`;
    }

    /* ── Capturar imagen como blob (GL + overlay compuesto) ── */
    async captureBlob(type = 'image/png', quality = 0.95) {
        const w = this.glCanvas.width;
        const h = this.glCanvas.height;
        const out = document.createElement('canvas');
        out.width  = w;
        out.height = h;
        const ctx = out.getContext('2d');
        ctx.drawImage(this.glCanvas, 0, 0);
        if (this.overlayCanvas?.width === w && this.overlayCanvas?.height === h) {
            ctx.drawImage(this.overlayCanvas, 0, 0);
        }
        return new Promise(resolve => out.toBlob(resolve, type, quality));
    }

    clearFrame() {
        this.iaCanvas?.remove();
        this.iaCanvas = null;
        this._tvWorker?.terminate();
        this._tvWorker = null;
        this._tvDenoisedPixels = null;
        if (this.renderer) this.renderer._currentFrameId = null;
        this._tvFrame = null;
        this.state.frame       = null;
        this.state.sliceIndex  = 0;
        this.state.totalSlices = 0;
        this._tvBusy = false;
        this.tvCtx?.clearRect(0, 0, this.tvCanvas.width, this.tvCanvas.height);
        if (this._abRenderer?.gl) {
            this._abRenderer._currentFrameId = null;
            const gl = this._abRenderer.gl;
            gl.clear(gl.COLOR_BUFFER_BIT);
        }
        if (this.renderer?.gl) {
            const gl = this.renderer.gl;
            gl.clear(gl.COLOR_BUFFER_BIT);
        }
        if (this.overlayCtx) {
            this.overlayCtx.clearRect(0, 0, this.overlayCanvas.width, this.overlayCanvas.height);
        }
    }

    destroy() {
        this._tvWorker?.terminate();
        this._resizeObs.disconnect();
        this.renderer?.destroy();
    }
}
