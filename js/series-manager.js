'use strict';

/* ============================================================
   SeriesManager — Gestiona múltiples series DICOM cargadas
   en la sesión. Permite cambiar entre ellas sin perder las
   otras que ya están en memoria.
   ============================================================ */

const SeriesManager = {
    _series:    [],    // [{ uid, name, frames[], date, modality }]
    _activeIdx: 0,

    // La posición numérica de un corte solo vale dentro de una selección
    // inmutable. Una recarga parcial abre otra pestaña y conserva el original.
    groupKey(f) {
        if (!f.studyInstanceUID || !f.seriesInstanceUID || !f.sopInstanceUID) return null;
        return JSON.stringify([f.studyInstanceUID, f.seriesInstanceUID,
            f.patientID, f.patientName, f.frameOfReferenceUID, f.rows, f.cols,
            f.imageOrientation, f.pixelSpacing, f.localizer]);
    },

    findImage(frame, index) {
        return this._series.findIndex(e => e.frames[index] === frame);
    },

    add(frames) {
        const first = frames[0];
        const key = this.groupKey(first);
        if (!key || frames.some(f => this.groupKey(f) !== key)) return -1;
        const normal = ResearchCore.sliceNormal(first.imageOrientation);
        const spatial = !normal.assumed && frames.every(f => f.imagePosition?.length === 3);
        const position = f => spatial
            ? normal.normal.reduce((sum, v, i) => sum + v * f.imagePosition[i], 0)
            : f.instanceNumber;
        frames.sort((a, b) => position(a) - position(b) ||
            a.sopInstanceUID.localeCompare(b.sopInstanceUID));
        const seriesUid = JSON.stringify([key, frames.map(f => f.imageKey || f.sopInstanceUID)]);
        const existing = this._series.findIndex(s => s.uid === seriesUid);
        if (existing !== -1) return existing;

        const name = first.seriesDesc || first.studyDesc ||
                     `Serie ${this._series.length + 1}`;
        this._series.push({
            uid:      seriesUid,
            name:     name.slice(0, 30),
            frames,
            date:     first.studyDate || '',
            modality: first.modality  || 'CT',
            patient:  first.patientName || 'Anónimo',
        });
        return this._series.length - 1;
    },

    setActive(idx) {
        if (idx < 0 || idx >= this._series.length) return;
        this._activeIdx = idx;
        Storage.dispatch('seriesChanged', { idx, series: this._series[idx] });
    },

    clear() { this._series = []; this._activeIdx = 0; },

    removeActive() {
        if (!this._series.length) return;
        this._series.splice(this._activeIdx, 1);
        this._activeIdx = Math.max(0, Math.min(this._activeIdx, this._series.length - 1));
    },

    getActive()    { return this._series[this._activeIdx] || null; },
    getAll()       { return this._series; },
    getCount()     { return this._series.length; },
    getActiveIdx() { return this._activeIdx; },

    /* ── Renderiza el selector en el panel de thumbnails ── */
    renderTabs() {
        let bar = document.getElementById('seriesTabBar');
        if (!bar) {
            bar = document.createElement('div');
            bar.id = 'seriesTabBar';
            bar.className = 'series-tab-bar';
            const panel = document.getElementById('seriesPanel');
            panel?.insertBefore(bar, panel.firstChild);
        }

        if (this._series.length <= 1) { bar.classList.add('hidden'); return; }
        bar.classList.remove('hidden');

        const esc = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
        const hidden = MetadataPanel.hidden;
        bar.innerHTML = this._series.map((s, i) => `
            <button class="series-tab${i === this._activeIdx ? ' active' : ''}"
                    data-idx="${i}" title="${hidden ? 'Serie ' + (i + 1) : esc(s.patient + ' — ' + s.name)}">
                <span class="series-tab-num">${i + 1}</span>
                <span class="series-tab-name">${hidden ? 'Serie' : esc(s.name)} · ${s.frames.length}</span>
            </button>`).join('');

        bar.querySelectorAll('.series-tab').forEach(btn => {
            btn.addEventListener('click', () => {
                const idx = parseInt(btn.dataset.idx);
                SeriesManager.setActive(idx);
            });
        });
    },
};
