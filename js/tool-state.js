'use strict';

/* ============================================================
   ToolState — Máquina de estados central de herramientas
   Todas las interacciones mouse/touch del usuario pasan aquí.
   ============================================================ */

const ToolState = {
    _activeTool: TOOL_IDS.POINTER,
    _activeViewport: null,
    _drag: null,   // { tool, startX, startY, button, data }

    get activeTool() { return this._activeTool; },
    get activeViewport() { return this._activeViewport; },

    setTool(toolId) {
        if (!Object.values(TOOL_IDS).includes(toolId)) return;
        this._activeTool = toolId;
        document.body.setAttribute('data-tool', toolId);

        // Actualizar botones en toolbar
        document.querySelectorAll('.tool-btn[data-tool]').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.tool === toolId);
        });

        Storage.dispatch('toolChanged', { toolId });
    },

    cancelInteraction() {
        this._drag = null;
        document.getElementById('probeTooltip')?.classList.add('hidden');
        if (this._activeViewport?.state) this._activeViewport.state.liveMeasurement = null;
        for (const handler of Object.values(ToolHandlers)) {
            if ('_pending' in handler) handler._pending = null;
            if ('_state' in handler) handler._state = null;
        }
    },

    setActiveViewport(viewport) {
        if (this._activeViewport === viewport) return;
        this.cancelInteraction();
        this._activeViewport?.cell?.classList.remove('active');
        this._activeViewport = viewport;
        viewport?.cell?.classList.add('active');
        if (typeof focusImage === 'function') focusImage(viewport);
        // Sincronizar botones toggle con el estado del nuevo viewport activo
        if (typeof UI !== 'undefined') UI.syncToolbarToViewport(viewport);
    },

    /* ── Routing de eventos mouse ────────────────────── */
    onMouseDown(viewport, e) {
        this.setActiveViewport(viewport);
        if (!viewport.mprPlane || viewport.mprPlane === 'axial') {
            if (!viewport.hasCurrentImage()) return;
        } else if (!MprVolume.isReady()) return;
        viewport.stopMprCine?.();
        const pos = this._pos(viewport.glCanvas, e);

        // Botón derecho siempre es W/L
        const tool = e.button === 2 ? TOOL_IDS.WINDOWING : this._activeTool;

        if (!this._permitidaEnEsteViewport(tool, viewport)) {
            /* Se SUELTA el arrastre antes de salir. Si no, uno anterior
               que no llego a su `mouseup` —soltar el boton fuera del
               canvas— seguiria vivo, y el siguiente movimiento del raton
               lo continuaria sobre esta celda, que es justo donde se
               acaba de decir que no. */
            this._drag = null;
            return;
        }

        this._drag = {
            tool, viewport,
            startX: pos.x, startY: pos.y,
            lastX:  pos.x, lastY:  pos.y,
            button: e.button,
            data:   {},
        };

        this._getHandler(tool)?.onDown?.(viewport, pos, this._drag);
        viewport.render();
    },

    /* ── Qué se puede hacer sobre un plano reconstruido ──────

       Se puede MEDIR GEOMETRÍA: distancia y ángulo. Las dos salen
       de las coordenadas del plano y de su espaciado, y las dos
       están comprobadas contra la matriz que va a la GPU.

       No se puede trazar ROI —elipse, rectángulo, libre— ni nada
       de NWU. No es prudencia: una ROI no es geometría, es una
       ESTADÍSTICA de unidades Hounsfield, y la del visor sale de
       `ResearchCore.maskStats` sobre el frame axial, con su
       exclusión de padding y sus umbrales. Sobre un plano
       reconstruido habría que escribir un camino paralelo que
       produce exactamente las cifras que el estudio publica. Eso
       no se escribe de pasada, y el protocolo no lo pide.

       Las anotaciones (flecha, texto) tampoco, por una razón más
       sencilla: se guardan por índice de corte axial y todavía no
       se han enrutado.

       Lo que sí pasa siempre: mirar (ventana, desplazar, zoom),
       sondear —no guarda nada, lee un vóxel— y el puntero, para
       poder seleccionar y borrar lo que se haya medido. */
    SOLO_MIRAR_EN_MPR: new Set([
        TOOL_IDS.WINDOWING, TOOL_IDS.PAN, TOOL_IDS.ZOOM, TOOL_IDS.PROBE,
        TOOL_IDS.POINTER, TOOL_IDS.DISTANCE, TOOL_IDS.ANGLE,
    ]),

    _permitidaEnEsteViewport(tool, viewport) {
        const enPlano = viewport?.mprPlane && viewport.mprPlane !== 'axial';
        const metric = ![TOOL_IDS.WINDOWING, TOOL_IDS.PAN, TOOL_IDS.ZOOM,
            TOOL_IDS.PROBE, TOOL_IDS.POINTER, TOOL_IDS.ARROW, TOOL_IDS.TEXT].includes(tool);
        const f = viewport?.state?.frame;
        if (f && (f.rescaleSlopeMissing || f.rescaleInterceptMissing) &&
            [TOOL_IDS.PROBE, TOOL_IDS.FREEHAND, TOOL_IDS.ELLIPSE,
             TOOL_IDS.RECTANGLE, TOOL_IDS.NWU_LESION].includes(tool)) {
            UI.showToast('Faltan coeficientes DICOM para verificar las UH.', 'warning');
            return false;
        }
        if (metric && !enPlano && viewport?.state?.frame?.pixelSpacing === null) {
            UI.showToast('Medición bloqueada. Falta calibración espacial fiable.', 'warning');
            return false;
        }
        if (!enPlano || this.SOLO_MIRAR_EN_MPR.has(tool)) return true;

        if (typeof UI !== 'undefined') {
            UI.showToast(
                'Sobre el coronal y el sagital se pueden medir distancias y ' +
                'ángulos, pero no trazar ROI: las estadísticas de unidades ' +
                'Hounsfield se calculan sobre el corte axial.',
                'info', 5000);
        }
        return false;
    },

    onMouseMove(viewport, e) {
        const pos = this._pos(viewport.glCanvas, e);
        viewport.state.mousePos = pos;

        // Actualizar status bar — HU en posición actual
        if (viewport === this.activeViewport && viewport.state.frame) {
            const imgPos = viewport.canvasToImage(pos.x, pos.y);
            const hu = viewport.huEnCanvas(pos.x, pos.y);
            if (hu !== null) {
                document.getElementById('statusHU').textContent = `HU: ${Math.round(hu)}`;
                document.getElementById('statusPos').textContent =
                    `Pos: (${Math.floor(imgPos.x)}, ${Math.floor(imgPos.y)})`;
            } else {
                document.getElementById('statusHU').textContent = 'HU: —';
                document.getElementById('statusPos').textContent = '';
            }
        }

        if (this._drag && this._drag.viewport === viewport) {
            const dx = pos.x - this._drag.lastX;
            const dy = pos.y - this._drag.lastY;
            this._drag.lastX = pos.x;
            this._drag.lastY = pos.y;
            this._getHandler(this._drag.tool)?.onDrag?.(viewport, pos, dx, dy, this._drag);
            viewport.render();
        } else {
            // Hover: probe tooltip + overlay redraw
            if (this._activeTool === TOOL_IDS.PROBE) viewport.render();
        }
    },

    onMouseUp(viewport, e) {
        if (!this._drag || this._drag.viewport !== viewport) return;
        const pos = this._pos(viewport.glCanvas, e);
        this._getHandler(this._drag.tool)?.onUp?.(viewport, pos, this._drag);
        this._drag = null;
        viewport.render();
        this._saveSession(viewport);
    },

    onMouseLeave(viewport) {
        viewport.state.mousePos = null;
        if (this._activeTool === TOOL_IDS.PROBE) viewport.render();
        document.getElementById('statusHU').textContent  = 'HU: —';
        document.getElementById('statusPos').textContent = 'Pos: —';
    },

    onWheel(viewport, e) {
        e.preventDefault();
        this.setActiveViewport(viewport);

        if (e.ctrlKey || e.metaKey) {
            const factor = e.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP;
            const pos = this._pos(viewport.glCanvas, e);
            viewport.zoomAt(pos.x, pos.y, factor);
            viewport.render();
            Storage.dispatch('zoomChanged', { zoom: viewport.state.zoom });
        } else if (viewport.mprPlane && viewport.mprPlane !== 'axial') {
            // MPR coronal/sagital: scroll cambia la posición del corte
            // Paso de 2% del volumen por tick de scroll
            const delta = e.deltaY > 0 ? 0.02 : -0.02;
            viewport.setSliceFraction(viewport._sliceFraction + delta);
            // setSliceFraction ya llama render()
        } else {
            // Viewport axial: scroll navega slices.
            // SeriesPanel.jumpTo ya llama vp.render() — NO llamar render() extra aquí
            // porque con filtros activos el doble render deja el FBO en estado inválido.
            const delta = e.deltaY > 0 ? 1 : -1;
            Storage.dispatch('navigateSlice', { delta, viewportId: viewport.id });
        }
        this._saveSession(viewport);
    },

    onContextMenu(e) {
        e.preventDefault();
        const vp = this._activeViewport;
        if (!vp) return;
        const rect = vp.glCanvas.getBoundingClientRect();
        const imgPos = vp.canvasToImage(e.clientX - rect.left, e.clientY - rect.top);
        const hit = MeasurementStore.hitTest(vp.state.sliceIndex, imgPos.x, imgPos.y);
        if (hit) {
            MeasurementStore.selectOnly(hit.id);
            vp.render();
            UI.showContextMenu(e.clientX, e.clientY, hit);
        }
    },

    onKeyDown(e) {
        if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
        const tool = SHORTCUTS[e.key.toLowerCase()];
        if (tool) { this.setTool(tool); return; }

        const vp = this._activeViewport;
        if (!vp) return;

        switch (e.key) {
            case ' ':
                e.preventDefault();
                vp.fitToWindow(); vp.render(); break;
            case 'Delete':
            case 'Backspace': {
                const items = vp.medicionesAqui();
                const sel = items.find(m => m.selected);
                if (sel) { MeasurementStore.delete(sel.id); vp.render(); }
                break;
            }
            case 'ArrowLeft':
            case 'ArrowUp':
                e.preventDefault();
                Storage.dispatch('navigateSlice', { delta: -1 }); break;
            case 'ArrowRight':
            case 'ArrowDown':
                e.preventDefault();
                Storage.dispatch('navigateSlice', { delta: 1 }); break;
            case 'PageUp':
                e.preventDefault();
                Storage.dispatch('navigateSlice', { delta: -5 }); break;
            case 'PageDown':
                e.preventDefault();
                Storage.dispatch('navigateSlice', { delta: 5 }); break;
        }
    },

    /* ── Helpers ─────────────────────────────────────── */
    _pos(canvas, e) {
        const rect = canvas.getBoundingClientRect();
        return { x: e.clientX - rect.left, y: e.clientY - rect.top };
    },

    _getHandler(toolId) {
        return ToolHandlers[toolId] || null;
    },

    _saveSession(vp) {
        Storage.saveSession({
            sliceIndex: vp.state.sliceIndex,
            windowWidth: vp.state.windowWidth,
            windowCenter: vp.state.windowCenter,
            zoom: vp.state.zoom,
            panX: vp.state.panX,
            panY: vp.state.panY,
        }).catch(() => {});
    },
};

/* Objeto global donde se registran los handlers de cada tool */
const ToolHandlers = {};
