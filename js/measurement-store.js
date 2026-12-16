'use strict';

/* ============================================================
   MeasurementStore — CRUD de mediciones por slice
   Coordenadas guardadas en espacio imagen (px imagen),
   no en canvas. El render convierte al vuelo vía imageToCanvas.
   ============================================================ */

const MeasurementStore = {
    _store: new Map(),  // sliceIndex → Measurement[]
    _notes: new Map(),  // sliceIndex → { text, updatedAt }
    _nextId: 1,
    _sessionId: null,
    _seriesCache: new Map(), // seriesUid → { data, nextId, notes, planos }

    /* ════════════════════════════════════════════════════════
       Las mediciones sobre un PLANO RECONSTRUIDO van aparte

       `clave de plano` → Measurement[], donde la clave es el
       plano y el indice del voxel fijo: "coronal@247".

       Por que no van en `_store` con las demas:

       1. `_store` se indexa por CORTE AXIAL, y un plano coronal
          no tiene corte: los cruza todos. Meterlas ahi obligaria
          a inventarle un indice, y el unico disponible es el 0 —
          que es un corte de verdad, con su anatomia y sus
          mediciones.

       2. No son la misma clase de medida. La vertical de un
          coronal ES el espaciado entre cortes, que puede venir
          de un primer par que miente, de un gantry inclinado o
          de cortes solapados. Una distancia medida ahi arrastra
          esa incertidumbre; una medida dentro de un corte axial,
          no. Mezclarlas borraria la diferencia justo donde
          importa.

       3. Todo el modelo de investigacion —NWU, volumen por
          planimetria, ABC/2— lee del bloque de ROI axiales. Si
          una ROI coronal pudiera aparecer ahi, entraria en esas
          cuentas sin que nadie lo decidiera.

       No se pierden: salen en la exportacion, en su propio
       bloque y con sus propias columnas. Visibles, y nunca
       confundibles con una ROI axial.
       ════════════════════════════════════════════════════════ */
    _planos: new Map(),

    /** La clave de un plano: su nombre y el indice del voxel fijo. */
    clavePlano(plano, indice) {
        return `${plano}@${indice}`;
    },

    init(sessionId) {
        this._sessionId = sessionId || ('session_' + Date.now());
    },

    /* ── CRUD ─────────────────────────────────────────── */
    add(sliceIndex, measurement) {
        const m = {
            ...measurement,
            id:         this._nextId++,
            sliceIndex,
            createdAt:  Date.now(),
            selected:   false,
        };
        if (!this._store.has(sliceIndex)) this._store.set(sliceIndex, []);
        this._store.get(sliceIndex).push(m);
        this._persist();
        return m;
    },

    get(sliceIndex) {
        return this._store.get(sliceIndex) || [];
    },

    /* ── Mediciones de un plano reconstruido ───────────── */

    addEnPlano(plano, indice, measurement) {
        const clave = this.clavePlano(plano, indice);
        const m = {
            ...measurement,
            id:        this._nextId++,
            plano, indice, clavePlano: clave,
            createdAt: Date.now(),
            selected:  false,
        };
        if (!this._planos.has(clave)) this._planos.set(clave, []);
        this._planos.get(clave).push(m);
        this._persist();
        return m;
    },

    getDePlano(plano, indice) {
        return this._planos.get(this.clavePlano(plano, indice)) || [];
    },

    getTodasDePlano() {
        const all = [];
        this._planos.forEach(arr => all.push(...arr));
        return all.sort((a, b) => a.createdAt - b.createdAt);
    },

    /** Los dos almacenes, para lo que vale igual en ambos. */
    _todosLosArrays() {
        return [...this._store.values(), ...this._planos.values()];
    },

    getAll() {
        const all = [];
        this._store.forEach(arr => all.push(...arr));
        return all;
    },

    update(id, fields) {
        /* Los dos almacenes: los identificadores son unicos entre
           ambos —salen del mismo contador— asi que borrar y editar
           funcionan igual se haya medido donde se haya medido. */
        for (const arr of this._todosLosArrays()) {
            const m = arr.find(x => x.id === id);
            if (m) { Object.assign(m, fields); this._persist(); return true; }
        }
        return false;
    },

    delete(id) {
        for (const mapa of [this._store, this._planos]) {
            for (const [key, arr] of mapa) {
                const idx = arr.findIndex(x => x.id === id);
                if (idx !== -1) {
                    arr.splice(idx, 1);
                    if (arr.length === 0) mapa.delete(key);
                    this._persist();
                    return true;
                }
            }
        }
        return false;
    },

    clearSlice(sliceIndex) {
        this._store.delete(sliceIndex);
        this._persist();
    },

    clearAll() {
        this._planos.clear();
        this._store.clear();
        this._notes.clear();
        this._persist();
    },

    selectOnly(id) {
        for (const [, arr] of this._store) {
            arr.forEach(m => m.selected = (m.id === id));
        }
    },

    deselectAll() {
        for (const [, arr] of this._store) {
            arr.forEach(m => m.selected = false);
        }
    },

    /* ── Notas clínicas por slice ─────────────────────── */
    setNote(sliceIndex, text) {
        if (!text?.trim()) { this._notes.delete(sliceIndex); }
        else { this._notes.set(sliceIndex, { text: text.trim(), updatedAt: Date.now() }); }
        this._persist();
    },

    getNote(sliceIndex)  { return this._notes.get(sliceIndex) ?? null; },
    hasNote(sliceIndex)  { return this._notes.has(sliceIndex) && !!this._notes.get(sliceIndex).text; },
    getAllNotes()         {
        return [...this._notes.entries()]
            .sort((a, b) => a[0] - b[0])
            .map(([sliceIndex, n]) => ({ sliceIndex, ...n }));
    },

    /* ── Geometría / estadísticas ──────────────────────── */
    computeDistance(p1, p2, pixelSpacing) {
        if (pixelSpacing === null) return null;
        const [rs, cs] = pixelSpacing || [1, 1];
        const dx = (p2.x - p1.x) * cs;
        const dy = (p2.y - p1.y) * rs;
        return Math.sqrt(dx * dx + dy * dy);
    },

    /**
     * Angulo en el vertice, en grados.
     *
     * Se mide en espacio METRICO, igual que la distancia: antes se
     * median los dos brazos en pixeles, y un pixel no cuadrado deforma
     * el angulo. Con PixelSpacing isotropico —0,4297 x 0,4297 en el
     * equipo del hospital— el resultado es el mismo que antes; con
     * filas y columnas distintas, el de antes no era el angulo del
     * paciente.
     *
     * `pixelSpacing` es el tag DICOM tal cual: [filas, columnas] =
     * [y, x]. Sin el se asume cuadrado, que es lo unico que se puede
     * suponer sin inventar.
     */
    computeAngle(p1, vertex, p2, pixelSpacing) {
        const [rs, cs] = pixelSpacing || [1, 1];
        const a1 = Math.atan2((p1.y - vertex.y) * rs, (p1.x - vertex.x) * cs);
        const a2 = Math.atan2((p2.y - vertex.y) * rs, (p2.x - vertex.x) * cs);
        let deg = Math.abs(a1 - a2) * 180 / Math.PI;
        if (deg > 180) deg = 360 - deg;
        return deg;
    },

    /* ── Estadísticas de ROI ───────────────────────────────────
       Todas las ROI —elipse, rectángulo, libre y las de NWU— pasan
       por ResearchCore.maskStats: un único sitio donde se convierte
       a UH, se excluye padding y se aplican umbrales.

       Las estadísticas se guardan con PRECISIÓN COMPLETA. El redondeo
       es responsabilidad de quien las muestra (ver _fmtHU en
       overlay-renderer y measurements-panel): una media redondeada a
       entero introduce hasta 1,5 puntos porcentuales de error en la NWU.
       ───────────────────────────────────────────────────────── */

    /**
     * Opciones derivadas del frame que afectan a la medición:
     * padding fuera del FOV y, opcionalmente, umbrales de UH.
     */
    _measureOpts(frame, opts = {}) {
        return {
            padding:           frame?.pixelPaddingValue ?? null,
            paddingRangeLimit: frame?.pixelPaddingRangeLimit ?? null,
            huMin:             opts.huMin ?? null,
            huMax:             opts.huMax ?? null,
        };
    },

    /** Añade el alias `area` que usan los sitios de visualización existentes. */
    _withAreaAlias(st) {
        return { ...st, area: st.areaMm2 };
    },

    computeEllipseStats(pixelData, rows, cols, ellipse, pixelSpacing, slope, intercept, opts = {}) {
        const { cx, cy, rx, ry } = ellipse;
        const st = ResearchCore.maskStats({
            pixelData, rows, cols, slope, intercept, pixelSpacing,
            padding: opts.padding ?? null,
            paddingRangeLimit: opts.paddingRangeLimit ?? null,
            huMin: opts.huMin ?? null,
            huMax: opts.huMax ?? null,
            bbox: { x0: cx - rx, y0: cy - ry, x1: cx + rx, y1: cy + ry },
            // Mismo criterio de pertenencia que antes: índice entero de píxel,
            // para no alterar qué píxeles entraban en la ROI.
            inside: (x, y) => {
                const nx = (x - cx) / rx, ny = (y - cy) / ry;
                return nx * nx + ny * ny <= 1;
            },
        });
        return this._withAreaAlias(st);
    },

    computeRectStats(pixelData, rows, cols, rect, pixelSpacing, slope, intercept, opts = {}) {
        const { x1, y1, x2, y2 } = rect;
        const st = ResearchCore.maskStats({
            pixelData, rows, cols, slope, intercept, pixelSpacing,
            padding: opts.padding ?? null,
            paddingRangeLimit: opts.paddingRangeLimit ?? null,
            huMin: opts.huMin ?? null,
            huMax: opts.huMax ?? null,
            bbox: { x0: Math.min(x1, x2), y0: Math.min(y1, y2),
                    x1: Math.max(x1, x2), y1: Math.max(y1, y2) },
            inside: () => true,
        });
        return this._withAreaAlias(st);
    },

    computeFreehandStats(pixelData, rows, cols, points, pixelSpacing, slope, intercept, opts = {}) {
        const st = ResearchCore.maskStats({
            pixelData, rows, cols, slope, intercept, pixelSpacing,
            padding: opts.padding ?? null,
            paddingRangeLimit: opts.paddingRangeLimit ?? null,
            huMin: opts.huMin ?? null,
            huMax: opts.huMax ?? null,
            bbox: ResearchCore.polygonBounds(points),
            inside: (x, y) => ResearchCore.pointInPolygon(x + 0.5, y + 0.5, points),
        });
        return this._withAreaAlias(st);
    },

    /**
     * Estadísticas de una ROI poligonal de NWU: mismo rasterizador, con
     * los umbrales de exclusión del estudio.
     */
    computeNwuRoiStats(frame, points, threshold = {}) {
        if (!frame?.pixelData || !points?.length) return null;
        const st = ResearchCore.maskStats({
            pixelData: frame.pixelData, rows: frame.rows, cols: frame.cols,
            slope: frame.rescaleSlope, intercept: frame.rescaleIntercept,
            pixelSpacing: frame.pixelSpacing,
            ...this._measureOpts(frame, threshold),
            bbox: ResearchCore.polygonBounds(points),
            inside: (x, y) => ResearchCore.pointInPolygon(x + 0.5, y + 0.5, points),
        });
        return this._withAreaAlias(st);
    },

    /** Conserva el nombre antiguo para no romper llamadas externas. */
    _pointInPolygon(x, y, pts) {
        return ResearchCore.pointInPolygon(x, y, pts);
    },

    /* ── Hit test — click cerca de una medición ──────── */
    hitTest(sliceIndex, imageX, imageY, radius = 8) {
        return this.hitTestEn(this.get(sliceIndex), imageX, imageY, radius);
    },

    /** El mismo test, sobre una lista cualquiera: sirve para un plano. */
    hitTestEn(items, imageX, imageY, radius = 8) {
        for (let i = items.length - 1; i >= 0; i--) {
            const m = items[i];
            if (this._isNear(m, imageX, imageY, radius)) return m;
        }
        return null;
    },

    _isNear(m, x, y, r) {
        const near = (p) => p && Math.hypot(p.x - x, p.y - y) <= r;
        switch (m.type) {
            case 'distance':  return near(m.p1) || near(m.p2);
            case 'angle':     return near(m.p1) || near(m.vertex) || near(m.p2);
            case 'ellipse':   return Math.abs(x - m.cx) <= m.rx + r && Math.abs(y - m.cy) <= m.ry + r;
            case 'rectangle': return x >= Math.min(m.x1,m.x2)-r && x <= Math.max(m.x1,m.x2)+r &&
                                     y >= Math.min(m.y1,m.y2)-r && y <= Math.max(m.y1,m.y2)+r;
            case 'arrow':     return near(m.tail) || near(m.head);
            case 'text':      return near(m.pos);
            case 'cobb':      return (m.line1 && (near(m.line1.p1) || near(m.line1.p2))) ||
                                     (m.line2 && (near(m.line2.p1) || near(m.line2.p2)));
            case 'freehand':  return m.points?.some(p => Math.hypot(p.x - x, p.y - y) <= r * 2);
            case 'midline':   return near(m.anterior) || near(m.posterior);
            case 'abc_axis':  return near(m.p1) || near(m.p2);
            case 'aspects_probe': return near(m.seed) ||
                                     (m.points && ResearchCore.pointInPolygon(x, y, m.points));
            case 'septum':    return near(m.pos);
            case 'nwu_roi':   // dentro del polígono o justo sobre su contorno.
                              // Radio ajustado (no r·2 como en 'freehand'): un
                              // polígono de 180 puntos con margen holgado roba
                              // clics a la línea media y al septum cercanos.
                              return (m.points && ResearchCore.pointInPolygon(x, y, m.points)) ||
                                     m.points?.some(p => Math.hypot(p.x - x, p.y - y) <= r);
            default:          return false;
        }
    },

    /* ── Volumetría por planimetría ────────────────────────
       El espaciado entre cortes se calcula proyectando
       ImagePositionPatient sobre la normal del corte, no con
       SliceThickness: SliceThickness es el grosor del haz, no la
       distancia entre centros, y difieren en cuanto hay huecos o
       solapamiento. Devuelve avisos cuando los cortes no son
       equidistantes o se solapan.
       ───────────────────────────────────────────────────── */
    computeVolume(measurements, frames) {
        if (!measurements?.length) return null;

        // Área encerrada por la ROI (no la de los píxeles que pasaron el
        // umbral): el volumen de la lesión es su extensión geométrica.
        const rois = measurements.map(m => ({
            sliceIndex: m.sliceIndex,
            areaMm2: m.stats?.areaTotalMm2 ?? m.stats?.areaMm2 ?? m.stats?.area ?? 0,
        }));

        const v = ResearchCore.planimetricVolume(rois, frames);
        if (!v) return null;
        // `sliceCount` se mantiene por compatibilidad con el panel existente
        return { ...v, sliceCount: v.sliceCount };
    },

    /* ── Línea media por corte ─────────────────────────────
       Se guarda como una medición de tipo 'midline', así hereda
       la persistencia IDB, la caché por serie y el borrado.
       Solo puede haber una por corte: definir una nueva reemplaza
       la anterior.
       ───────────────────────────────────────────────────── */
    setMidline(sliceIndex, anterior, posterior, source = 'manual') {
        const existing = this.getMidline(sliceIndex);
        if (existing) {
            /* `confirmed: false` EXPLICITO, y no por descuido.

               `update` es un `Object.assign`, asi que sin ponerlo el
               campo sobreviviria: confirmar la linea del corte 12 y
               volver a trazarla despues dejaria la linea NUEVA marcada
               como revisada sin que nadie la hubiera mirado. Una linea
               que se mueve deja de estar revisada. */
            this.update(existing.id, { anterior, posterior, source, confirmed: false });
            return this.getMidline(sliceIndex);
        }
        return this.add(sliceIndex,
            { type: 'midline', anterior, posterior, source, confirmed: false });
    },

    getMidline(sliceIndex) {
        return this.get(sliceIndex).find(m => m.type === 'midline') ?? null;
    },

    getAllMidlines() {
        return this.getAll().filter(m => m.type === 'midline')
                   .sort((a, b) => a.sliceIndex - b.sliceIndex);
    },

    /* ── Pares de ROI de NWU ───────────────────────────────── */

    /** Pares {lesion, mirror} completos, ordenados por corte. */
    getNwuPairs() {
        const rois = this.getAll().filter(m => m.type === 'nwu_roi');
        const byPair = new Map();
        for (const r of rois) {
            if (!byPair.has(r.pairId)) byPair.set(r.pairId, {});
            byPair.get(r.pairId)[r.role] = r;
        }
        return [...byPair.entries()]
            .map(([pairId, p]) => ({ pairId, lesion: p.lesion, mirror: p.mirror }))
            .filter(p => p.lesion && p.mirror)
            .sort((a, b) => a.lesion.sliceIndex - b.lesion.sliceIndex);
    },

    getNwuRoisForSlice(sliceIndex) {
        return this.get(sliceIndex).filter(m => m.type === 'nwu_roi');
    },

    getSeptum(sliceIndex) {
        return this.get(sliceIndex).find(m => m.type === 'septum') ?? null;
    },

    setSeptum(sliceIndex, pos, shiftMm) {
        const existing = this.getSeptum(sliceIndex);
        if (existing) {
            this.update(existing.id, { pos, shiftMm });
            return this.getSeptum(sliceIndex);
        }
        return this.add(sliceIndex, { type: 'septum', pos, shiftMm });
    },

    /**
     * Recalcula las estadísticas de todas las ROI de NWU con un umbral
     * nuevo. Se llama al editar el rango en el panel: el umbral forma
     * parte de la medición, así que cambiarlo debe re-medir, no solo
     * re-etiquetar.
     */
    recomputeNwuStats(frames, threshold) {
        let updated = 0;
        for (const m of this.getAll()) {
            if (m.type !== 'nwu_roi') continue;
            const f = frames[m.sliceIndex];
            if (!f) continue;
            const stats = this.computeNwuRoiStats(f, m.points, threshold);
            Object.assign(m, { stats, threshold: { ...threshold } });
            updated++;
        }
        if (updated) this._persist();
        return updated;
    },

    /* ── Contexto por serie ────────────────────────────── */
    saveForSeries(uid) {
        if (!uid) return;
        const data = {};
        this._store.forEach((arr, key) => { data[key] = arr.map(m => ({ ...m })); });
        const notes = {};
        this._notes.forEach((n, k) => { notes[k] = n; });
        const planos = {};
        this._planos.forEach((arr, k) => { planos[k] = arr.map(m => ({ ...m })); });
        this._seriesCache.set(uid, { data, nextId: this._nextId, notes, planos });
    },

    loadForSeries(uid) {
        this._store.clear();
        this._notes.clear();
        this._planos.clear();
        const cached = uid ? this._seriesCache.get(uid) : null;
        if (cached) {
            for (const [key, arr] of Object.entries(cached.data)) {
                const idx = parseInt(key);
                /* Una clave que no sea un numero de corte no entra: de
                   lo contrario acabaria como `NaN` en el mapa, y las
                   mediciones de ese cubo no se recuperarian nunca. */
                if (!Number.isNaN(idx)) this._store.set(idx, arr);
            }
            this._nextId = cached.nextId;
            if (cached.notes) {
                for (const [k, n] of Object.entries(cached.notes))
                    this._notes.set(parseInt(k), n);
            }
            if (cached.planos) {
                for (const [k, arr] of Object.entries(cached.planos))
                    this._planos.set(k, arr);
            }
        }
        Storage.dispatch('measurementsChanged', {});
    },

    discardForSeries(uid) {
        this._seriesCache.delete(uid);
    },

    /* ── Persistencia IDB ──────────────────────────────── */
    _persistTimer: null,
    _persist() {
        clearTimeout(this._persistTimer);
        this._persistTimer = setTimeout(() => {
            const serialized = {};
            this._store.forEach((arr, key) => { serialized[key] = arr; });
            if (this._notes.size) {
                const notes = {};
                this._notes.forEach((n, k) => { notes[k] = n; });
                serialized['_notes'] = notes;
            }
            /* Bajo una clave reservada, igual que las notas. Al
               releer, `parseInt('_planos')` es NaN y el bucle de
               cortes la salta; se extrae aparte y a proposito. */
            if (this._planos.size) {
                const planos = {};
                this._planos.forEach((arr, k) => { planos[k] = arr; });
                serialized['_planos'] = planos;
            }
            Storage.saveMeasurements(this._sessionId, serialized).catch(() => {});
        }, 500);
        Storage.dispatch('measurementsChanged', {});
    },

    async restore(sessionId) {
        const data = await Storage.loadMeasurements(sessionId);
        if (!data) return;
        // Extraer notas antes del loop de mediciones (parseInt('_notes') = NaN, se saltaría,
        // pero lo hacemos explícito para poblar _notes correctamente).
        if (data['_notes']) {
            for (const [k, n] of Object.entries(data['_notes']))
                this._notes.set(parseInt(k), n);
            delete data['_notes'];
        }
        this._planos.clear();
        if (data['_planos']) {
            for (const [k, arr] of Object.entries(data['_planos'])) {
                this._planos.set(k, arr);
                arr.forEach(m => { if (m.id >= this._nextId) this._nextId = m.id + 1; });
            }
            delete data['_planos'];
        }
        this._store.clear();
        for (const [key, arr] of Object.entries(data)) {
            const idx = parseInt(key);
            if (isNaN(idx)) continue;
            this._store.set(idx, arr);
            arr.forEach(m => { if (m.id >= this._nextId) this._nextId = m.id + 1; });
        }
    },
};
