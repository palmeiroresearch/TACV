'use strict';

/* ============================================================
   app.js — Punto de entrada: init, orquestación, eventos globales
   ============================================================ */

(async function init() {
    /* Cartel informativo en iOS — fixed sobre el status bar, no afecta
       al grid.

       Se arma con lo que REALMENTE falta. Antes decia siempre «MPR y
       filtros avanzados desactivados», y desde que los filtros se
       deciden sondeando la GPU eso podia ser mentira: en un iPad que
       los aguanta, el cartel negaba un boton que estaba ahi. Un aviso
       que miente se deja de leer, y con el se dejan de leer los que si
       importan. */
    if (typeof Capabilities !== 'undefined' && Capabilities.isIOS) {
        const falta = [];
        if (typeof SoporteGL !== 'undefined') {
            if (!SoporteGL.mpr())     falta.push('MPR');
            if (!SoporteGL.filtros()) falta.push('filtros avanzados');
        }
        /* La pista de W/L va siempre: en iOS no hay boton derecho, y
           eso no depende de la GPU de nadie. */
        const banner = document.createElement('div');
        banner.className = 'caps-warning';
        banner.textContent = 'iPad/iOS: ' +
            (falta.length ? falta.join(' y ') + ' desactivados · ' : '') +
            'W/L: herramienta W + arrastrar';
        document.body.appendChild(banner);
    }

    // Storage + session ID
    await Storage.initDB();
    const sessionId = 'session_' + Date.now();
    MeasurementStore.init(sessionId);
    await MeasurementStore.restore(sessionId);

    // Layout inicial
    ViewportLayout.init('1x1');

    // Metadata panel — la lógica de collapse en táctiles está en MetadataPanel.init()
    MetadataPanel.init();

    // Measurements panel
    MeasurementsPanel.init();

    // Histogram panel
    HistogramPanel.init();

    // Research panel — se inicializa antes que ResearchMode para que el
    // modo pueda refrescarlo al restaurar su estado desde localStorage
    ResearchPanel.init();

    // Análisis automático de asimetría (no funciona en modo investigación)
    DetectorPanel.init();
    Detector.init();

    // Panel del servidor PACS. Necesita la pasarela de la app de escritorio;
    // en la web se abre, lo explica y no hace nada más.
    PacsPanel.init();

    // Case library
    CaseLibrary.init();

    // Worker pool para parseo DICOM
    DicomLoader.init();

    // Toolbar buttons
    UI.wireToolbar();
    UI.applySettings();

    // Modo investigación — después de wireToolbar(), porque necesita que los
    // controles de filtros existan para poder bloquearlos. Si estaba activo
    // en la sesión anterior, se reaplica el bloqueo aquí.
    ResearchMode.init();

    // Tool inicial
    ToolState.setTool(TOOL_IDS.POINTER);

    // Preset inicial: restaurar el último usado o usar el predeterminado
    const savedPreset = Storage.getSettings().activePreset || DEFAULT_PRESET;
    const presetSel = document.getElementById('presetSelect');
    if (presetSel) presetSel.value = savedPreset;

    // Keyboard shortcuts globales
    document.addEventListener('keydown', (e) => {
        // No interceptar cuando el foco está en un campo de texto
        if (e.target.tagName === 'TEXTAREA' || e.target.tagName === 'INPUT') return;
        if ((e.ctrlKey || e.metaKey) && e.key === 'b') {
            e.preventDefault();
            CaseLibrary.toggle();
            return;
        }
        ToolState.onKeyDown(e);
    });

    // Navegar slices (desde ToolState / SeriesPanel)
    Storage.on('navigateSlice', ({ delta }) => {
        SeriesPanel.navigateDelta(delta);
    });

    // Cambio de serie (desde SeriesManager tabs)
    Storage.on('seriesChanged', ({ idx }) => {
        _activateSeries(idx);
        SeriesManager.renderTabs();
    });

    // Drag-drop + file picker
    DicomLoader.setupDragDrop(loadFiles);

    // Restaurar sesión si existe
    const session = await Storage.loadSession();
    if (session) {
        applySession(session);
    }

    // Service Worker
    registerSW();

    console.log(`TAC Viewer v${APP_VERSION} — listo`);
})();

/* ── Activar frames ya parseados (sin I/O ni parsing) ─── */
function activateFrames(allFrames) {
    if (!allFrames?.length) {
        UI.showToast('No se encontraron frames DICOM válidos', 'error');
        return -1;
    }
    const byUID = new Map();
    const seen = new Map();
    for (const frame of allFrames) {
        const key = SeriesManager.groupKey(frame);
        if (!key || seen.has(frame.sopInstanceUID)) {
            UI.showToast('Carga cancelada. Faltan identificadores DICOM o hay imágenes duplicadas.', 'error', 8000);
            return -1;
        }
        seen.set(frame.sopInstanceUID, key);
        if (!byUID.has(key)) byUID.set(key, []);
        byUID.get(key).push(frame);
    }

    document.getElementById('welcomeScreen')?.remove();
    let firstSeriesIdx = -1;
    byUID.forEach((frames) => {
        const idx = SeriesManager.add(frames);
        if (firstSeriesIdx === -1) firstSeriesIdx = idx;
    });

    SeriesManager.renderTabs();
    _activateSeries(firstSeriesIdx === -1 ? 0 : firstSeriesIdx);
    document.getElementById('btnCloseStudy')?.classList.remove('hidden');

    const total      = allFrames.length;
    const seriesCount = byUID.size;
    UI.showToast(
        `${total} imágenes${seriesCount > 1 ? ` en ${seriesCount} series` : ''}`,
        'success', 3500
    );
    return firstSeriesIdx;
}

/* ── Cargar archivos DICOM (desde disco) ────────────────── */
async function loadFiles(files) {
    UI.showLoadingBar();
    let allFrames;
    try {
        allFrames = await DicomLoader.loadFiles(files, {
            onProgress: (loaded, total) => UI.updateLoadingBar(loaded, total),
        });
    } finally {
        UI.hideLoadingBar();
    }
    if (allFrames.length) activateFrames(allFrames);
}

/* ── Snapshot / restore del estado visual de un viewport ── */
function _snapshotViewportState(vp) {
    const s = vp.state;
    return {
        sliceIndex:           s.sliceIndex       ?? 0,
        windowWidth:          s.windowWidth,
        windowCenter:         s.windowCenter,
        zoom:                 s.zoom             ?? 1,
        panX:                 s.panX             ?? 0,
        panY:                 s.panY             ?? 0,
        flipH:                s.flipH            ?? false,
        flipV:                s.flipV            ?? false,
        rotation:             s.rotation         ?? 0,
        colorMapId:           s.colorMapId       || 'grayscale',
        presetId:             s.presetId         || DEFAULT_PRESET,
        isMultiWindowEnabled: s.isMultiWindowEnabled ?? false,
        tvEnabled:            s.tvEnabled        ?? false,
        abMode:               s.abMode           ?? false,
        isSuperResEnabled:    s.isSuperResEnabled ?? false,
        bicubicEnabled:       s.bicubicEnabled    ?? false,
        usmEnabled:           s.usmEnabled        ?? false,
        bilateralEnabled:     s.bilateralEnabled  ?? false,
        anisoEnabled:         s.anisoEnabled      ?? false,
        claheEnabled:         s.claheEnabled      ?? false,
        retinexEnabled:       s.retinexEnabled    ?? false,
    };
}

function _restoreViewportState(vp, saved) {
    // Con el modo investigación activo, restaurar el estado de una serie
    // visitada antes NO puede reactivar procesamiento que altere valores.
    const research = (typeof ResearchMode !== 'undefined') && ResearchMode.isActive();
    const allow = (key, value) => (research && RESEARCH_BLOCKED_FILTERS.includes(key))
        ? false : value;

    Object.assign(vp.state, {
        windowWidth:          saved.windowWidth,
        windowCenter:         saved.windowCenter,
        presetId:             saved.presetId || DEFAULT_PRESET,
        zoom:                 saved.zoom,
        panX:                 saved.panX,
        panY:                 saved.panY,
        flipH:                saved.flipH,
        flipV:                saved.flipV,
        rotation:             saved.rotation ?? 0,
        colorMapId:           saved.colorMapId || 'grayscale',
        isMultiWindowEnabled: saved.isMultiWindowEnabled,
        abMode:               saved.abMode,
        tvEnabled:         allow('tvEnabled',         saved.tvEnabled),
        isSuperResEnabled: allow('isSuperResEnabled', saved.isSuperResEnabled),
        bicubicEnabled:    allow('bicubicEnabled',    saved.bicubicEnabled),
        usmEnabled:        allow('usmEnabled',        saved.usmEnabled),
        bilateralEnabled:  allow('bilateralEnabled',  saved.bilateralEnabled),
        anisoEnabled:      allow('anisoEnabled',      saved.anisoEnabled),
        claheEnabled:      allow('claheEnabled',      saved.claheEnabled),
        retinexEnabled:    allow('retinexEnabled',    saved.retinexEnabled),
    });
    // Sincronizar el preset select con el W/L restaurado
    const presetSel = document.getElementById('presetSelect');
    if (presetSel && saved.presetId) presetSel.value = saved.presetId;
    // Sincronizar botones toggle de la toolbar
    if (typeof UI !== 'undefined') UI.syncToolbarToViewport(vp);
}

/* ── Activar una serie por índice en SeriesManager ─────── */
// _currentSeriesUid se trackea independientemente porque cuando llega
// el evento 'seriesChanged', SeriesManager._activeIdx ya cambió y
// getActive() devuelve la serie NUEVA, no la que se estaba dejando.
let _seriesActivating = false;
let _currentSeriesUid = null;

/**
 * Activa una serie, y se asegura de que un fallo no deje la app muerta.
 *
 * El cerrojo `_seriesActivating` existe para que una activacion no se
 * reentre a si misma. Pero se soltaba en la ULTIMA linea de la funcion,
 * asi que cualquier excepcion por el camino lo dejaba echado PARA
 * SIEMPRE: a partir de ahi todas las llamadas salian por el `return` de
 * la primera linea, y entonces
 *
 *   · la tira de cortes no se vuelve a construir,
 *   · no se puede cambiar de serie,
 *   · y en pantalla queda el fotograma de vista previa que
 *     `loadFiles` pinta antes de activar nada — con el contador en
 *     «1 / 1», asi que tampoco se puede pasar de corte.
 *
 * Desde fuera eso se ve como «la barra de cortes desaparecio y no puedo
 * avanzar», sin ningun error a la vista. Y si lo que fallo vuelve a
 * fallar al recargar —memoria del dispositivo, un ajuste guardado, una
 * API que ese navegador no trae— se repite en cada arranque, que es por
 * lo que cerrar la aplicacion y volver a abrirla no arreglaba nada.
 *
 * El `finally` suelta el cerrojo pase lo que pase. El `catch` ENSENYA el
 * fallo: callarlo es lo que impedia saber que habia pasado.
 */
// Al cambiar el foco, no sobrescribir el corte que ya muestra esa celda.
function focusImage(vp) {
    if (_seriesActivating || !vp?.state?.frame) return;
    const { frame, sliceIndex } = vp.state;
    const idx = SeriesManager.findImage(frame, sliceIndex);
    if (idx < 0) return;
    if (SeriesManager.getAll()[idx].uid !== _currentSeriesUid) {
        _activateSeries(idx, true);
    } else {
        SeriesPanel.selectIndex(sliceIndex);
        MetadataPanel.show(frame);
        vp._updateStatusBar();
        Storage.dispatch('sliceChanged', { index: sliceIndex });
    }
}

function _activateSeries(idx, keepImage = false) {
    if (_seriesActivating) return;
    _seriesActivating = true;
    try {
        _activarSerie(idx, keepImage);
    } catch (e) {
        console.error('Fallo al activar la serie:', e);
        UI.showToast(
            'No se pudo abrir la serie: ' + (e?.message || e) +
            ' — proba con otra disposicion o volve a cargar el caso.',
            'error', 12000);
    } finally {
        _seriesActivating = false;
    }
}

function _activarSerie(idx, keepImage) {
    SeriesPanel.stopCine();
    ToolState.cancelInteraction();
    const leavingEntry = SeriesManager.getAll().find(e => e.uid === _currentSeriesUid);
    if (ViewportLayout.getActive()?.mprPlane && ViewportLayout.getActive().mprPlane !== 'axial') {
        ToolState.setActiveViewport(ViewportLayout.getAll()[0]);
    }
    const vp = ViewportLayout.getActive();
    if (leavingEntry && vp?.state.frame === leavingEntry.frames[vp?.state.sliceIndex]) {
        leavingEntry.viewState = _snapshotViewportState(vp);
    }
    MeasurementStore.saveForSeries(_currentSeriesUid);

    SeriesManager.setActive(idx);
    const entry = SeriesManager.getActive();
    if (!entry) return;   // el `finally` de arriba suelta el cerrojo
    const series = entry.frames;

    _currentSeriesUid = entry.uid;
    SeriesPanel.init(series);
    MeasurementStore.loadForSeries(entry.uid);
    if (vp) {
        if (keepImage) {
            SeriesPanel.selectIndex(vp.state.sliceIndex);
            vp._updateStatusBar();
        } else if (entry.viewState) {
            // Serie visitada antes: restaurar al punto exacto donde se dejó
            const si = Math.min(entry.viewState.sliceIndex, series.length - 1);
            vp.loadFrame(series[si], si, series.length);
            _restoreViewportState(vp, entry.viewState);
            // Sincronizar panel lateral con el slice restaurado (sin recargar el frame)
            SeriesPanel._activeIndex = si;
            SeriesPanel.setActive(si);
            SeriesPanel._updateCounter(si);
        } else {
            // Primera visita: aplicar preset guardado y encuadrar
            vp.loadFrame(series[0], 0, series.length);
            const preset = Storage.getSettings().activePreset || DEFAULT_PRESET;
            vp.applyPreset(preset);
            vp.fitToWindow();
        }
        vp.render();
    }

    MetadataPanel.show(vp?.state.frame || series[0]);
    Storage.dispatch('sliceChanged', { index: SeriesPanel.getActiveIndex() });

    /* Si el volumen no cabe en memoria, se sigue sin MPR y se dice.
       Callarlo dejaria el coronal y el sagital en negro sin motivo
       visible, y nadie relacionaria eso con el tamanyo de la serie. */
    if (!MprVolume.setSeries(series) && MprVolume.avisoDeMemoria) {
        UI.showToast(MprVolume.avisoDeMemoria, 'warning', 9000);
    }

    // Derivar el código de caso anonimizado del StudyInstanceUID de esta serie
    ResearchPanel.onSeriesActivated(series[0]);

    // Forzar re-render de viewports MPR (coronal/sagital) para que reconstruyan
    // el volumen de la nueva serie — la textura 3D se re-sube en buildForContext.
    ViewportLayout.getAll().forEach(v => {
        if (v !== vp) v.render();
    });

    Storage.saveSession({
        sliceIndex:   vp?.state.sliceIndex  ?? 0,
        windowWidth:  vp?.state.windowWidth,
        windowCenter: vp?.state.windowCenter,
        zoom: vp?.state.zoom ?? 1,
        panX: vp?.state.panX ?? 0,
        panY: vp?.state.panY ?? 0,
    });
}

/* ── Cerrar serie activa (o todo si es la única) ─────────── */
function closeAll() {
    SeriesPanel.stopCine();

    if (SeriesManager.getCount() > 1) {
        // Quedan más series: descartar mediciones de la activa, eliminarla y cambiar a la adyacente
        const removedUid = SeriesManager.getActive()?.uid;
        const removed = SeriesManager.getActive().frames;
        for (const cell of ViewportLayout.getAll()) {
            if (cell.state.frame && removed.includes(cell.state.frame)) cell.clearFrame();
        }
        MeasurementStore.discardForSeries(removedUid);
        MeasurementStore.clearAll();
        _currentSeriesUid = null; // evitar que _activateSeries guarde bajo uid eliminado
        SeriesManager.removeActive();
        SeriesManager.renderTabs();
        _activateSeries(SeriesManager.getActiveIdx());
        return;
    }

    // Era la única serie: limpiar todo y mostrar pantalla de bienvenida
    MeasurementStore.discardForSeries(SeriesManager.getActive()?.uid);
    MeasurementStore.clearAll();
    _currentSeriesUid = null;
    SeriesPanel.init([]);
    MetadataPanel._currentFrame = null;
    Detector.clear();
    SeriesManager.clear();
    SeriesManager.renderTabs();
    MprVolume.clear();

    ViewportLayout.getAll().forEach(vp => vp.clearFrame());

    const strip = document.getElementById('thumbnailStrip');
    if (strip) strip.innerHTML = '';
    document.getElementById('sliceCounter')?.classList.add('hidden');
    document.getElementById('seriesTabBar')?.remove();

    const patientInfo = document.getElementById('patientInfo');
    if (patientInfo) patientInfo.innerHTML = '';
    const metaTagList = document.getElementById('metaTagList');
    if (metaTagList) metaTagList.innerHTML = '';

    ['statusSlice','statusHU','statusWL','statusZoom','statusPos'].forEach((id, i) => {
        const el = document.getElementById(id);
        if (el) el.textContent = ['Slice: —','HU: —','W: — L: —','Zoom: 100%','Pos: —'][i];
    });
    const statusStudy = document.getElementById('statusStudy');
    if (statusStudy) statusStudy.textContent = '';

    document.getElementById('btnCloseStudy')?.classList.add('hidden');

    if (!document.getElementById('welcomeScreen')) {
        const ws = document.createElement('div');
        ws.id = 'welcomeScreen';
        ws.style.cssText = 'position:absolute;inset:0;display:flex;align-items:center;justify-content:center;background:var(--viewport-bg);z-index:100;animation:fadeIn 0.3s ease;';
        ws.innerHTML = `
            <div class="welcome-inner">
                <div class="welcome-icon">⬡</div>
                <h1 class="welcome-title">TAC Viewer</h1>
                <p class="welcome-sub">Visor DICOM avanzado</p>
                <div class="welcome-actions">
                    <button class="btn-welcome-open" id="btnWelcomeOpen">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="20" height="20"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>
                        Abrir archivos DICOM
                    </button>
                    <p class="welcome-drag">o arrastrá los archivos .dcm aquí</p>
                    <button class="ia-open ia-welcome" type="button">Lectura con IA <span>Laboratorio</span></button>
                </div>
                <div class="welcome-info">
                    <span>Scroll: navegar slices</span>
                    <span>Botón derecho + drag: W/L</span>
                    <span>Ctrl + Scroll: zoom</span>
                </div>
            </div>`;
        document.getElementById('mainArea')?.appendChild(ws);
        document.getElementById('btnWelcomeOpen')?.addEventListener('click', () =>
            document.getElementById('fileInput')?.click());
    }

    Storage.saveSession({});
}

/* ── Aplicar estado de sesión guardado ──────────────────── */
function applySession(session) {
    const vp = ViewportLayout.getActive();
    if (!vp || !session) return;
    if (session.windowWidth)  vp.state.windowWidth  = session.windowWidth;
    if (session.windowCenter) vp.state.windowCenter = session.windowCenter;
    if (session.zoom)   vp.state.zoom = session.zoom;
    if (session.panX != null) vp.state.panX = session.panX;
    if (session.panY != null) vp.state.panY = session.panY;
}

/* ── Service Worker ─────────────────────────────────────── */
let _swUpdateApproved = false;   // true solo cuando el usuario aprueba el update

function registerSW() {
    if (!('serviceWorker' in navigator)) return;

    navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' })
        .then((registration) => {
            // Forzar chequeo inmediato de nueva versión en cada apertura
            registration.update().catch(() => {});

            // ¿Ya hay un SW esperando? (tab estaba abierta durante install)
            if (registration.waiting) {
                _showUpdateBanner(registration);
                return;
            }

            // Detectar nuevo SW mientras la app está abierta
            registration.addEventListener('updatefound', () => {
                const newWorker = registration.installing;
                if (!newWorker) return;
                newWorker.addEventListener('statechange', () => {
                    // "installed" + hay un controller = nuevo SW listo, esperando aprobación
                    if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
                        _showUpdateBanner(registration);
                    }
                    // Primera instalación: activar sin preguntar
                    if (newWorker.state === 'activated' && !navigator.serviceWorker.controller) {
                        console.log('[SW] Primera instalación — app lista para uso offline');
                    }
                });
            });
        })
        .catch((err) => console.warn('[SW] Registro fallido:', err));

    // Recargar SOLO cuando el usuario aprobó el update explícitamente.
    // Sin esta guarda, eventos controllerchange no aprobados (primera instalación,
    // activaciones accidentales) causan pérdida de estado sin aviso.
    navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (_swUpdateApproved) window.location.reload();
    });
}

function _showUpdateBanner(registration) {
    // Con el modo investigación activo no se ofrece la actualización: se
    // aparca hasta que el usuario lo desactive. Cambiar la versión de la app
    // a mitad de una sesión de medición rompería la trazabilidad.
    if (typeof ResearchMode !== 'undefined' && ResearchMode.deferSwUpdate(registration)) return;

    const banner = document.getElementById('swUpdateBanner');
    if (!banner || !banner.classList.contains('hidden')) return;
    banner.classList.remove('hidden');

    const btnNow    = document.getElementById('btnSwUpdateNow');
    const btnLater  = document.getElementById('btnSwUpdateLater');

    const doUpdate = () => {
        banner.classList.add('hidden');
        _swUpdateApproved = true;   // marcar antes de SKIP_WAITING
        registration.waiting?.postMessage({ type: 'SKIP_WAITING' });
    };
    const dismiss = () => banner.classList.add('hidden');

    btnNow?.addEventListener('click',   doUpdate, { once: true });
    btnLater?.addEventListener('click', dismiss,  { once: true });
}

/* ── PWA Install prompt ─────────────────────────────────── */
let _installPrompt = null;

window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    _installPrompt = e;
    document.getElementById('btnInstallPwa')?.classList.remove('hidden');
});

window.addEventListener('appinstalled', () => {
    _installPrompt = null;
    document.getElementById('btnInstallPwa')?.classList.add('hidden');
    UI.showToast('App instalada — funciona completamente offline', 'success', 4000);
});

function triggerInstall() {
    if (!_installPrompt) return;
    _installPrompt.prompt();
    _installPrompt.userChoice.then(() => {
        _installPrompt = null;
        document.getElementById('btnInstallPwa')?.classList.add('hidden');
    });
}
