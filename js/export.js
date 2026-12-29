'use strict';

const Export = {
    _protected() {
        return MetadataPanel.hidden || ResearchMode.isActive();
    },

    _escape(value) {
        return String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
    },
    /* ── PNG ─────────────────────────────────────────── */
    async exportPNG(viewport) {
        viewport = viewport || ViewportLayout.getActive();
        if (!viewport?.state.frame) { UI.showToast('No hay imagen cargada', 'warning'); return; }
        const blob = await viewport.captureBlob('image/png');
        this._download(blob, `tac_slice_${(viewport.state.sliceIndex + 1)}.png`);
        UI.showToast('Imagen PNG exportada', 'success');
    },

    async exportJPEG(viewport) {
        viewport = viewport || ViewportLayout.getActive();
        if (!viewport?.state.frame) { UI.showToast('No hay imagen cargada', 'warning'); return; }
        const blob = await viewport.captureBlob('image/jpeg', 0.93);
        this._download(blob, `tac_slice_${(viewport.state.sliceIndex + 1)}.jpg`);
        UI.showToast('Imagen JPEG exportada', 'success');
    },

    /* ── Copiar al portapapeles ──────────────────────── */
    async copyToClipboard(viewport) {
        viewport = viewport || ViewportLayout.getActive();
        if (!viewport?.state.frame) { UI.showToast('No hay imagen cargada', 'warning'); return; }
        try {
            const blob = await viewport.captureBlob('image/png');
            await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
            UI.showToast('Imagen copiada al portapapeles', 'success');
        } catch {
            UI.showToast('Error copiando al portapapeles', 'error');
        }
    },

    /* ── Imprimir ─────────────────────────────────────── */
    async print(viewport) {
        viewport = viewport || ViewportLayout.getActive();
        if (!viewport?.state.frame) return;
        const f = viewport.state.frame;
        const blob   = await viewport.captureBlob('image/png');
        if (viewport.state.frame !== f) return;
        const url    = URL.createObjectURL(blob);
        const win    = window.open('', '_blank');
        if (!win) { URL.revokeObjectURL(url); UI.showToast('Impresión no disponible', 'warning'); return; }
        win.document.write(`
            <!DOCTYPE html><html><head>
            <title>TAC Viewer — ${this._protected() ? 'Imagen' : this._escape(f.patientName)}</title>
            <style>
                body { margin: 0; background: #000; display: flex; flex-direction: column;
                       align-items: center; justify-content: center; min-height: 100vh; }
                img  { max-width: 100%; max-height: 90vh; image-rendering: pixelated; }
                p    { color: #fff; font: 12px/1 sans-serif; margin: 8px 0 0; }
            </style></head><body>
            <img src="${url}" onload="window.print()">
            <p>${this._protected() ? '' : this._escape(f.patientName)} — Slice ${viewport.state.sliceIndex + 1}</p>
            </body></html>
        `);
        win.document.close();
        win.onafterprint = () => { win.close(); URL.revokeObjectURL(url); };
    },

    /* ── Mediciones CSV ─────────────────────────────── */
    exportMeasurementsCSV() {
        const all   = MeasurementStore.getAll();
        const notes = this._protected() ? [] : MeasurementStore.getAllNotes();
        if (!all.length && !notes.length) { UI.showToast('No hay mediciones ni notas para exportar', 'warning'); return; }

        const rows = ['Slice,Tipo,Valor,Unidad,Detalle'];
        all.sort((a, b) => a.sliceIndex - b.sliceIndex).forEach(m => {
            let val = '', unit = '', detail = '';
            switch (m.type) {
                case 'distance':  val = m.distanceMm?.toFixed(2) ?? ''; unit = 'mm'; break;
                case 'angle':     val = m.angleDeg?.toFixed(1) ?? ''; unit = 'deg'; break;
                case 'cobb':      val = m.angleDeg?.toFixed(1) ?? ''; unit = 'deg (Cobb)'; break;
                case 'ellipse':
                case 'rectangle':
                case 'freehand': {
                    const s = m.stats;
                    const n = (v, d = 1) => (v == null || !Number.isFinite(v)) ? '—' : v.toFixed(d);
                    val = s?.mean != null ? n(s.mean) : ''; unit = 'HU';
                    detail = s ? `std=${n(s.std)} mediana=${n(s.median)} min=${n(s.min)} ` +
                                 `max=${n(s.max)} n=${s.count} area=${n(s.area)}mm2` : '';
                    break;
                }
                case 'arrow':  val = this._protected() ? '' : m.label || ''; break;
                case 'text':   val = this._protected() ? '' : m.text || ''; break;
            }
            rows.push(`${m.sliceIndex + 1},${m.type},${val},${unit},"${detail}"`);
        });

        if (notes.length) {
            rows.push('');
            rows.push('NOTAS CLÍNICAS');
            rows.push('Slice,Nota');
            notes.forEach(n => {
                const safe = (n.text || '').replace(/"/g, '""');
                rows.push(`${n.sliceIndex + 1},"${safe}"`);
            });
        }

        this._download(new Blob([rows.join('\n')], { type: 'text/csv' }), 'mediciones.csv');
        UI.showToast('Mediciones exportadas como CSV', 'success');
    },

    /* ── Reporte HTML estructurado ───────────────────── */
    async exportReport(viewport) {
        viewport = viewport || ViewportLayout.getActive();
        if (!viewport?.state.frame) { UI.showToast('No hay imagen cargada', 'warning'); return; }

        if (!viewport.hasCurrentImage() || viewport !== ViewportLayout.getActive()) return;
        UI.showToast('Generando reporte…', 'info', 3500);

        const f    = viewport.state.frame;
        const s    = viewport.state;
        const all  = MeasurementStore.getAll().sort((a, b) => a.sliceIndex - b.sliceIndex);
        const date = new Date().toLocaleString('es-ES');

        const fmtVal = (m) => {
            switch (m.type) {
                case 'distance':  return `${m.distanceMm?.toFixed(2) ?? '—'} mm`;
                case 'angle':     return `${m.angleDeg?.toFixed(1) ?? '—'}°`;
                case 'cobb':      return `${m.angleDeg?.toFixed(1) ?? '—'}° (Cobb)`;
                case 'ellipse':
                case 'rectangle':
                case 'freehand':  return m.stats?.mean != null
                    ? `Media ${m.stats.mean.toFixed(1)} ±${(m.stats.std ?? 0).toFixed(1)} HU · ` +
                      `Área ${(m.stats.area ?? 0).toFixed(1)} mm²`
                    : '—';
                case 'nwu_roi':   return m.stats?.mean != null
                    ? `${m.role === 'lesion' ? 'Lesión' : 'Contralateral'} ` +
                      `${m.stats.mean.toFixed(1)} ±${(m.stats.std ?? 0).toFixed(1)} HU · ` +
                      `n=${m.stats.count}${m.stats.excludedTotal ? ` · ${m.stats.excludedTotal} excl.` : ''}`
                    : '—';
                case 'midline':   return `Línea media (${m.source || 'manual'})`;
                case 'septum':    return m.shiftMm != null
                    ? `Desviación ${Math.abs(m.shiftMm).toFixed(1)} mm` : '—';
                case 'abc_axis':  return `Eje ${m.axis} = ${m.distanceMm.toFixed(1)} mm`;
                case 'arrow':     return research ? 'Indicador' : m.label || 'Indicador visual';
                case 'text':      return research ? 'Texto oculto' : m.text || '—';
                default:          return '—';
            }
        };
        const typeEs = {
            distance:  'Distancia',     angle:     'Ángulo',
            cobb:      'Ángulo de Cobb', ellipse:   'ROI Elipse',
            rectangle: 'ROI Rectángulo', freehand:  'ROI Libre',
            arrow:     'Flecha',         text:      'Texto',
            nwu_roi:   'ROI NWU',        midline:   'Línea media',
            septum:    'Septum',         abc_axis:  'Eje ABC/2',
        };

        // En modo investigación el informe no puede llevar datos del paciente:
        // es un documento que sale del dispositivo y acaba en una carpeta de estudio.
        const research = this._protected();

        // ── Determinar qué slices capturar ──────────────────────────
        // Unión de slices con mediciones y slices con notas clínicas.
        // Si no hay ninguno: solo el slice actual (fallback).
        const noteIdxs = research ? [] : MeasurementStore.getAllNotes().map(n => n.sliceIndex);
        const annotatedIdxs = (all.length || noteIdxs.length)
            ? [...new Set([...all.map(m => m.sliceIndex), ...noteIdxs])].sort((a, b) => a - b)
            : [s.sliceIndex];

        const series      = SeriesPanel.getSeries();
        const origFrame   = viewport.state.frame;
        const origSlice   = viewport.state.sliceIndex;
        const origTotal   = viewport.state.totalSlices;
        const origTv      = viewport.state.tvEnabled;

        // ── Capturar imagen de cada slice anotado ───────────────────
        const captures = [];
        // Capturar cada imagen y restaurarla antes de ceder el control.
        // Ningún evento puede medir sobre el corte temporal del informe.
        const unchanged = () => SeriesPanel.getSeries() === series &&
            ViewportLayout.getActive() === viewport && viewport.state.frame === origFrame &&
            this._protected() === research;
        for (const idx of annotatedIdxs) {
            if (!unchanged() || !series[idx]) return;
            let pending;
            try {
                viewport.state.tvEnabled = false;
                viewport.state.anonymized = research;
                viewport.loadFrame(series[idx], idx, series.length);
                pending = viewport.captureBlob('image/png');
            } finally {
                viewport.state.anonymized = MetadataPanel.hidden;
                viewport.state.tvEnabled = origTv;
                viewport.loadFrame(origFrame, origSlice, origTotal);
            }
            const blob = await pending;
            const b64 = await new Promise((resolve, reject) => {
                const rd = new FileReader();
                rd.onload = () => resolve(rd.result);
                rd.onerror = () => reject(rd.error);
                rd.readAsDataURL(blob);
            });
            if (!unchanged()) return;
            captures.push({ idx, b64,
                measurements: all.filter(m => m.sliceIndex === idx),
                note: research ? null : MeasurementStore.getNote(idx) });
        }

        // ── Construir secciones por slice ───────────────────────────
        const sliceSections = captures.map(({ idx, b64, measurements, note }) => {
            const mRows = measurements.map(m =>
                `<tr><td>${typeEs[m.type] || m.type}</td><td>${this._escape(fmtVal(m))}</td></tr>`
            ).join('');
            const mTable = mRows
                ? `<table><thead><tr><th>Tipo</th><th>Valor</th></tr></thead><tbody>${mRows}</tbody></table>`
                : '';
            const noteBlock = note
                ? `<div class="slice-note"><strong>Nota clínica:</strong><br>${note.text.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/\n/g,'<br>')}</div>`
                : '';
            return `
<div class="slice-block">
  <h2>Slice ${idx + 1}</h2>
  <img src="${b64}" alt="Slice ${idx + 1}">
  ${noteBlock}${mTable}
</div>`;
        }).join('\n');

        // ── HTML final ───────────────────────────────────────────────
        const html = `<!DOCTYPE html><html lang="es"><head>
<meta charset="UTF-8">
<title>Reporte TAC — ${this._escape(research ? (ResearchMode.getCaseCode() || 'Caso') : (f.patientName || 'Paciente'))}</title>
<style>
  body{font-family:Arial,sans-serif;max-width:960px;margin:40px auto;color:#222;background:#fff}
  h1{font-size:22px;margin:0 0 4px}
  h2{font-size:14px;font-weight:700;border-bottom:2px solid #0066cc;padding-bottom:4px;margin:28px 0 10px;color:#0066cc;text-transform:uppercase;letter-spacing:.04em}
  .meta{display:grid;grid-template-columns:1fr 1fr;gap:4px 24px;font-size:13px;background:#f5f7fa;padding:12px;border-radius:6px}
  .meta dt{font-weight:600;color:#555}.meta dd{margin:0}
  .slice-block{margin-bottom:40px;padding-bottom:32px;border-bottom:1px solid #e8eaed}
  .slice-block:last-child{border-bottom:none}
  img{width:100%;border-radius:6px;box-shadow:0 2px 12px rgba(0,0,0,.15);margin:8px 0 12px;display:block}
  table{width:100%;border-collapse:collapse;font-size:13px;margin-top:8px}
  th{background:#0066cc;color:#fff;padding:7px 10px;text-align:left}
  td{padding:6px 10px;border-bottom:1px solid #e0e0e0}
  tr:last-child td{border-bottom:none}tr:nth-child(even) td{background:#f9f9f9}
  footer{font-size:11px;color:#aaa;text-align:center;margin-top:32px}
  .slice-note{background:#fffbe6;border-left:4px solid #f0ad00;padding:10px 14px;margin:8px 0 12px;font-size:13px;border-radius:4px;white-space:pre-wrap;line-height:1.5}
  .research-banner{background:#e8f8f0;border:1px solid #0a8;color:#065f46;padding:8px 12px;border-radius:5px;font-size:12px;font-weight:600;margin:0 0 16px;letter-spacing:.02em}
</style></head><body>
<h1>Informe de Imagen TAC</h1>
<p style="font-size:12px;color:#888;margin:2px 0 16px">Generado: ${date}</p>
${research ? `<div class="research-banner">
  ${ResearchMode.isActive() ? 'Modo investigación' : 'Datos ocultos'} · app v${APP_VERSION}
  · caso ${this._escape(ResearchMode.getCaseCode() || '—')}
  · lector ${this._escape(ResearchMode.getReaderId() || '—')}
</div>` : ''}

<h2>${research ? 'Datos del estudio (seudonimizado)' : 'Datos del Paciente y Estudio'}</h2>
<dl class="meta">
  ${research ? `
  <dt>Código de caso</dt><dd>${this._escape(ResearchMode.getCaseCode() || '—')}</dd>
  <dt>Lector</dt><dd>${this._escape(ResearchMode.getReaderId() || '—')}</dd>` : `
  <dt>Paciente</dt><dd>${this._escape(f.patientName || '—')}</dd>
  <dt>ID</dt><dd>${this._escape(f.patientID || '—')}</dd>
  <dt>Fecha nac.</dt><dd>${this._escape(f.patientDOB || '—')}</dd>
  <dt>Sexo</dt><dd>${this._escape(f.patientSex || '—')}</dd>`}
  <dt>Modalidad</dt><dd>${this._escape(f.modality || 'CT')}</dd>
  ${research ? '' : `<dt>Fecha estudio</dt><dd>${this._escape(f.studyDate || '—')}</dd>
  <dt>Descripción</dt><dd>${this._escape(f.studyDesc || f.seriesDesc || '—')}</dd>`}
  ${research ? '' : `<dt>Institución</dt><dd>${this._escape(f.institutionName || '—')}</dd>`}
  <dt>Equipo</dt><dd>${this._escape([f.manufacturer, f.manufacturerModel].filter(Boolean).join(' ') || '—')}</dd>
  <dt>kVp / Kernel</dt><dd>${this._escape([f.kvp, f.convolutionKernel].filter(Boolean).join(' / ') || '—')}</dd>
  <dt>W/L</dt><dd>${Math.round(s.windowWidth)} / ${Math.round(s.windowCenter)}</dd>
  <dt>Slices con anotaciones</dt><dd>${annotatedIdxs.length}</dd>
</dl>

<h2>Imágenes Anotadas (${captures.length} slice${captures.length !== 1 ? 's' : ''})</h2>
${sliceSections}

<footer>Generado con TAC Viewer — Visor DICOM Avanzado</footer>
</body></html>`;

        const reportName = research
            ? `reporte_${ResearchMode.getCaseCode() || 'caso'}.html`
            : `reporte_${f.patientID || 'TAC'}.html`;
        this._download(new Blob([html], { type: 'text/html' }), reportName);
        UI.showToast('Reporte exportado', 'success');
    },

    exportMeasurementsJSON() {
        const all = MeasurementStore.getAll();
        if (!all.length) { UI.showToast('No hay mediciones para exportar', 'warning'); return; }
        this._download(new Blob([JSON.stringify(all, null, 2)], { type: 'application/json' }), 'mediciones.json');
        UI.showToast('Mediciones exportadas como JSON', 'success');
    },

    /* ════════════════════════════════════════════════════════
       Exportación de investigación

       Seudonimización local. Revisar los códigos manuales y los
       metadatos técnicos antes de compartir cualquier resultado.
       ════════════════════════════════════════════════════════ */

    /** Metadatos técnicos del estudio, sin datos identificativos. */
    _researchMeta() {
        const frames = SeriesPanel.getSeries() || [];
        const f = frames[0];
        const vp = ViewportLayout.getActive();
        if (!f || !vp || (!vp.hasCurrentImage() && !['coronal','sagital'].includes(vp.mprPlane))) return null;

        const spacing = ResearchCore.sliceSpacing(frames);

        return {
            // Identificación anonimizada
            caseCode:  ResearchMode.getCaseCode() || null,
            studyHash: ResearchMode.getStudyHash() || null,
            readerId:  ResearchMode.getReaderId() || null,

            // Procedencia
            measuredAt:   new Date().toISOString(),
            measuredAtLocal: new Date().toLocaleString('es-ES'),
            appVersion:   APP_VERSION,
            researchMode: ResearchMode.isActive(),
            userAgent:    navigator.userAgent,

            // Metadatos técnicos del DICOM
            dicom: {
                modality:            f.modality || null,
                manufacturer:        f.manufacturer || null,
                manufacturerModelName: f.manufacturerModel || null,
                kvp:                 f.kvp ?? null,
                tubeCurrent:         f.tubeCurrent ?? null,
                exposure:            f.exposure ?? null,
                convolutionKernel:   f.convolutionKernel || null,
                bodyPart:            f.bodyPart || null,
                sliceThickness:      f.sliceThickness ?? null,
                spacingBetweenSlices: f.spacingBetweenSlices ?? null,
                pixelSpacing:        f.pixelSpacing || null,
                rows:                f.rows, columns: f.cols,
                rescaleSlope:        f.rescaleSlope,
                rescaleIntercept:    f.rescaleIntercept,
                rescaleSlopeMissing:     !!f.rescaleSlopeMissing,
                rescaleInterceptMissing: !!f.rescaleInterceptMissing,
                pixelPaddingValue:      f.pixelPaddingValue ?? null,
                pixelPaddingRangeLimit: f.pixelPaddingRangeLimit ?? null,
                imageOrientationPatient: f.imageOrientation || null,
                sliceCountInSeries:  frames.length,
            },

            // Espaciado CALCULADO, no el declarado
            computedSpacing: {
                meanMm:      spacing.mean,
                sdMm:        spacing.sd,
                minMm:       spacing.min,
                maxMm:       spacing.max,
                source:      spacing.source,
                irregular:   spacing.irregular,
                overlap:     spacing.overlap,
                warnings:    spacing.warnings,
            },

            threshold: ResearchMode.getThreshold(),
        };
    },

    /** Documento completo de investigación, reimportable. */
    buildResearchDocument() {
        const meta = this._researchMeta();
        if (!meta) return null;

        const results = ResearchPanel.computeResults();
        const frames  = SeriesPanel.getSeries() || [];

        // Todas las ROI con sus estadísticas Y sus coordenadas, para poder
        // repintarlas sobre el mismo estudio en una auditoría.
        // La clave SHA-256 incluye estudio, serie y SOP. Los campos libres
        // y el nombre del archivo de origen no salen en investigación.
        const measurements = MeasurementStore.getAll().filter(m => m.type !== 'text').map(m => {
            const f = frames[m.sliceIndex];
            const { text, label, importedFrom, sopInstanceUID, ...measurement } = m;
            return { ...measurement, imageKey: f?.imageKey, instanceNumber: f?.instanceNumber };
        });

        return {
            format:        'tacv-research',
            formatVersion: 3,
            meta,
            nwu: {
                perSlice: results.perSlice,
                global:   results.global,
            },
            volume: results.volume,
            abc2:   results.abc,
            midlineShift: results.septa,
            midlines:     results.midlines,
            measurements,
            /* Las mediciones sobre planos reconstruidos van APARTE, no
               dentro de `measurements`.

               `measurements` es lo que alimenta el bloque de ROI, y de
               ese bloque salen el NWU, el volumen por planimetria y el
               ABC/2. Una medida tomada sobre un coronal no pertenece a
               ningun corte y no puede entrar en esas cuentas. Tampoco
               se tira: sale en su propio bloque, con sus columnas, y
               con los avisos de espaciado que tenia el volumen cuando
               se midio. */
            seriesKeys: frames.map(f => f.imageKey),
            planos: MeasurementStore.getTodasDePlano().map(({text, label, importedFrom, ...m}) => m),
            notes: [],
        };
    },

    exportResearchJSON() {
        const doc = this.buildResearchDocument();
        if (!doc) { UI.showToast('No hay estudio abierto', 'warning'); return; }
        if (!doc.meta.studyHash || doc.seriesKeys.some(k => !k) || doc.measurements.some(m => !m.imageKey)) {
            UI.showToast('No se pudo verificar la identidad de las imágenes. Reintenta en un contexto seguro.', 'warning');
            return;
        }
        if (!doc.measurements.length && !doc.planos.length) {
            UI.showToast('No hay mediciones para exportar', 'warning'); return;
        }
        this._warnIfNotResearchMode();

        const name = `tacv_${doc.meta.caseCode || 'caso'}_${
            (doc.meta.readerId || 'lector').replace(/[^\w-]/g, '')}_${this._stamp()}.json`;
        this._download(new Blob([JSON.stringify(doc, null, 2)], { type: 'application/json' }), name);
        UI.showToast('Datos de investigación exportados (JSON)', 'success');
    },

    exportResearchCSV() {
        const doc = this.buildResearchDocument();
        if (!doc) { UI.showToast('No hay estudio abierto', 'warning'); return; }
        this._warnIfNotResearchMode();

        const m = doc.meta;
        const q = (v) => {
            if (v === null || v === undefined) return '';
            const s = String(v);
            return /[",;\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
        };
        const num = (v, d = 4) =>
            (v == null || !Number.isFinite(v)) ? '' : Number(v).toFixed(d);

        const lines = [];

        /* ── Bloque 1: estudio ── */
        lines.push('# TACV — Exportación de investigación');
        lines.push('# Datos seudonimizados. Revisar los códigos de caso y lector antes de compartir.');
        lines.push('');
        lines.push('SECCION,Clave,Valor');
        const studyRows = [
            ['CodigoCaso',            m.caseCode],
            ['HashEstudio',           m.studyHash],
            ['Lector',                m.readerId],
            ['FechaHoraMedicion',     m.measuredAt],
            ['VersionApp',            m.appVersion],
            ['ModoInvestigacion',     m.researchMode ? 'si' : 'NO'],
            ['Manufacturer',          m.dicom.manufacturer],
            ['ManufacturerModelName', m.dicom.manufacturerModelName],
            ['KVP',                   m.dicom.kvp],
            ['SliceThickness_mm',     m.dicom.sliceThickness],
            ['SpacingBetweenSlices_mm', m.dicom.spacingBetweenSlices],
            ['EspaciadoCalculado_mm', num(m.computedSpacing.meanMm, 3)],
            ['EspaciadoCalculado_fuente', m.computedSpacing.source],
            ['EspaciadoCalculado_min_mm', num(m.computedSpacing.minMm, 3)],
            ['EspaciadoCalculado_max_mm', num(m.computedSpacing.maxMm, 3)],
            ['CortesNoEquidistantes', m.computedSpacing.irregular ? 'si' : 'no'],
            ['CortesSolapados',       m.computedSpacing.overlap ? 'si' : 'no'],
            ['ConvolutionKernel',     m.dicom.convolutionKernel],
            ['PixelSpacing_mm',       m.dicom.pixelSpacing ? m.dicom.pixelSpacing.join('\\') : ''],
            ['RescaleSlope',          m.dicom.rescaleSlope],
            ['RescaleIntercept',      m.dicom.rescaleIntercept],
            ['RescaleInterceptAusente', m.dicom.rescaleInterceptMissing ? 'si' : 'no'],
            ['PixelPaddingValue',     m.dicom.pixelPaddingValue],
            ['UmbralExclusion_UH_min', m.threshold.huMin],
            ['UmbralExclusion_UH_max', m.threshold.huMax],
        ];
        studyRows.forEach(([k, v]) => lines.push(`ESTUDIO,${q(k)},${q(v)}`));

        /* ── Bloque 2: NWU por corte ── */
        lines.push('');
        lines.push('SECCION,Corte,ParID,LesionMedia_UH,LesionSD_UH,LesionMediana_UH,LesionPixeles,' +
                   'LesionExcluidos,LesionArea_mm2,ContraMedia_UH,ContraSD_UH,ContraMediana_UH,' +
                   'ContraPixeles,ContraExcluidos,ContraArea_mm2,NWU_pct,EspejoAjustado,' +
                   'EspejoDesplazamiento_mm,Umbral_min_UH,Umbral_max_UH');
        for (const s of doc.nwu.perSlice) {
            lines.push([
                'NWU_CORTE', s.sliceIndex + 1, q(s.pairId),
                num(s.lesionMean), num(s.lesionStd), num(s.lesionMedian),
                s.lesionCount, s.lesionExcluded, num(s.lesionAreaMm2, 3),
                num(s.contraMean), num(s.contraStd), num(s.contraMedian),
                s.contraCount, s.contraExcluded, num(s.contraAreaMm2, 3),
                num(s.nwu), s.mirrorAdjusted ? 'si' : 'no', num(s.mirrorOffsetMm, 2),
                s.threshold?.huMin ?? '', s.threshold?.huMax ?? '',
            ].join(','));
        }

        /* ── Bloque 3: resumen global ── */
        const g = doc.nwu.global;
        lines.push('');
        lines.push('SECCION,Clave,Valor');
        [
            ['NWU_global_pct',          num(g.nwu)],
            ['NWU_global_metodo',       'media ponderada por numero de pixeles'],
            ['NWU_global_cortes',       g.slicesUsed],
            ['NWU_global_lesion_UH',    num(g.lesionMean)],
            ['NWU_global_contra_UH',    num(g.contraMean)],
            ['NWU_global_lesion_pixeles', g.lesionCount],
            ['NWU_global_contra_pixeles', g.contraCount],
            ['Volumen_planimetria_mL',  num(doc.volume?.mL, 3)],
            ['Volumen_planimetria_mm3', num(doc.volume?.mm3, 1)],
            ['Volumen_cortes',          doc.volume?.sliceCount ?? ''],
            ['ABC2_A_mm',               num(doc.abc2?.aMm, 2)],
            ['ABC2_B_mm',               num(doc.abc2?.bMm, 2)],
            ['ABC2_C_mm',               num(doc.abc2?.cMm, 2)],
            ['ABC2_mL',                 num(doc.abc2?.mL, 3)],
        ].forEach(([k, v]) => lines.push(`GLOBAL,${q(k)},${q(v)}`));

        for (const w of (doc.volume?.warnings || [])) {
            lines.push(`AVISO,Volumen,${q(w)}`);
        }

        /* ── Bloque 4: desviación de la línea media ── */
        if (doc.midlineShift.length) {
            lines.push('');
            lines.push('SECCION,Corte,Desviacion_mm,Septum_x_px,Septum_y_px');
            for (const s of doc.midlineShift) {
                lines.push(['LINEA_MEDIA_DESV', s.sliceIndex + 1,
                            num(Math.abs(s.shiftMm), 2),
                            num(s.pos?.x, 2), num(s.pos?.y, 2)].join(','));
            }
        }

        /* ── Bloque 5: línea media por corte ── */
        if (doc.midlines.length) {
            lines.push('');
            lines.push('SECCION,Corte,Origen,Anterior_x_px,Anterior_y_px,Posterior_x_px,Posterior_y_px');
            for (const l of doc.midlines) {
                lines.push(['LINEA_MEDIA', l.sliceIndex + 1, q(l.source),
                            num(l.anterior?.x, 2), num(l.anterior?.y, 2),
                            num(l.posterior?.x, 2), num(l.posterior?.y, 2)].join(','));
            }
        }

        /* ── Bloque 6: todas las ROI con estadísticas y coordenadas ── */
        lines.push('');
        lines.push('SECCION,Corte,Tipo,Rol,ParID,Media_UH,SD_UH,Mediana_UH,Min_UH,Max_UH,' +
                   'Pixeles,Excluidos_bajo,Excluidos_alto,Excluidos_padding,Area_medida_mm2,' +
                   'Area_total_mm2,Valor,Unidad,ModoInvestigacion,VersionApp,Coordenadas_px');
        for (const mm of doc.measurements) {
            const st = mm.stats || {};
            let val = '', unit = '';
            switch (mm.type) {
                case 'distance': case 'abc_axis':
                    val = num(mm.distanceMm, 2); unit = 'mm'; break;
                case 'angle': case 'cobb':
                    val = num(mm.angleDeg, 1); unit = 'grados'; break;
                case 'septum':
                    val = num(mm.shiftMm, 2); unit = 'mm'; break;
                case 'text':  val = mm.text || '';  break;
                case 'arrow': val = mm.label || ''; break;
            }
            lines.push([
                'ROI', mm.sliceIndex + 1, q(mm.type), q(mm.role || ''), q(mm.pairId || ''),
                num(st.mean), num(st.std), num(st.median), num(st.min), num(st.max),
                st.count ?? '', st.excludedLow ?? '', st.excludedHigh ?? '',
                st.excludedPadding ?? '',
                num(st.areaMm2, 3), num(st.areaTotalMm2, 3),
                q(val), q(unit),
                mm.researchMode === undefined ? '' : (mm.researchMode ? 'si' : 'no'),
                q(mm.appVersion || ''),
                q(this._coordsOf(mm)),
            ].join(','));
        }

        /* ── Bloque 7: mediciones sobre planos reconstruidos ──
           Separado del bloque de ROI a proposito: ver `planos` en
           `buildResearchDocument`. */
        if (doc.planos?.length) {
            lines.push('');
            lines.push('SECCION,Plano,Indice,Tipo,Valor,Unidad,' +
                       'Espaciado_vertical_mm,Espaciado_horizontal_mm,' +
                       'Avisos_espaciado,Coordenadas_px');
            for (const pm of doc.planos) {
                const esp = pm.espaciadoPlano || [];
                let val = '', unit = '';
                if (pm.type === 'distance') { val = num(pm.distanceMm, 2); unit = 'mm'; }
                else if (pm.type === 'angle') { val = num(pm.angleDeg, 1); unit = 'grados'; }
                lines.push([
                    'PLANO_RECONSTRUIDO', q(pm.plano), pm.indice, q(pm.type),
                    q(val), q(unit),
                    num(esp[0], 3), num(esp[1], 4),
                    q((pm.avisosEspaciado || []).join(' | ')),
                    q(this._coordsOf(pm)),
                ].join(','));
            }
        }

        const name = `tacv_${m.caseCode || 'caso'}_${
            (m.readerId || 'lector').replace(/[^\w-]/g, '')}_${this._stamp()}.csv`;
        // BOM para que Excel reconozca UTF-8 y no rompa los acentos
        this._download(new Blob(['﻿' + lines.join('\r\n')],
                                { type: 'text/csv;charset=utf-8' }), name);
        UI.showToast('Datos de investigación exportados (CSV)', 'success');
    },

    /** Coordenadas de una medición, compactas, en píxeles de imagen. */
    _coordsOf(m) {
        const p = (q) => q ? `${q.x.toFixed(1)} ${q.y.toFixed(1)}` : '';
        switch (m.type) {
            case 'nwu_roi':
            case 'freehand':
                return (m.points || []).map(q => `${q.x.toFixed(1)} ${q.y.toFixed(1)}`).join(';');
            case 'ellipse':
                return `c=${m.cx.toFixed(1)} ${m.cy.toFixed(1)};r=${m.rx.toFixed(1)} ${m.ry.toFixed(1)}`;
            case 'rectangle':
                return `${m.x1.toFixed(1)} ${m.y1.toFixed(1)};${m.x2.toFixed(1)} ${m.y2.toFixed(1)}`;
            case 'midline':
                return `${p(m.anterior)};${p(m.posterior)}`;
            case 'septum':   return p(m.pos);
            case 'text':     return p(m.pos);
            case 'arrow':    return `${p(m.tail)};${p(m.head)}`;
            case 'angle':    return `${p(m.p1)};${p(m.vertex)};${p(m.p2)}`;
            case 'distance':
            case 'abc_axis': return `${p(m.p1)};${p(m.p2)}`;
            case 'cobb':     return `${p(m.line1?.p1)};${p(m.line1?.p2)};` +
                                    `${p(m.line2?.p1)};${p(m.line2?.p2)}`;
            default:         return '';
        }
    },

    _warnIfNotResearchMode() {
        if (!ResearchMode.isActive()) {
            UI.showToast('Atención: el modo investigación está desactivado. La exportación ' +
                         'queda marcada como no controlada.', 'warning', 6000);
        }
    },

    _stamp() {
        const d = new Date();
        const p = (n) => String(n).padStart(2, '0');
        return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-` +
               `${p(d.getHours())}${p(d.getMinutes())}`;
    },

    /* ════════════════════════════════════════════════════════
       Exportación del análisis automático

       `format: 'tacv-detector'`, distinto de 'tacv-research', para
       que estos datos NO se puedan confundir nunca con los del
       estudio. La reimportación de investigación rechaza este
       formato, y al revés.
       ════════════════════════════════════════════════════════ */

    buildDetectorDocument() {
        const r = Detector.getResult();
        if (!r) return null;
        const meta = this._researchMeta();
        if (!meta) return null;

        // Se reutiliza el bloque técnico, pero se marca que esto NO es una
        // medición del estudio: el modo investigación estaba apagado por
        // definición, porque el detector no corre con él activo.
        const strip = (c) => ({
            kind: c.kind,
            volumeMl: c.volumeMl, volumeMm3: c.volumeMm3,
            meanHu: c.meanHu, contraMeanHu: c.contraMeanHu, nwu: c.nwu,
            minHu: c.minHu, maxHu: c.maxHu,
            asymMeanHu: c.asymMeanHu ?? null,
            peripheralFraction: c.peripheralFraction ?? null,
            detectedVoxels: c.detectedVoxels, measuredPixels: c.measuredPixels,
            sliceRange: c.sliceRange, sliceCount: c.sliceCount,
            centroid: c.centroid, sideMm: c.sideMm, hemisphereLabel: c.hemisphereLabel,
            threshold: c.threshold,
            flags: (c.flags || []).map(f => ({ code: f.code, text: f.text })),
            perSlice: c.perSlice.map(s => ({
                sliceIndex: s.sliceIndex,
                detectedVoxels: s.detectedVoxels,
                gapMm: s.gapMm, volumeMm3: s.volumeMm3, nwu: s.nwu,
                lesionMean: s.lesion?.mean ?? null, lesionStd: s.lesion?.std ?? null,
                lesionCount: s.lesion?.count ?? 0,
                lesionExcluded: s.lesion?.excludedTotal ?? 0,
                mirrorMean: s.mirror?.mean ?? null, mirrorCount: s.mirror?.count ?? 0,
            })),
        });

        const sc = Detector.aspectsScore();

        return {
            format: 'tacv-detector',
            formatVersion: 1,
            disclaimer: 'Análisis automático de asimetría. NO es un diagnóstico y NO forma ' +
                        'parte del conjunto de datos de investigación. Las cifras describen ' +
                        'densidad y asimetría, no cronología ni etiología.',
            meta: { ...meta, researchMode: false, analyzedAt: r.analyzedAt, elapsedMs: r.ms },
            params: r.params,
            analyzedSlices: r.analyzed,
            spacing: r.spacing,
            candidates: {
                hypodense:  r.ischemia.map(strip),
                hyperdense: r.hemorrhage.map(strip),
            },
            sectorsPerSlice: r.perSlice
                .filter(s => s.analyzed)
                .map(s => ({
                    sliceIndex: s.sliceIndex,
                    midlineSource: s.midlineSource,
                    midlineConfidence: s.midlineConfidence,
                    flagged: (s.sectors || []).filter(x => x.flagged).map(x => ({
                        angFromDeg: x.angFromDeg, angToDeg: x.angToDeg, radBin: x.radBin,
                        deltaHu: x.deltaHu, z: x.z, nwu: x.nwu,
                        hypodenseLabel: x.hypodenseLabel,
                        posMean: x.pos.mean, posCount: x.pos.count,
                        negMean: x.neg.mean, negCount: x.neg.count,
                    })),
                })),
            aspects: {
                measured: sc.measured, probesAboveThreshold: sc.affected,
                score: sc.score, complete: sc.complete,
                probeRadiusMm: DetectCore.DEFAULTS.probeRadiusMm,
                regions: sc.regions.map(reg => ({
                    id: reg.id, label: reg.label, level: reg.level,
                    sliceIndex: reg.probe?.sliceIndex ?? null,
                    seed: reg.probe?.seed ?? null,
                    probeMean: reg.probe?.probeStats?.mean ?? null,
                    mirrorMean: reg.probe?.mirrorStats?.mean ?? null,
                    deltaHu: reg.probe?.deltaHu ?? null,
                    z: reg.probe?.z ?? null,
                    nwu: reg.probe?.nwu ?? null,
                    flagged: reg.probe?.flagged ?? null,
                })),
            },
            warnings: r.warnings,
        };
    },

    exportDetectorJSON() {
        const doc = this.buildDetectorDocument();
        if (!doc) { UI.showToast('No hay análisis automático que exportar', 'warning'); return; }
        const name = `tacv_detector_${doc.meta.caseCode || 'caso'}_${this._stamp()}.json`;
        this._download(new Blob([JSON.stringify(doc, null, 2)], { type: 'application/json' }), name);
        UI.showToast('Análisis automático exportado (JSON)', 'success');
    },

    exportDetectorCSV() {
        const doc = this.buildDetectorDocument();
        if (!doc) { UI.showToast('No hay análisis automático que exportar', 'warning'); return; }

        const q = (v) => {
            if (v === null || v === undefined) return '';
            const s = String(v);
            return /[",;\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
        };
        const num = (v, d = 3) => (v == null || !Number.isFinite(v)) ? '' : Number(v).toFixed(d);
        const lines = [];

        lines.push('# TACV — Análisis automático de asimetría');
        lines.push('# NO ES UN DIAGNÓSTICO y NO forma parte del conjunto de datos de investigación.');
        lines.push('# Las cifras describen densidad y asimetría, no cronología ni etiología.');
        lines.push('');
        lines.push('SECCION,Clave,Valor');
        [['CodigoCaso', doc.meta.caseCode], ['HashEstudio', doc.meta.studyHash],
         ['FechaHoraAnalisis', doc.meta.analyzedAt], ['VersionApp', doc.meta.appVersion],
         ['ModoInvestigacion', 'NO (el detector no funciona con el modo activo)'],
         ['CortesAnalizados', doc.analyzedSlices.length],
         ['Espaciado_mm', num(doc.spacing?.mean, 3)],
         ['Espaciado_fuente', doc.spacing?.source],
         ['Manufacturer', doc.meta.dicom.manufacturer],
         ['KVP', doc.meta.dicom.kvp],
         ['ConvolutionKernel', doc.meta.dicom.convolutionKernel],
        ].forEach(([k, v]) => lines.push(`ESTUDIO,${q(k)},${q(v)}`));

        lines.push('');
        lines.push('SECCION,Clave,Valor');
        for (const [k, v] of Object.entries(doc.params)) {
            if (k === 'threshold') {
                lines.push(`PARAMETRO,umbral_exclusion_min_UH,${q(v.huMin)}`);
                lines.push(`PARAMETRO,umbral_exclusion_max_UH,${q(v.huMax)}`);
            } else lines.push(`PARAMETRO,${q(k)},${q(v)}`);
        }

        lines.push('');
        lines.push('SECCION,Tipo,Volumen_mL,Media_UH,Contralateral_UH,NWU_pct,Min_UH,Max_UH,' +
                   'Asimetria_UH,FraccionPeriferica,VoxelesDetectados,PixelesMedidos,' +
                   'CorteDesde,CorteHasta,Hemisferio,Marcas');
        for (const kind of ['hypodense', 'hyperdense']) {
            for (const c of doc.candidates[kind]) {
                lines.push([
                    'CANDIDATO', kind === 'hypodense' ? 'hipodensa' : 'hiperdensa',
                    num(c.volumeMl), num(c.meanHu, 2), num(c.contraMeanHu, 2), num(c.nwu, 2),
                    num(c.minHu, 1), num(c.maxHu, 1), num(c.asymMeanHu, 2),
                    num(c.peripheralFraction, 3),
                    c.detectedVoxels, c.measuredPixels,
                    c.sliceRange ? c.sliceRange[0] + 1 : '', c.sliceRange ? c.sliceRange[1] + 1 : '',
                    q(c.hemisphereLabel), q(c.flags.map(f => f.code).join(' ')),
                ].join(','));
            }
        }

        lines.push('');
        lines.push('SECCION,Corte,Angulo_desde,Angulo_hasta,Banda,Delta_UH,z,NWU_pct,LadoHipodenso,' +
                   'Media_pos,N_pos,Media_neg,N_neg');
        for (const s of doc.sectorsPerSlice) {
            for (const f of s.flagged) {
                lines.push(['SECTOR', s.sliceIndex + 1, f.angFromDeg, f.angToDeg, f.radBin + 1,
                            num(f.deltaHu, 2), num(f.z, 2), num(f.nwu, 2), q(f.hypodenseLabel),
                            num(f.posMean, 2), f.posCount, num(f.negMean, 2), f.negCount].join(','));
            }
        }

        lines.push('');
        lines.push('SECCION,Region,Nivel,Corte,Sonda_UH,Espejo_UH,Delta_UH,z,NWU_pct,SuperaUmbral');
        for (const reg of doc.aspects.regions) {
            lines.push(['ASPECTS', q(reg.id), q(reg.level),
                        reg.sliceIndex != null ? reg.sliceIndex + 1 : '',
                        num(reg.probeMean, 2), num(reg.mirrorMean, 2),
                        num(reg.deltaHu, 2), num(reg.z, 2), num(reg.nwu, 2),
                        reg.flagged == null ? '' : (reg.flagged ? 'si' : 'no')].join(','));
        }
        lines.push(`ASPECTS_RESUMEN,regiones_medidas,${doc.aspects.measured}`);
        lines.push(`ASPECTS_RESUMEN,sondas_sobre_umbral,${doc.aspects.probesAboveThreshold}`);
        lines.push(`ASPECTS_RESUMEN,recuento,${doc.aspects.score ?? ''}`);
        lines.push(`ASPECTS_RESUMEN,radio_sonda_mm,${doc.aspects.probeRadiusMm}`);

        for (const w of doc.warnings) lines.push(`AVISO,,${q(w)}`);

        const name = `tacv_detector_${doc.meta.caseCode || 'caso'}_${this._stamp()}.csv`;
        this._download(new Blob(['﻿' + lines.join('\r\n')],
                                { type: 'text/csv;charset=utf-8' }), name);
        UI.showToast('Análisis automático exportado (CSV)', 'success');
    },

    /* ════════════════════════════════════════════════════════
       Reimportación para auditoría / segundo lector
       ════════════════════════════════════════════════════════ */

    _validMeasurement(m) {
        const pt = p => Number.isFinite(p?.x) && Number.isFinite(p?.y);
        const line = l => pt(l?.p1) && pt(l?.p2);
        const num = Number.isFinite;
        if (m?.stats && Object.values(m.stats).some(v => v != null && !num(v))) return false;
        if (m?.type === 'midline' && m.source && !['manual','auto','auto-adjusted'].includes(m.source)) return false;
        switch (m?.type) {
            case 'distance': return line(m) && num(m.distanceMm) && m.distanceMm >= 0;
            case 'abc_axis': return line(m) && num(m.distanceMm) && ['A','B'].includes(m.axis);
            case 'midline': return pt(m.anterior) && pt(m.posterior);
            case 'septum': return pt(m.pos) && num(m.shiftMm);
            case 'angle': return line(m) && pt(m.vertex) && num(m.angleDeg);
            case 'cobb': return line(m.line1) && line(m.line2) && num(m.angleDeg);
            case 'ellipse': return [m.cx,m.cy,m.rx,m.ry].every(num) && m.rx > 0 && m.ry > 0;
            case 'rectangle': return [m.x1,m.y1,m.x2,m.y2].every(num);
            case 'freehand':
            case 'nwu_roi': return Array.isArray(m.points) && m.points.length >= 3 && m.points.every(pt);
            case 'aspects_probe': return pt(m.seed) && Array.isArray(m.points) && m.points.every(pt) &&
                Array.isArray(m.mirrorPoints) && m.mirrorPoints.every(pt);
            case 'arrow': return pt(m.tail) && pt(m.head);
            case 'text': return pt(m.pos) && typeof m.text === 'string';
            default: return false;
        }
    },

    async importResearchJSON(file) {
        let doc;
        try {
            doc = JSON.parse(await file.text());
        } catch {
            UI.showToast('El archivo no es un JSON válido', 'error'); return;
        }
        if (doc?.format === 'tacv-detector') {
            UI.showToast('Ese archivo es un análisis automático, no una lectura del estudio. ' +
                         'No se puede importar como medición.', 'error', 6000);
            return;
        }
        if (doc?.format !== 'tacv-research' || !Array.isArray(doc.measurements)) {
            UI.showToast('No es una exportación de investigación de TACV', 'error'); return;
        }

        const frames = SeriesPanel.getSeries() || [];
        if (!frames.length) {
            UI.showToast('Abrí primero el estudio sobre el que querés superponer las ROI',
                         'warning', 5000);
            return;
        }

        // Validación completa antes de modificar el almacén. Los JSON v2
        // solo se admiten con SOP exacto. Nunca inferirlo por el índice.
        const hash = ResearchMode.getStudyHash();
        const reject = () => UI.showToast('Importación cancelada. No se pudo verificar cada imagen y medición. Se conserva la lectura actual.', 'warning', 8000);
        const planes = doc.planos ?? [];
        if (!Array.isArray(planes) || (planes.length && (
            doc.formatVersion !== 3 || !MprVolume.isReady() || !Array.isArray(doc.seriesKeys) ||
            doc.seriesKeys.length !== frames.length || frames.some((f,i) => f.imageKey !== doc.seriesKeys[i]) ||
            planes.some(m => !this._validMeasurement(m) || !['angle','distance'].includes(m.type) ||
                !['coronal','sagital'].includes(m.plano) || !Number.isInteger(m.indice) ||
                m.indice < 0 || m.indice >= (m.plano === 'coronal' ? frames[0].rows : frames[0].cols))
        ))) return reject();
        if (!hash || doc.meta?.studyHash !== hash || ![2, 3].includes(doc.formatVersion) ||
            !Array.isArray(doc.notes ?? []) || !(doc.measurements.length + planes.length)) return reject();
        const key = doc.formatVersion === 3 ? 'imageKey' : 'sopInstanceUID';
        const positions = new Map(frames.map((f,i) => [f[key], i]));
        if (positions.size !== frames.length || frames.some(f => !f[key] || !f.pixelSpacing)) return reject();
        const all = [...doc.measurements, ...(doc.notes ?? [])];
        if (all.some(m => !m || !positions.has(m[key])) ||
            doc.measurements.some(m => !this._validMeasurement(m)) ||
            doc.notes?.some(n => typeof n.text !== 'string')) return reject();
        if ((MeasurementStore.getAll().length || MeasurementStore.getAllNotes().length ||
            MeasurementStore.getTodasDePlano().length) &&
            !confirm('¿Reemplazar todas las mediciones y notas actuales por la lectura importada?')) return;
        MeasurementStore.clearAll();
        let remapped = 0;
        for (const m of doc.measurements) {
            const idx = positions.get(m[key]);
            if (idx !== m.sliceIndex) remapped++;
            const {id, sliceIndex, selected, sopInstanceUID, imageKey, importedFrom, ...data} = m;
            MeasurementStore.add(idx, data);
        }
        for (const n of doc.notes ?? []) MeasurementStore.setNote(positions.get(n[key]), n.text);
        for (const m of planes) {
            const d = MprVolume.getDims();
            MeasurementStore.addEnPlano(m.plano, m.indice, {
                type: m.type, p1: m.p1, p2: m.p2, vertex: m.vertex,
                distanceMm: m.distanceMm, angleDeg: m.angleDeg,
                espaciadoPlano: [d.spacingZ, m.plano === 'coronal' ? d.spacingX : d.spacingY],
                avisosEspaciado: [...d.spacingZWarnings],
            });
        }
        const imported = doc.measurements.length + planes.length;

        // Restaurar el umbral del archivo: medir con otro umbral daría otras cifras
        if (doc.meta?.threshold) {
            ResearchMode.setThreshold(doc.meta.threshold);
            const min = document.getElementById('rpHuMin');
            const max = document.getElementById('rpHuMax');
            if (min) min.value = doc.meta.threshold.huMin ?? '';
            if (max) max.value = doc.meta.threshold.huMax ?? '';
        }

        ViewportLayout.getAll().forEach(vp => vp.render());
        if (typeof ResearchPanel !== 'undefined') ResearchPanel.refresh();

        const bits = [`${imported} medición(es) superpuesta(s)`];
        if (remapped) bits.push(`${remapped} reancladas por identidad de imagen`);
        UI.showToast(bits.join(' · '), 'success', 6000);

        // Dejar claro de quién son las mediciones que se están viendo
        if (doc.meta?.readerId || doc.meta?.measuredAtLocal) {
            UI.showToast(
                `Mostrando la lectura de ${doc.meta.readerId || 'lector sin ID'} ` +
                `(${doc.meta.measuredAtLocal || doc.meta.measuredAt}, ` +
                `app v${doc.meta.appVersion}${doc.meta.researchMode ? '' : ', SIN modo investigación'})`,
                'info', 8000
            );
        }
    },

    /* ── Helper ──────────────────────────────────────── */
    _download(blob, filename) {
        const url = URL.createObjectURL(blob);
        const a   = document.createElement('a');
        a.href     = url;
        a.download = filename;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    },
};
