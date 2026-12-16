'use strict';

/* ============================================================
   UI — Helpers de interfaz: toast, modal, toolbar setup
   ============================================================ */

const UI = {

    /* ── Toast ───────────────────────────────────────── */
    showToast(message, type = 'info', duration = 3000) {
        const container = document.getElementById('toastContainer');
        const toast     = document.createElement('div');
        const icons = { success: '✓', error: '✕', warning: '⚠', info: 'ℹ' };
        toast.className = `toast ${type}`;
        toast.innerHTML = `<span>${icons[type] || 'ℹ'}</span><span>${message}</span>`;
        container.appendChild(toast);
        setTimeout(() => {
            toast.style.animation = 'fadeOut 0.25s ease forwards';
            setTimeout(() => toast.remove(), 260);
        }, duration);
    },

    /* ── Loading progress bar ────────────────────────── */
    showLoadingBar() {
        if (document.getElementById('loadingBar')) return;
        const bar  = document.createElement('div');
        bar.id     = 'loadingBar';
        const fill = document.createElement('div');
        fill.id    = 'loadingBarFill';
        bar.appendChild(fill);
        document.getElementById('toolbar').appendChild(bar);
    },

    updateLoadingBar(loaded, total) {
        const fill = document.getElementById('loadingBarFill');
        if (fill) fill.style.width = `${Math.round(loaded / total * 100)}%`;
    },

    hideLoadingBar() {
        const bar = document.getElementById('loadingBar');
        if (bar) { setTimeout(() => bar.remove(), 400); }
    },

    /* ── Wire toolbar tool buttons ───────────────────── */
    wireToolbar() {
        /* La disposicion MPR, segun lo que la GPU haga.

           Estaba quitada en TODO iOS porque cuando se escribio esto
           Safari no sabia con TEXTURE_3D y las extensiones de coma
           flotante. Ya sabe, y quitarla por el nombre del aparato le
           robaba al iPad una funcion que tiene. `SoporteGL.mpr()` monta
           la textura 3D de verdad y mira si el driver la acepta. */
        if (typeof SoporteGL !== 'undefined' && !SoporteGL.mpr()) {
            document.querySelector('.layout-btn[data-layout="mpr"]')?.remove();
        }

        // Tool buttons
        document.querySelectorAll('.tool-btn[data-tool]').forEach(btn => {
            btn.addEventListener('click', () => ToolState.setTool(btn.dataset.tool));
        });

        // Windowing preset select
        document.getElementById('presetSelect')?.addEventListener('change', (e) => {
            ViewportLayout.getActive()?.applyPreset(e.target.value);
            Storage.setSetting('activePreset', e.target.value);
        });

        /* ── Mapas de color ──────────────────────────────────
           A la celda ACTIVA, no a todas.

           `colorMapId` siempre vivio en `vp.state`, o sea por celda;
           lo que no dejaba tener dos mapas a la vez era este boton,
           que lo escribia en TODAS las celdas. Con 2x1 o 2x2 eso hacia
           imposible comparar el mismo corte en gris y en arcoiris, que
           es justo para lo que sirve tener dos celdas.

           Con el boton de sincronizar encendido se aplica a todas —es
           lo que ya significa esa opcion para pasar de corte— y asi la
           barra se comporta igual que el selector de ventana/nivel,
           que desde siempre va solo a la celda activa. */
        document.querySelectorAll('.tool-btn[data-map]').forEach(btn => {
            btn.addEventListener('click', () => {
                const destino = ViewportLayout.syncEnabled
                    ? ViewportLayout.getAll()
                    : [ViewportLayout.getActive()].filter(Boolean);
                destino.forEach(vp => {
                    vp.state.colorMapId = btn.dataset.map;
                    vp.render();
                });
                /* El indicador sale del estado de la celda activa y no
                   de cual se acaba de pulsar: al cambiar de celda tiene
                   que seguir diciendo la verdad. */
                this.syncToolbarToViewport(ViewportLayout.getActive());
                Storage.setSetting('activeColorMap', btn.dataset.map);
            });
        });

        // Layouts
        document.querySelectorAll('.layout-btn[data-layout]').forEach(btn => {
            btn.addEventListener('click', () => {
                const layout = btn.dataset.layout;
                ViewportLayout.setLayout(layout);
                // Si es MPR, cargar viewports especializados
                if (layout === 'mpr') this._setupMprLayout();
                // Recargar serie en los viewports
                const series = SeriesPanel.getSeries();
                if (series.length > 0) {
                    ViewportLayout.loadSeriesInAll(series, SeriesPanel.getActiveIndex());
                }
                // Lupa solo disponible en 1x1; cerrar y ocultar en otros layouts
                const is1x1 = layout === '1x1';
                document.getElementById('btnLoupe')?.classList.toggle('layout-hidden', !is1x1);
                if (!is1x1 && typeof Loupe !== 'undefined') Loupe.close();
            });
        });

        // Controles de viewport
        document.getElementById('btnFit')?.addEventListener('click', () => {
            ViewportLayout.getActive()?.fitToWindow();
            ViewportLayout.getActive()?.render();
        });
        document.getElementById('btnActualSize')?.addEventListener('click', () => {
            const vp = ViewportLayout.getActive();
            if (!vp) return;
            vp.state.zoom = 1; vp.state.panX = 0; vp.state.panY = 0;
            vp.render();
        });
        document.getElementById('btnFlipH')?.addEventListener('click', () => ViewportLayout.getActive()?.flipH());
        document.getElementById('btnFlipV')?.addEventListener('click', () => {
            ViewportLayout.getActive()?.flipV();
            // Sincronizar apariencia del botón con el estado real
            const vp = ViewportLayout.getActive();
            document.getElementById('btnFlipV')?.classList.toggle('on', vp?.state?.flipV ?? false);
        });
        document.getElementById('btnRotCW')?.addEventListener('click', () => ViewportLayout.getActive()?.rotateCW());
        document.getElementById('btnRotCCW')?.addEventListener('click', () => ViewportLayout.getActive()?.rotateCCW());
        document.getElementById('btnInvert')?.addEventListener('click',       () => ViewportLayout.getActive()?.toggleInvert());
        document.getElementById('btnSuperRes')?.addEventListener('click',     () => ViewportLayout.getActive()?.toggleSuperRes());
        document.getElementById('btnMultiWindow')?.addEventListener('click',  () => ViewportLayout.getActive()?.toggleMultiWindow());
        document.getElementById('btnTV')?.addEventListener('click',          () => ViewportLayout.getActive()?.toggleTV());
        document.getElementById('btnAnonymize')?.addEventListener('click', () => ViewportLayout.getActive()?.toggleAnonymize());
        document.getElementById('btnAbMode')?.addEventListener('click', () => ViewportLayout.getActive()?.toggleAbMode());
        document.getElementById('btnLoupe')?.addEventListener('click', () => {
            const vp = ViewportLayout.getActive();
            if (Loupe.isActive(vp)) Loupe.close();
            else Loupe.open(vp);
        });

        // Zoom panel
        this._wireZoomPanel();

        // Filters panel
        this._wireFiltersPanel();

        // Export
        document.getElementById('btnExportPng')?.addEventListener('click', () => Export.exportPNG());
        document.getElementById('btnExportReport')?.addEventListener('click', () => Export.exportReport());
        document.getElementById('btnCopy')?.addEventListener('click', () => Export.copyToClipboard());

        // Auto W/L
        document.getElementById('btnAutoWindow')?.addEventListener('click', () => ViewportLayout.getActive()?.autoWindow());

        // Viewport sync
        document.getElementById('btnSync')?.addEventListener('click', () => ViewportLayout.toggleSync());

        // Histogram panel
        this._wireHistogramPanel();

        // Cine
        document.getElementById('cinePlay')?.addEventListener('click', () => SeriesPanel.toggleCine());
        document.getElementById('cinePrev')?.addEventListener('click', () => SeriesPanel.navigateDelta(-1));
        document.getElementById('cineNext')?.addEventListener('click', () => SeriesPanel.navigateDelta(1));
        document.getElementById('cineFps')?.addEventListener('change', (e) => SeriesPanel.setFps(parseInt(e.target.value)));

        // Toolbar customizer
        this._wireToolbarCustomizer();

        // Case library
        document.getElementById('btnCaseLibrary')?.addEventListener('click', () => CaseLibrary.toggle());

        // Cerrar estudio
        document.getElementById('btnCloseStudy')?.addEventListener('click', () => closeAll());

        // Help modal
        this._wireHelpModal();

        // Measurements panel
        this._wireMeasurementsPanel();

        // Investigación: el interruptor y el panel se conectan en
        // ResearchMode.init() / ResearchPanel.init(), que corren después
        // de wireToolbar() porque necesitan estos controles ya en el DOM.

        // Context menu
        this._wireContextMenu();

        // Adaptar toolbar a las capacidades del dispositivo
        this._applyMobileAdaptations();
    },

    /* ── Adaptar toolbar según dispositivo ─────────────── */
    _applyMobileAdaptations() {
        const cap = (typeof Capabilities !== 'undefined') ? Capabilities : null;
        if (!cap) return;

        const rm  = (id)  => document.getElementById(id)?.remove();
        const rmQ = (sel) => document.querySelector(sel)?.remove();

        /* Los filtros, segun lo que la GPU haga.

           Estaban apagados en TODO iOS porque cuando se escribio esto
           Safari no sabia renderizar a RGBA32F. Ya lo sabe, y apagarlos
           por el nombre del aparato le quitaba al iPad una funcion que
           tiene. Ahora se monta el framebuffer de verdad y se mira si
           queda completo — ver `SoporteGL` en capabilities.js. */
        const hayFiltros = (typeof SoporteGL === 'undefined') || SoporteGL.filtros();
        if (!hayFiltros) {
            rm('btnFilters');
            rm('btnSuperRes');
        }

        // Cualquier táctil: controles que requieren arrastre preciso de mouse
        if (cap.isTouch) {
            rm('btnAbMode');     // divisor A/B requiere drag preciso
            rm('btnHistogram');  // líneas W/L requieren drag preciso
        }

        // Teléfonos (<600px): layouts multi-viewport y sync innecesarios
        if (cap.isMobile) {
            rmQ('.layout-btn[data-layout="2x1"]');
            rmQ('.layout-btn[data-layout="2x2"]');
            rm('btnSync');
        }
    },

    /* ── Histogram panel ────────────────────────────── */
    _wireHistogramPanel() {
        const panel = document.getElementById('histogramPanel');
        const btn   = document.getElementById('btnHistogram');
        if (!panel) return;

        btn?.addEventListener('click', (e) => { e.stopPropagation(); HistogramPanel.toggle(); });
        document.getElementById('histogramPanelClose')?.addEventListener('click', () => HistogramPanel.close());

        document.addEventListener('click', (e) => {
            if (!panel.contains(e.target) && e.target !== btn) HistogramPanel.close();
        }, true);
    },

    /* ── Help modal ─────────────────────────────────── */
    _wireHelpModal() {
        const modal = document.getElementById('helpModal');
        if (!modal) return;

        const open  = () => modal.classList.remove('hidden');
        const close = () => modal.classList.add('hidden');

        document.getElementById('btnHelp')?.addEventListener('click', open);
        document.getElementById('helpModalClose')?.addEventListener('click', close);
        modal.addEventListener('click', (e) => { if (e.target === modal) close(); });

        document.addEventListener('keydown', (e) => {
            if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
            if (e.key === '?' || e.key === 'F1') { e.preventDefault(); modal.classList.toggle('hidden'); }
            if (e.key === 'Escape') {
                close();
                document.getElementById('contextMenu')?.classList.add('hidden');
                MeasurementsPanel.close();
                CaseLibrary.close();
            }
            if (e.key.toLowerCase() === 'm') {
                e.preventDefault();
                MeasurementsPanel.toggle();
            }
        });
    },

    /* ── Measurements panel ─────────────────────────── */
    _wireMeasurementsPanel() {
        const panel = document.getElementById('measurementsPanel');
        const btn   = document.getElementById('btnMeasurementsPanel');
        if (!panel) return;

        btn?.addEventListener('click', (e) => { e.stopPropagation(); MeasurementsPanel.toggle(); });
        document.getElementById('measurementsPanelClose')?.addEventListener('click', () => MeasurementsPanel.close());

        document.addEventListener('click', (e) => {
            if (!panel.contains(e.target) && e.target !== btn) MeasurementsPanel.close();
        }, true);

        document.getElementById('btnMpCsv')?.addEventListener('click',  () => Export.exportMeasurementsCSV());
        document.getElementById('btnMpJson')?.addEventListener('click', () => Export.exportMeasurementsJSON());

        document.getElementById('btnMpClearSlice')?.addEventListener('click', () => {
            const vp = ViewportLayout.getActive();
            if (!vp) return;
            MeasurementStore.clearSlice(vp.state.sliceIndex);
            vp.render();
        });
        document.getElementById('btnMpClearAll')?.addEventListener('click', () => {
            if (confirm('¿Eliminar TODAS las mediciones del estudio?')) {
                MeasurementStore.clearAll();
                ViewportLayout.getAll().forEach(vp => vp.render());
            }
        });
    },

    /* ── Context menu ───────────────────────────────── */
    _wireContextMenu() {
        document.getElementById('ctxDelete')?.addEventListener('click', () => {
            const menu = document.getElementById('contextMenu');
            const id = parseInt(menu?.dataset.measurementId);
            if (!isNaN(id)) {
                MeasurementStore.delete(id);
                ViewportLayout.getActive()?.render();
            }
            menu?.classList.add('hidden');
        });
        document.getElementById('ctxGoSlice')?.addEventListener('click', () => {
            const menu = document.getElementById('contextMenu');
            const id = parseInt(menu?.dataset.measurementId);
            if (!isNaN(id)) {
                const m = MeasurementStore.getAll().find(x => x.id === id);
                if (m) SeriesPanel.jumpTo(m.sliceIndex);
            }
            menu?.classList.add('hidden');
        });
    },

    /* ── showContextMenu (llamado desde tool-state) ── */
    showContextMenu(x, y, measurement) {
        const menu = document.getElementById('contextMenu');
        if (!menu) return;
        menu.style.left = Math.min(x, window.innerWidth  - 190) + 'px';
        menu.style.top  = Math.min(y, window.innerHeight - 90)  + 'px';
        menu.dataset.measurementId = measurement.id;
        menu.classList.remove('hidden');

        const close = (e) => {
            if (!menu.contains(e.target)) {
                menu.classList.add('hidden');
                document.removeEventListener('mousedown', close);
            }
        };
        setTimeout(() => document.addEventListener('mousedown', close), 0);
    },

    /* ── Filters panel ──────────────────────────────── */
    _wireFiltersPanel() {
        const panel  = document.getElementById('filtersPanel');
        const openBtn = document.getElementById('btnFilters');
        if (!panel || !openBtn) return;

        // Abrir / cerrar
        const open = () => {
            const rect = openBtn.getBoundingClientRect();
            panel.style.top   = (rect.bottom + 6) + 'px';
            panel.style.right = Math.max(4, window.innerWidth - rect.right) + 'px';
            panel.style.left  = 'auto';
            panel.classList.remove('hidden');
            openBtn.classList.add('active');
        };
        const close = () => {
            panel.classList.add('hidden');
            openBtn.classList.remove('active');
        };

        openBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            panel.classList.contains('hidden') ? open() : close();
        });
        document.getElementById('filtersPanelClose')?.addEventListener('click', close);
        document.addEventListener('click', (e) => {
            if (!panel.contains(e.target) && e.target !== openBtn) close();
        });

        // Helper: conectar checkbox → toggle de filtro + mostrar/ocultar params
        const wireToggle = (checkId, stateKey, paramsId) => {
            const chk = document.getElementById(checkId);
            const params = paramsId ? document.getElementById(paramsId) : null;
            if (!chk) return;
            chk.addEventListener('change', () => {
                // Con el modo investigación activo, setFilter rechaza encender
                // el filtro: hay que devolver el checkbox a su estado real.
                if (chk.checked && typeof ResearchMode !== 'undefined' &&
                    ResearchMode.isActive() && RESEARCH_BLOCKED_FILTERS.includes(stateKey)) {
                    chk.checked = false;
                    UI.showToast('Modo investigación activo: el procesamiento está bloqueado',
                                 'warning', 3500);
                    return;
                }
                ViewportLayout.getAll().forEach(vp => vp.setFilter(stateKey, chk.checked));
                if (params) params.classList.toggle('visible', chk.checked);
            });
        };

        // Helper: conectar slider → campo de estado
        const wireSlider = (sliderId, labelId, stateKey, decimals = 1) => {
            const sl = document.getElementById(sliderId);
            const lb = document.getElementById(labelId);
            if (!sl) return;
            sl.addEventListener('input', () => {
                const val = parseFloat(sl.value);
                if (lb) lb.textContent = val.toFixed(decimals);
                ViewportLayout.getAll().forEach(vp => vp.setFilter(stateKey, val));
            });
        };

        // Bicubic
        wireToggle('chkBicubic', 'bicubicEnabled', null);

        // Unsharp Masking
        wireToggle('chkUsm', 'usmEnabled', 'paramsUsm');
        wireSlider('slUsm',  'lblUsm',  'usmStrength',  1);
        wireSlider('slUsmR', 'lblUsmR', 'usmRadius',    1);

        // Bilateral
        wireToggle('chkBilateral', 'bilateralEnabled', 'paramsBilateral');
        wireSlider('slBilS', 'lblBilS', 'bilateralSigmaS', 1);
        wireSlider('slBilR', 'lblBilR', 'bilateralSigmaR', 2);

        // Anisotropic Diffusion
        wireToggle('chkAniso', 'anisoEnabled', 'paramsAniso');
        wireSlider('slAnisoN', 'lblAnisoN', 'anisoIterations', 0);
        wireSlider('slAnisoK', 'lblAnisoK', 'anisoK', 2);
        document.querySelectorAll('input[name="anisoFunc"]').forEach(radio => {
            radio.addEventListener('change', () => {
                const val = parseInt(radio.value);
                ViewportLayout.getAll().forEach(vp => vp.setFilter('anisoFunc', val));
            });
        });

        // CLAHE
        wireToggle('chkClahe', 'claheEnabled', 'paramsClahe');
        wireSlider('slClaheClip', 'lblClaheClip', 'claheClipLimit', 1);
        wireSlider('slClaheStr',  'lblClaheStr',  'claheStrength',  2);

        // Retinex
        wireToggle('chkRetinex', 'retinexEnabled', 'paramsRetinex');
        wireSlider('slRetGain', 'lblRetGain', 'retinexGain',   2);
        wireSlider('slRetOff',  'lblRetOff',  'retinexOffset', 2);

        // Reset todo
        document.getElementById('btnFiltersReset')?.addEventListener('click', () => {
            // Desmarcar todos los checkboxes
            ['chkBicubic','chkUsm','chkBilateral','chkAniso','chkClahe','chkRetinex']
                .forEach(id => { const el = document.getElementById(id); if (el) el.checked = false; });
            // Ocultar params
            ['paramsUsm','paramsBilateral','paramsAniso','paramsClahe','paramsRetinex']
                .forEach(id => document.getElementById(id)?.classList.remove('visible'));
            // Resetear estado en todos los viewports
            const defaults = {
                bicubicEnabled: false, usmEnabled: false, bilateralEnabled: false,
                anisoEnabled: false,   claheEnabled: false, retinexEnabled: false,
            };
            ViewportLayout.getAll().forEach(vp => {
                Object.assign(vp.state, defaults);
                vp.render();
            });
            UI.showToast('Filtros restablecidos', 'info', 2000);
        });
    },

    /* ── Zoom panel ──────────────────────────────────── */
    _wireZoomPanel() {
        const panel      = document.getElementById('zoomPanel');
        const slider     = document.getElementById('zoomSlider');
        const valueLabel = document.getElementById('zoomPanelValue');
        const toggleBtn  = document.getElementById('btnZoomToggle');
        if (!panel || !slider || !toggleBtn) return;

        // Actualizar slider y label con el zoom actual del viewport
        const syncSlider = () => {
            const vp = ViewportLayout.getActive();
            if (!vp) return;
            const pct = Math.round(vp.state.zoom * 100);
            slider.value     = Math.max(25, Math.min(800, pct));
            valueLabel.textContent = pct + '%';
        };

        // Posicionar el panel debajo del botón
        const openPanel = () => {
            const rect = toggleBtn.getBoundingClientRect();
            panel.style.top  = (rect.bottom + 6) + 'px';
            panel.style.left = Math.max(4, rect.left - 80) + 'px';
            panel.classList.remove('hidden');
            toggleBtn.classList.add('active');
            syncSlider();
        };
        const closePanel = () => {
            panel.classList.add('hidden');
            toggleBtn.classList.remove('active');
        };

        // Toggle al hacer click en el botón
        toggleBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            panel.classList.contains('hidden') ? openPanel() : closePanel();
        });

        // Cerrar al clickear fuera
        document.addEventListener('click', (e) => {
            if (!panel.contains(e.target) && e.target !== toggleBtn) closePanel();
        });

        // Slider → zoom centrado en el viewport
        slider.addEventListener('input', () => {
            const pct = parseInt(slider.value);
            valueLabel.textContent = pct + '%';
            const vp = ViewportLayout.getActive();
            if (!vp) return;
            const newZoom = pct / 100;
            const cw = vp.glCanvas.offsetWidth  || vp.glCanvas.width;
            const ch = vp.glCanvas.offsetHeight || vp.glCanvas.height;
            vp.zoomAt(cw / 2, ch / 2, newZoom / vp.state.zoom);
            vp.render();
            document.getElementById('statusZoom').textContent = `Zoom: ${pct}%`;
        });

        // Botones rápidos de porcentaje
        document.querySelectorAll('.zoom-quick-btn[data-zoom]').forEach(btn => {
            btn.addEventListener('click', () => {
                slider.value = btn.dataset.zoom;
                slider.dispatchEvent(new Event('input'));
            });
        });

        // Botón Ajustar
        document.getElementById('zoomFitBtn')?.addEventListener('click', () => {
            const vp = ViewportLayout.getActive();
            if (!vp) return;
            vp.fitToWindow();
            vp.render();
            syncSlider();
        });

        // Sincronizar slider cuando el zoom cambia externamente (Ctrl+scroll)
        Storage.on('zoomChanged', syncSlider);
    },

    /* ── Setup layout MPR ────────────────────────────── */
    _setupMprLayout() {
        const cells = document.querySelectorAll('.viewport-cell');
        if (cells.length < 3) return;

        const planes   = ['axial', 'coronal', 'sagital'];
        const series   = SeriesPanel.getSeries();
        const index    = SeriesPanel.getActiveIndex();
        const refFrame = series[index] || series[0];

        // Capturar estado del viewport axial antes de destruirlo
        const refState = { ...ViewportLayout._viewports[0]?.state };

        ViewportLayout._viewports.forEach((vp, i) => {
            vp.destroy();
            cells[i].replaceChildren();
            const mprVp = new MprViewport(cells[i], i, planes[i]);
            // Compartir estado W/L/zoom del viewport axial
            mprVp.state.windowWidth  = refState.windowWidth;
            mprVp.state.windowCenter = refState.windowCenter;
            mprVp.state.colorMapId   = refState.colorMapId || 'grayscale';
            // Conservar el mismo corte al pasar a MPR
            if (planes[i] === 'axial' && refFrame) {
                mprVp.loadFrame(refFrame, index, series.length);
            }
            ViewportLayout._viewports[i] = mprVp;
        });

        ToolState.setActiveViewport(ViewportLayout._viewports[0]);

        // render() en cada viewport MPR sube lazy la textura a su propio contexto GL
        ViewportLayout.getAll().forEach(vp => vp.render());
    },

    /* ── Toolbar customizer ─────────────────────────── */
    _wireToolbarCustomizer() {
        const panel   = document.getElementById('toolbarCustomizer');
        const gearBtn = document.getElementById('btnCustomizeToolbar');
        if (!panel || !gearBtn) return;

        const open = () => {
            const rect = gearBtn.getBoundingClientRect();
            panel.style.top   = (rect.bottom + 6) + 'px';
            panel.style.right = Math.max(4, window.innerWidth - rect.right) + 'px';
            panel.style.left  = 'auto';
            panel.classList.remove('hidden');
            gearBtn.classList.add('active');
        };
        const close = () => {
            panel.classList.add('hidden');
            gearBtn.classList.remove('active');
        };

        gearBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            panel.classList.contains('hidden') ? open() : close();
        });
        document.getElementById('tcClose')?.addEventListener('click', close);
        document.addEventListener('click', (e) => {
            if (!panel.contains(e.target) && e.target !== gearBtn) close();
        });

        // Valores de fábrica: se aplican una sola vez por versión
        this._tcApplyFactoryDefaults();

        // Aplicar estado guardado
        const hidden = this._tcGetHidden();
        this._tcApply(hidden);

        // Sincronizar checkboxes con estado guardado
        panel.querySelectorAll('input[type="checkbox"][data-cid]').forEach(chk => {
            chk.checked = !hidden.has(chk.dataset.cid);
            chk.addEventListener('change', () => {
                const h = this._tcGetHidden();
                if (chk.checked) h.delete(chk.dataset.cid);
                else h.add(chk.dataset.cid);
                this._tcSave(h);
                this._tcApply(h);
            });
        });

        document.getElementById('btnTcReset')?.addEventListener('click', () => {
            // «Restablecer» vuelve a FÁBRICA, no a «todo visible»: lo que está
            // oculto por defecto lo sigue estando.
            const defaults = new Set(TOOLBAR_HIDDEN_BY_DEFAULT);
            this._tcSave(defaults);
            // Quedan todos aplicados: si no, el próximo arranque los trataría
            // como nuevos y los volvería a ocultar tras un cambio del usuario.
            try {
                localStorage.setItem('tc-defaults-applied',
                                     JSON.stringify([...defaults]));
            } catch {}
            this._tcApply(defaults);
            panel.querySelectorAll('input[type="checkbox"][data-cid]').forEach(c => {
                c.checked = !defaults.has(c.dataset.cid);
            });
            UI.showToast('Barra restablecida a los valores de fábrica', 'success', 2500);
        });
    },

    /**
     * Oculta cada botón nuevo que venga oculto de fábrica, UNA sola vez cada
     * uno, y nunca más.
     *
     * Hace falta porque `tc-hidden` solo guarda lo oculto: sin registro no se
     * puede distinguir «nunca configurado» de «el usuario quiso verlo», y
     * quien ya tuviera la barra personalizada se encontraría el botón nuevo
     * visible.
     *
     * Lo que se registra es QUÉ cid se aplicaron, no solo el número de
     * versión. Con la versión sola, subirla para añadir un botón volvía a
     * ocultar los anteriores, y a quien hubiera activado el detector a
     * propósito se le desactivaba en la actualización siguiente — deshacer
     * una elección explícita es peor que el problema que resuelve.
     */
    _tcApplyFactoryDefaults() {
        let aplicados;
        try {
            const crudo = localStorage.getItem('tc-defaults-applied');
            if (crudo) {
                aplicados = new Set(JSON.parse(crudo));
            } else {
                // Migración desde el registro por versión. Si ya se había
                // aplicado la v1, sus botones NO se vuelven a tocar.
                const v = parseInt(localStorage.getItem('tc-defaults-v') || '0', 10) || 0;
                aplicados = new Set(v >= 1 ? ['btn-detector', 'btn-detector-panel'] : []);
            }
        } catch {
            // localStorage bloqueado: sin registro no se puede saber qué quiso
            // el usuario, así que se respeta lo que haya y no se oculta nada.
            return false;
        }

        const nuevos = TOOLBAR_HIDDEN_BY_DEFAULT.filter(cid => !aplicados.has(cid));
        if (!nuevos.length) return false;

        const hidden = this._tcGetHidden();
        for (const cid of nuevos) { hidden.add(cid); aplicados.add(cid); }
        this._tcSave(hidden);
        try {
            localStorage.setItem('tc-defaults-applied', JSON.stringify([...aplicados]));
            localStorage.setItem('tc-defaults-v', String(TOOLBAR_DEFAULTS_VERSION));
        } catch {}
        return true;
    },

    _tcGetHidden() {
        try { return new Set(JSON.parse(localStorage.getItem('tc-hidden') || '[]')); }
        catch { return new Set(); }
    },

    _tcSave(set) {
        try { localStorage.setItem('tc-hidden', JSON.stringify([...set])); } catch {}
    },

    /** ¿Tiene el usuario este elemento puesto en su barra? */
    isToolbarItemVisible(cid) {
        return !this._tcGetHidden().has(cid);
    },

    /**
     * Ancla un panel flotante bajo un botón de la barra.
     *
     * Un botón oculto por el personalizador tiene `display:none`, y entonces
     * getBoundingClientRect() devuelve todo ceros: `right: innerWidth - 0`
     * empujaba el panel entero fuera de la pantalla por la izquierda. Pasa de
     * verdad — ocultá «Mediciones» y pulsá M — así que se comprueba el rect y
     * se cae a una esquina si no sirve.
     *
     * @param {HTMLElement} panel
     * @param {string[]} btnIds  botones candidatos, en orden de preferencia
     */
    anchorPanel(panel, btnIds) {
        if (!panel) return;
        for (const id of [].concat(btnIds)) {
            const r = document.getElementById(id)?.getBoundingClientRect();
            if (r && r.width > 0 && r.height > 0) {
                panel.style.top   = (r.bottom + 6) + 'px';
                panel.style.right = Math.max(4, window.innerWidth - r.right) + 'px';
                panel.style.left  = 'auto';
                return;
            }
        }
        // Ningún ancla utilizable: esquina superior derecha, bajo la barra
        const bar = document.getElementById('toolbar')?.getBoundingClientRect();
        panel.style.top   = ((bar?.bottom ?? 52) + 6) + 'px';
        panel.style.right = '8px';
        panel.style.left  = 'auto';
    },

    _tcApply(hidden) {
        document.querySelectorAll('#toolbar [data-cid]').forEach(el => {
            el.classList.toggle('toolbar-btn-hidden', hidden.has(el.dataset.cid));
        });
    },

    /* ── Sincronizar toolbar con el viewport activo ──── */
    syncToolbarToViewport(vp) {
        if (!vp) return;
        const s = vp.state;
        document.getElementById('btnMultiWindow')?.classList.toggle('on', !!s.isMultiWindowEnabled);
        document.getElementById('btnTV')?.classList.toggle('on', !!s.tvEnabled);
        document.getElementById('btnInvert')?.classList.toggle('on', !!s.invert);
        document.getElementById('btnSuperRes')?.classList.toggle('on', !!s.isSuperResEnabled);
        document.getElementById('btnAbMode')?.classList.toggle('on', !!s.abMode);
        document.getElementById('btnAnonymize')?.classList.toggle('on', !!s.anonymized);
        document.getElementById('btnFlipH')?.classList.toggle('on', !!s.flipH);
        document.getElementById('btnFlipV')?.classList.toggle('on', !!s.flipV);
        document.querySelectorAll('.tool-btn[data-map]').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.map === (s.colorMapId || 'grayscale'));
        });
        const sel = document.getElementById('presetSelect');
        if (sel && s.presetId) sel.value = s.presetId;
    },

    /* ── Aplicar settings guardados ─────────────────── */
    applySettings() {
        const settings = Storage.getSettings();

        // Windowing preset select
        const presetSel = document.getElementById('presetSelect');
        if (presetSel) presetSel.value = settings.activePreset || DEFAULT_PRESET;

        // Color map
        const mapBtn = document.querySelector(`.tool-btn[data-map="${settings.activeColorMap}"]`);
        if (mapBtn) {
            document.querySelectorAll('.tool-btn[data-map]').forEach(b => b.classList.remove('active'));
            mapBtn.classList.add('active');
        }

        // FPS slider
        const fps = settings.cineFps || 8;
        const fpsEl = document.getElementById('cineFps');
        if (fpsEl) fpsEl.value = fps;
    },
};
