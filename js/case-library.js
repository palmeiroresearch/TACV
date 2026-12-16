'use strict';

/* ============================================================
   CaseLibrary — Biblioteca de estudios DICOM
   Estrategia dual:
     Desktop Chrome/Edge: showDirectoryPicker() → FSA lazy traversal
     Mobile/Firefox/Safari: <input webkitdirectory> → FileList agrupada
   Indexación: solo el header del primer archivo por serie principal
   (sin pixel data, stopTag x7fe00010 + slice 128KB max)
   ============================================================ */

const CaseLibrary = (() => {

    let _index         = [];   // [{folderName, patientName, studyDate, studyDateFmt, studyType, seriesDesc, sliceCount, _handle?}]
    let _rootDir       = null; // FileSystemDirectoryHandle con permiso confirmado esta sesión
    let _storedHandle  = null; // Handle restaurado de IDB, permiso pendiente de confirmar
    let _sesFiles      = null; // Map<folderName, File[]> (webkitdirectory)
    let _selection     = new Map(); // estudio → cabecera e imágenes de la selección local
    let _sessionOnly   = false;
    let _busy          = false;

    // Cache LRU de frames ya parseados — evita re-leer disco y re-parsear DICOM
    const CACHE_MAX  = 5;
    const _frameCache = new Map();  // folderName → DicomFrame[] (insertion order = LRU)

    function _cacheGet(key) {
        if (!_frameCache.has(key)) return null;
        const v = _frameCache.get(key);          // promover a MRU: re-insertar al final
        _frameCache.delete(key); _frameCache.set(key, v);
        return v;
    }
    function _cacheSet(key, frames) {
        _frameCache.delete(key);                 // re-insertar al final si ya existe
        if (_frameCache.size >= CACHE_MAX) {     // evictar el más antiguo (first entry)
            _frameCache.delete(_frameCache.keys().next().value);
        }
        _frameCache.set(key, frames);
    }

    /* ── Init ─────────────────────────────────────────── */
    function init() {
        const modal = document.getElementById('caseLibraryModal');
        modal?.addEventListener('click', (e) => { if (e.target === modal) close(); });

        document.getElementById('clClose')?.addEventListener('click', close);
        document.getElementById('clSearch')?.addEventListener('input', (e) =>
            _renderList(e.target.value));
        document.getElementById('btnClOpenFolder')?.addEventListener('click', _openFolder);
        document.getElementById('btnClRefresh')?.addEventListener('click', _refresh);

        const input = document.getElementById('clDirInput');
        _sessionOnly = input?.hasAttribute('data-session-only');
        input?.addEventListener('change', (e) => {
            if (!e.target.files?.length) return;
            if (_sessionOnly) _indexSession(Array.from(e.target.files));
            else _indexFromFileList(e.target.files);
        });
        if (_sessionOnly) return;

        Storage.loadLibraryIndex().then(cached => {
            if (cached?.length) {
                _index = cached;
                _renderList('');
                // Si el índice no tiene studyType, necesita reindexación
                if (cached[0] && cached[0].studyType === undefined) {
                    UI.showToast('Reindexar para ver tipo de estudio (botón ⟳)', 'info', 5000);
                }
            }
        });

        // Restaurar handle de sesión anterior — si ya tiene permiso, listo; si no, se pide al cargar
        Storage.loadRootHandle().then(async (handle) => {
            if (!handle) return;
            try {
                const perm = await handle.queryPermission({ mode: 'read' });
                if (perm === 'granted') _rootDir = handle;
                else                    _storedHandle = handle;
            } catch { _storedHandle = handle; }
        });
    }

    /* ── Open / Close / Toggle ────────────────────────── */
    function open() {
        const search = document.getElementById('clSearch');
        if (search) {
            search.disabled = MetadataPanel.hidden;
            if (search.disabled) search.value = '';
            _renderList(search.value);
        }
        document.getElementById('caseLibraryModal')?.classList.remove('hidden');
        setTimeout(() => document.getElementById('clSearch')?.focus(), 80);
    }

    function close() {
        document.getElementById('caseLibraryModal')?.classList.add('hidden');
    }

    function toggle() {
        document.getElementById('caseLibraryModal')?.classList.contains('hidden')
            ? open() : close();
    }

    /* ── Abrir carpeta ────────────────────────────────── */
    async function _openFolder() {
        // Electron ofrece showDirectoryPicker aunque sus permisos no estén
        // concedidos. El selector de archivos solo expone la carpeta elegida.
        if (_sessionOnly) {
            if (_busy) return;
            const input = document.getElementById('clDirInput');
            input.value = '';
            input.click();
            return;
        }
        if (window.showDirectoryPicker) {
            try {
                const handle = await window.showDirectoryPicker({ mode: 'readwrite' });
                _rootDir = handle;
                Storage.saveRootHandle(handle);
                await _indexFromDirHandle(handle);
            } catch (e) {
                if (e.name !== 'AbortError') UI.showToast('Error al abrir la carpeta', 'error');
            }
        } else {
            document.getElementById('clDirInput')?.click();
        }
    }

    /* ── Reindexar (reusar handle guardado si es posible) */
    async function _refresh() {
        if (_sessionOnly) return _openFolder();
        if (_rootDir) { await _indexFromDirHandle(_rootDir); return; }

        const candidate = _storedHandle || await Storage.loadRootHandle();
        if (candidate) {
            try {
                let perm = await candidate.queryPermission({ mode: 'read' });
                if (perm !== 'granted') perm = await candidate.requestPermission({ mode: 'read' });
                if (perm === 'granted') {
                    _rootDir = candidate;
                    _storedHandle = null;
                    await _indexFromDirHandle(_rootDir);
                    return;
                }
            } catch {}
        }
        _openFolder();
    }

    /* ── Indexar via File System Access API ───────────── */
    async function _indexFromDirHandle(rootHandle) {
        let total = 0;
        for await (const [, h] of rootHandle.entries()) {
            if (h.kind === 'directory') total++;
        }

        const entries = [];
        let done = 0;
        _showProgress(0, total);

        for await (const [folderName, patientHandle] of rootHandle.entries()) {
            if (patientHandle.kind !== 'directory') continue;
            try {
                const entry = await _indexOnePatientFSA(folderName, patientHandle);
                if (entry) entries.push(entry);
            } catch {}
            _showProgress(++done, total);
        }

        _finalize(entries);
    }

    async function _indexOnePatientFSA(folderName, patientHandle) {
        // Nivel 2: Study UID (normalmente 1 carpeta)
        let studyHandle = null;
        for await (const [, h] of patientHandle.entries()) {
            if (h.kind === 'directory') { studyHandle = h; break; }
        }
        if (!studyHandle) return null;

        // Nivel 3: Series — la que tiene más archivos es la CT principal
        let mainHandle = null, maxCount = 0;
        for await (const [, sh] of studyHandle.entries()) {
            if (sh.kind !== 'directory') continue;
            let n = 0;
            for await (const _ of sh.entries()) n++;
            if (n > maxCount) { maxCount = n; mainHandle = sh; }
        }
        if (!mainHandle || maxCount < 2) return null;

        // Primer archivo de la serie principal → header only
        let firstFile = null;
        for await (const [, fh] of mainHandle.entries()) {
            if (fh.kind === 'file' && DicomLoader.isCandidate(fh)) { firstFile = await fh.getFile(); break; }
        }
        if (!firstFile) return null;

        const meta = DicomBridge.parseHeaderOnly(await firstFile.slice(0, 131072).arrayBuffer());

        // Leer metadatos del caso si existen (tac-meta.json en la carpeta del paciente)
        let caseMeta = {};
        try {
            const metaFH = await patientHandle.getFileHandle('tac-meta.json');
            caseMeta = JSON.parse(await (await metaFH.getFile()).text());
        } catch (_) {}

        return _makeEntry(folderName, meta, maxCount, mainHandle, caseMeta);
    }

    // Demo local. La carpeta puede contener archivos sueltos o cualquier
    // número de subcarpetas. Identificamos la serie por su cabecera DICOM.
    async function _indexSession(files) {
        if (_busy) return;
        _busy = true;
        const studies = new Map();
        let skipped = 0;
        try {
            const candidates = files.filter(f =>
                !f.webkitRelativePath.split('/').some(p => p.startsWith('.') || p === '__MACOSX') &&
                DicomLoader.isCandidate(f));
            _showProgress(0, candidates.length, 'archivos');
            for (const [i, file] of candidates.entries()) {
                if (i % 20 === 0) _showProgress(i, candidates.length, 'archivos');
                let meta;
                try {
                    for (const limit of [131072, 2097152]) {
                        meta = DicomBridge.parseHeaderOnly(await file.slice(0, limit).arrayBuffer());
                        if (meta?.hasPixels || file.size <= limit) break;
                    }
                } catch { /* Se informa el total de archivos omitidos al terminar. */ }
                if (!meta?.hasPixels || !meta.studyInstanceUID || !meta.seriesInstanceUID ||
                    !meta.sopInstanceUID) { skipped++; continue; }
                if (meta.localizer) continue;
                const study = JSON.stringify([meta.patientID, meta.patientName, meta.studyInstanceUID]);
                if (!studies.has(study)) studies.set(study, new Map());
                const series = studies.get(study);
                if (!series.has(meta.seriesInstanceUID)) {
                    series.set(meta.seriesInstanceUID, { meta, images: new Map() });
                }
                series.get(meta.seriesInstanceUID).images.set(meta.sopInstanceUID, file);
            }

            const entries = [];
            const selection = new Map();
            for (const [key, series] of studies) {
                // Igual que en la web, abrir la serie principal de cada estudio.
                const [main] = [...series.values()].sort((a, b) => b.images.size - a.images.size);
                const entry = _makeEntry(key, main.meta, main.images.size, null);
                entry.patientName = _fmtName(main.meta.patientName);
                entry.label = _index.find(old => old.folderName === key)?.label ?? '';
                entries.push(entry);
                selection.set(key, main);
            }
            if (!entries.length) {
                _renderList(document.getElementById('clSearch').value);
                UI.showToast('No se encontraron imágenes DICOM válidas. Selecciona una carpeta descomprimida.', 'warning', 6500);
                return;
            }
            _selection = selection;
            document.getElementById('clSearch').value = '';
            _finalize(entries);
            if (skipped) UI.showToast('Archivos sin cabecera DICOM válida o sin identificadores: ' + skipped, 'warning', 6000);
        } finally {
            _busy = false;
        }
    }

    async function _loadSession(entry) {
        if (_busy) return;
        const source = _selection.get(entry.folderName);
        if (!source) return;
        _busy = true;
        UI.showLoadingBar();
        try {
            const frames = await DicomLoader.loadFiles([...source.images.values()], {
                onProgress: (n, total) => UI.updateLoadingBar(n, total),
            });
            const { meta, images } = source;
            if (frames.length !== images.size || new Set(frames.map(f => f.sopInstanceUID)).size !== images.size ||
                frames.some(f => !images.has(f.sopInstanceUID) || f.studyInstanceUID !== meta.studyInstanceUID ||
                    f.seriesInstanceUID !== meta.seriesInstanceUID || f.patientID !== meta.patientID ||
                    f.patientName !== (meta.patientName || 'Anónimo'))) {
                UI.showToast('La serie cambió o está incompleta. Vuelve a seleccionar la carpeta.', 'error', 7000);
                return;
            }
            close();
            activateFrames(frames);
        } catch {
            UI.showToast('No se pudo leer el estudio. Vuelve a seleccionar la carpeta.', 'error', 7000);
        } finally {
            UI.hideLoadingBar();
            _busy = false;
        }
    }

    /* ── Indexar via webkitdirectory FileList ─────────── */
    async function _indexFromFileList(fileList) {
        _sesFiles = new Map();

        // Agrupar por paciente/serie según webkitRelativePath
        // Estructura esperada: root/patient/study/series/file.dcm (5 partes)
        const byPatient = new Map();
        for (const file of fileList) {
            if (!DicomLoader.isCandidate(file)) continue;
            const parts = (file.webkitRelativePath || file.name).split('/');
            if (parts.length < 5) continue;
            const patientKey = parts[1];
            const seriesKey  = parts.slice(1, 4).join('/');
            if (!byPatient.has(patientKey)) byPatient.set(patientKey, new Map());
            if (!byPatient.get(patientKey).has(seriesKey))
                byPatient.get(patientKey).set(seriesKey, []);
            byPatient.get(patientKey).get(seriesKey).push(file);
        }

        const total = byPatient.size;
        let done = 0;
        const entries = [];
        _showProgress(0, total);

        for (const [patientKey, seriesMap] of byPatient) {
            let mainFiles = null, maxCount = 0;
            for (const [, files] of seriesMap) {
                if (files.length > maxCount) { maxCount = files.length; mainFiles = files; }
            }
            if (mainFiles && maxCount >= 2) {
                _sesFiles.set(patientKey, mainFiles);
                const meta = DicomBridge.parseHeaderOnly(
                    await mainFiles[0].slice(0, 131072).arrayBuffer());
                entries.push(_makeEntry(patientKey, meta, maxCount, null));
            }
            _showProgress(++done, total);
        }

        _finalize(entries);
    }

    /* ── Cargar caso en el viewer ─────────────────────── */
    async function _loadCase(entry) {
        if (_sessionOnly) return _loadSession(entry);
        close();

        // ── 1. In-memory cache: instantáneo ──────────────────────
        if (!entry.cacheKey || !entry.source) {
            UI.showToast('Reindexa la biblioteca para verificar las imágenes de este estudio.', 'warning');
            return;
        }
        const matches = f => JSON.stringify([f.studyInstanceUID, f.seriesInstanceUID,
            f.patientID, f.patientName]) === JSON.stringify(entry.source);
        const cached = _cacheGet(entry.cacheKey);
        if (cached?.every(matches)) {
            activateFrames(cached);
            return;
        }

        // ── 2. IDB frame cache: sin permisos de archivo ───────────
        //    Persiste entre sesiones → resuelve el problema mobile
        const idbFrames = await Storage.loadFrameCache(entry.cacheKey);
        if (idbFrames?.length && idbFrames.every(f => f.imageKey && matches(f))) {
            _cacheSet(entry.cacheKey, idbFrames);   // calentar in-memory también
            activateFrames(idbFrames);
            return;
        }

        // ── 3. Cache miss: colectar File[] ───────────────────────
        let files = null;

        if (entry._handle) {
            files = [];
            for await (const [, fh] of entry._handle.entries()) {
                if (fh.kind === 'file') files.push(await fh.getFile());
            }
        } else if (_sesFiles?.has(entry.folderName)) {
            files = _sesFiles.get(entry.folderName);
        } else if (_rootDir) {
            try { files = await _collectFromRoot(_rootDir, entry.folderName); } catch {}
        } else if (_storedHandle) {
            try {
                const perm = await _storedHandle.requestPermission({ mode: 'read' });
                if (perm === 'granted') {
                    _rootDir = _storedHandle;
                    _storedHandle = null;
                    files = await _collectFromRoot(_rootDir, entry.folderName);
                }
            } catch {}
        }

        if (!files?.length) {
            UI.showToast('Sin acceso a los archivos — usa el botón Reindexar (⟳)', 'warning');
            return;
        }

        // ── Parsear, cachear y activar ────────────────────────────
        document.getElementById('welcomeScreen')?.remove();
        UI.showLoadingBar();

        const allFrames = await DicomLoader.loadFiles(files, {
            onProgress:    (loaded, total) => UI.updateLoadingBar(loaded, total),
        });

        UI.hideLoadingBar();

        if (!allFrames?.length) return;
        if (!allFrames.every(matches)) {
            UI.showToast('El contenido de la carpeta cambió. Reindexa la biblioteca.', 'error');
            return;
        }
        if (allFrames.every(f => f.imageKey)) {
            _cacheSet(entry.cacheKey, allFrames);
            Storage.saveFrameCache(entry.cacheKey, allFrames);  // persiste entre sesiones
        }
        activateFrames(allFrames);
    }

    async function _collectFromRoot(rootHandle, folderName) {
        const patientHandle = await rootHandle.getDirectoryHandle(folderName);
        let studyHandle = null;
        for await (const [, h] of patientHandle.entries()) {
            if (h.kind === 'directory') { studyHandle = h; break; }
        }
        if (!studyHandle) return [];

        let mainHandle = null, maxCount = 0;
        for await (const [, sh] of studyHandle.entries()) {
            if (sh.kind !== 'directory') continue;
            let n = 0;
            for await (const _ of sh.entries()) n++;
            if (n > maxCount) { maxCount = n; mainHandle = sh; }
        }
        if (!mainHandle) return [];

        const files = [];
        for await (const [, fh] of mainHandle.entries()) {
            if (fh.kind === 'file') files.push(await fh.getFile());
        }
        return files;
    }

    /* ── Render ───────────────────────────────────────── */
    function _renderList(filter) {
        const body  = document.getElementById('clBody');
        const count = document.getElementById('clCount');
        if (!body) return;

        if (!_index.length) {
            body.innerHTML = '<div class="cl-empty">Abra una carpeta de casos para comenzar.</div>';
            if (count) count.textContent = '';
            return;
        }

        const hidden = MetadataPanel.hidden;
        if (hidden) filter = '';
        const q = (filter || '').trim().toLowerCase();
        const filtered = q
            ? _index.filter(e =>
                e.patientName.toLowerCase().includes(q) ||
                e.studyDateFmt.includes(q) ||
                e.studyDate.includes(q) ||
                e.studyType.toLowerCase().includes(q) ||
                (e.label || '').toLowerCase().includes(q))
            : _index;

        if (count) {
            count.textContent = filtered.length === _index.length
                ? (_index.length === 1 ? '1 estudio' : `${_index.length} estudios`)
                : `${filtered.length} de ${_index.length}`;
        }

        if (!filtered.length) {
            body.innerHTML = `<div class="cl-empty">Sin resultados para "<strong>${_esc(filter)}</strong>"</div>`;
            return;
        }

        body.innerHTML = filtered.map((e,i) => hidden ? `
            <div class="cl-case">
                <div class="cl-case-info">
                    <div class="cl-case-name">Estudio ${i+1}</div>
                    <div class="cl-case-meta">${e.sliceCount} imágenes</div>
                </div>
                <button class="cl-case-open">Abrir</button>
            </div>` : `
            <div class="cl-case">
                <div class="cl-case-info">
                    <div class="cl-case-name">${_esc(e.patientName)}</div>
                    ${e.studyType ? `<div class="cl-case-type">${_esc(e.studyType)}</div>` : ''}
                    <div class="cl-case-meta">${_esc(e.studyDateFmt || '—')} · ${e.sliceCount} sl</div>
                    <div class="cl-case-label-row">
                        <span class="cl-case-label${e.label ? '' : ' cl-case-label--empty'}">
                            ${e.label ? `🏷 ${_esc(e.label)}` : '<span class="cl-label-placeholder">+ Diagnóstico</span>'}
                        </span>
                        <button class="cl-label-edit" title="Editar diagnóstico">✎</button>
                    </div>
                </div>
                <button class="cl-case-open">Abrir</button>
            </div>`).join('');

        body.querySelectorAll('.cl-case').forEach((row, i) => {
            row.querySelector('.cl-case-open')?.addEventListener('click', (e) => {
                e.stopPropagation(); _loadCase(filtered[i]);
            });
            row.addEventListener('dblclick', () => _loadCase(filtered[i]));
            if (!hidden) _bindLabelEdit(row, filtered, i);
        });
    }

    /* ── Edición de label in-place (sin re-renderizar la lista) ── */
    function _bindLabelEdit(row, list, idx) {
        row.querySelector('.cl-label-edit')?.addEventListener('click', (e) => {
            e.stopPropagation();
            const labelRow = row.querySelector('.cl-case-label-row');
            const cur = list[idx].label || '';

            labelRow.innerHTML = `
                <input class="cl-label-input" type="text" value="${_esc(cur)}"
                       placeholder="Diagnóstico / hallazgo principal" maxlength="120">
                <button class="cl-label-save" type="button">✓</button>`;
            const input = labelRow.querySelector('.cl-label-input');
            input.focus(); input.select();

            // Restaura la fila de label in-place con el valor indicado
            const restore = (v) => {
                list[idx].label = v;
                labelRow.innerHTML = `
                    <span class="cl-case-label${v ? '' : ' cl-case-label--empty'}">
                        ${v ? `🏷 ${_esc(v)}` : '<span class="cl-label-placeholder">+ Diagnóstico</span>'}
                    </span>
                    <button class="cl-label-edit" title="Editar diagnóstico">✎</button>`;
                _bindLabelEdit(row, list, idx);
            };

            let committed = false;
            const commit = () => {
                if (committed) return;
                committed = true;
                const v = input.value.trim();
                restore(v);
                _saveCaseLabel(list[idx].folderName, v);
            };
            const cancel = () => {
                if (committed) return;
                committed = true;
                restore(cur); // descarta cambios sin guardar
            };

            labelRow.querySelector('.cl-label-save').addEventListener('click', (ev) => {
                ev.stopPropagation(); commit();
            });
            input.addEventListener('keydown', (ev) => {
                ev.stopPropagation();
                if (ev.key === 'Enter')  { ev.preventDefault(); commit();  return; }
                if (ev.key === 'Escape') { ev.preventDefault(); cancel();  return; }
            });
            input.addEventListener('blur', () => setTimeout(commit, 150));
        });
    }

    /* ── Progress bar ─────────────────────────────────── */
    function _showProgress(done, total, unit = 'casos') {
        const body = document.getElementById('clBody');
        if (!body) return;
        const pct = total ? Math.round(done / total * 100) : 0;
        body.innerHTML = `
            <div class="cl-progress">
                <div class="cl-progress-msg">Indexando ${done} / ${total} ${unit}...</div>
                <div class="cl-progress-bar">
                    <div class="cl-progress-fill" style="width:${pct}%"></div>
                </div>
            </div>`;
    }

    /* ── Helpers ──────────────────────────────────────── */
    function _makeEntry(folderName, meta, sliceCount, handle, caseMeta = {}) {
        return {
            folderName,
            // Cada reindexación tiene su propio espacio, incluso entre raíces homónimas.
            cacheKey: crypto.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-'),
            source: meta?.studyInstanceUID && meta.seriesInstanceUID ? [
                meta.studyInstanceUID, meta.seriesInstanceUID, meta.patientID, meta.patientName || 'Anónimo'
            ] : null,
            patientName:  _fmtName(meta?.patientName || folderName),
            studyDate:    meta?.studyDate || '',
            studyDateFmt: _fmtDate(meta?.studyDate || ''),
            studyType:    _fmtStudyType(meta?.studyDesc, meta?.bodyPart, meta?.modality),
            seriesDesc:   meta?.seriesDesc || '',
            sliceCount,
            label:        caseMeta.label ?? '',
            _handle: handle,
        };
    }

    function _saveCaseLabel(folderName, label) {
        // 1. Actualizar índice en memoria
        const entry = _index.find(c => c.folderName === folderName);
        if (entry) entry.label = label;
        if (_sessionOnly) return;

        // 2. Persistir en IDB (siempre, incluso en mobile)
        // tac-meta.json se escribe solo al re-indexar (botón ⟳), no aquí,
        // para que herramientas de live-reload no detecten el cambio y recarguen la página.
        Storage.saveLibraryIndex(_index.map(({ _handle, ...rest }) => rest));
    }

    function _finalize(entries) {
        _index = entries.sort((a, b) => b.studyDate.localeCompare(a.studyDate));
        // Persistir solo datos serializables (sin _handle)
        if (!_sessionOnly) Storage.saveLibraryIndex(_index.map(({ _handle, ...rest }) => rest));
        _renderList(document.getElementById('clSearch')?.value || '');
    }

    function _fmtStudyType(studyDesc, bodyPart, modality) {
        // Prioridad: Study Description > Body Part Examined
        const raw = (studyDesc || bodyPart || '').trim();
        if (!raw) return '';
        // Normalizar a Title Case limpio
        return raw.split(/\s+/)
            .map(w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
            .join(' ');
    }

    function _fmtName(dicomPN) {
        if (!dicomPN) return 'Anónimo';
        return dicomPN.split('^')
            .map(s => s.trim()).filter(Boolean)
            .map(s => s.charAt(0).toUpperCase() + s.slice(1).toLowerCase())
            .join(' ');
    }

    function _fmtDate(d) {
        if (!d || d.length < 8) return '';
        return `${d.slice(6, 8)}/${d.slice(4, 6)}/${d.slice(0, 4)}`;
    }

    function _esc(s) {
        return String(s)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;')
            .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }

    // `rescan` es _refresh tal cual: lo que hace el botón de reindexar. Se
    // expone para que el panel del servidor pueda hacer aparecer el caso
    // recién descargado sin que nadie tenga que pulsar nada.
    return Object.freeze({ init, open, close, toggle, rescan: _refresh });
})();
