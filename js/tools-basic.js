'use strict';

/* ── Pan ─────────────────────────────────────────────────── */
ToolHandlers[TOOL_IDS.PAN] = {
    onDrag(viewport, pos, dx, dy) {
        viewport.state.panX += dx;
        viewport.state.panY += dy;
        this._updateStatus(viewport);
    },
    _updateStatus(vp) {
        document.getElementById('statusZoom').textContent =
            `Zoom: ${Math.round((vp.state.zoom || 1) * 100)}%`;
    },
};

/* ── Zoom ────────────────────────────────────────────────── */
ToolHandlers[TOOL_IDS.ZOOM] = {
    onDrag(viewport, pos, dx, dy) {
        const factor = dy > 0 ? 1 / ZOOM_STEP : ZOOM_STEP;
        viewport.zoomAt(pos.x, pos.y, factor);
        document.getElementById('statusZoom').textContent =
            `Zoom: ${Math.round((viewport.state.zoom || 1) * 100)}%`;
    },
};

/* ── Windowing (W/L) ─────────────────────────────────────── */
ToolHandlers[TOOL_IDS.WINDOWING] = {
    onDrag(viewport, pos, dx, dy) {
        const s  = viewport.state;
        // Derecha → aumenta ancho, Arriba → aumenta nivel (centro)
        s.windowWidth  = Math.max(1,   s.windowWidth  + dx * WL_SENSITIVITY);
        s.windowCenter = s.windowCenter - dy * WL_SENSITIVITY;

        // Desactivar preset seleccionado (custom)
        const presetSel = document.getElementById('presetSelect');
        if (presetSel) presetSel.value = '';
        this._updateStatus(s);
    },
    _updateStatus(s) {
        document.getElementById('statusWL').textContent =
            `W: ${Math.round(s.windowWidth)} L: ${Math.round(s.windowCenter)}`;
    },
};

/* ── Pointer (selección / hit-test) ──────────────────────── */
ToolHandlers[TOOL_IDS.POINTER] = {
    onDown(viewport, pos, drag) {
        const imgPos = viewport.canvasToImage(pos.x, pos.y);
        const hit = viewport.hitTestAqui(imgPos.x, imgPos.y);
        if (hit) {
            MeasurementStore.selectOnly(hit.id);
        } else {
            MeasurementStore.deselectAll();
        }
    },
    onDrag(viewport, pos, dx, dy, drag) {
        // Mover medición seleccionada
        const sel = viewport.medicionesAqui().find(m => m.selected);
        if (!sel) return;

        /* El desplazamiento se saca pasando los DOS puntos del gesto
           por `canvasToImage` y restando.

           Antes se dividía el desplazamiento de pantalla por una escala
           calculada a mano con `frame.cols`/`frame.rows`, y eso
           ignoraba la rotación y los volteos: con la imagen girada 90°,
           arrastrar hacia la derecha movía la medición hacia abajo.
           También daba por hecho que había un frame, que es justo lo
           que un plano reconstruido no tiene. */
        const antes   = viewport.canvasToImage(pos.x - dx, pos.y - dy);
        const despues = viewport.canvasToImage(pos.x, pos.y);
        this._shiftMeasurement(sel, despues.x - antes.x, despues.y - antes.y);
        MeasurementStore.update(sel.id, sel);
    },

    _shiftMeasurement(m, dx, dy) {
        const shiftPt = (p) => p && (p.x += dx, p.y += dy);
        switch (m.type) {
            case 'distance': shiftPt(m.p1); shiftPt(m.p2); break;
            case 'angle':    shiftPt(m.p1); shiftPt(m.vertex); shiftPt(m.p2); break;
            case 'ellipse':  m.cx += dx; m.cy += dy; break;
            case 'rectangle':m.x1 += dx; m.x2 += dx; m.y1 += dy; m.y2 += dy; break;
            case 'arrow':    shiftPt(m.tail); shiftPt(m.head); break;
            case 'text':     shiftPt(m.pos); break;
        }
    },
};

/* ── Probe ───────────────────────────────────────────────── */
ToolHandlers[TOOL_IDS.PROBE] = {
    onDown(viewport, pos) {
        this._showHU(viewport, pos);
    },
    onDrag(viewport, pos) {
        this._showHU(viewport, pos);
    },
    _showHU(viewport, pos) {
        /* Se le pregunta al VIEWPORT. El axial lee de un frame 2D y el
           MPR del volumen reconstruido; la herramienta no tiene por que
           saber de cual de los dos se trata. */
        const valor = viewport.huEnCanvas(pos.x, pos.y);
        if (valor == null) {
            document.getElementById('probeTooltip').classList.add('hidden');
            return;
        }
        const hu = Math.round(valor);

        const tooltip = document.getElementById('probeTooltip');
        tooltip.textContent = `HU: ${hu}`;
        tooltip.style.left  = (pos.x + viewport.glCanvas.getBoundingClientRect().left + 12) + 'px';
        tooltip.style.top   = (pos.y + viewport.glCanvas.getBoundingClientRect().top  - 10) + 'px';
        tooltip.classList.remove('hidden');
    },
    onUp() {
        setTimeout(() => document.getElementById('probeTooltip').classList.add('hidden'), 1500);
    },
};
