'use strict';

/* ============================================================
   Wrapper sobre dicom-parser. Extrae todo lo necesario
   de un ArrayBuffer DICOM y devuelve un objeto DicomFrame
   normalizado.
   ============================================================ */

const DicomBridge = {

    /**
     * Parsea un ArrayBuffer DICOM y devuelve DicomFrame.
     * @param {ArrayBuffer} buffer
     * @param {string} filename
     * @returns {object} DicomFrame
     */
    parse(buffer, filename) {
        let dataSet;
        try {
            dataSet = dicomParser.parseDicom(new Uint8Array(buffer));
        } catch (e) {
            throw new Error(`DicomParse error [${filename}]: ${e.message}`);
        }

        const s   = (tag)  => this._str(dataSet, tag);
        const f   = (tag)  => this._float(dataSet, tag);
        const i   = (tag)  => this._int(dataSet, tag);
        const u16 = (tag)  => dataSet.uint16(tag);
        const ds  = (tag)  => this._parseDS(s(tag));

        const transfer = s('x00020010');
        if (!['1.2.840.10008.1.2', '1.2.840.10008.1.2.1', '1.2.840.10008.1.2.2'].includes(transfer))
            throw new Error('Sintaxis DICOM no admitida');
        if (Number(s('x00280008') ?? 1) !== 1) throw new Error('DICOM multiframe no admitido');
        if (u16('x00280002') !== 1 || s('x00280004') !== 'MONOCHROME2')
            throw new Error('Solo se admite MONOCHROME2 de un canal');
        const rows = u16('x00280010'), cols = u16('x00280011');
        const bitsAlloc = u16('x00280100'), bitsStored = u16('x00280101');
        const pixelRep = u16('x00280103');
        if (!rows || !cols || ![8,16].includes(bitsAlloc) || !bitsStored ||
            bitsStored > bitsAlloc || u16('x00280102') !== bitsStored - 1 ||
            ![0,1].includes(pixelRep)) throw new Error('Formato de píxel no válido');
        for (const tag of ['x00281053', 'x00281052']) {
            if (dataSet.elements[tag] && (!s(tag) || !Number.isFinite(Number(s(tag)))))
                throw new Error('Reescalado DICOM no válido');
        }
        const slope = f('x00281053') ?? 1;
        // RescaleIntercept ausente → 0, como manda DICOM (PS3.3 C.11.1.1.2).
        // Un default de -1024 restaría 1024 UH a todo estudio sin el tag.
        const rawIntercept = f('x00281052');
        const intercept    = rawIntercept ?? 0;
        const interceptMissing = rawIntercept == null;
        const slopeMissing     = f('x00281053') == null;
        if (!Number.isFinite(slope) || !slope || !Number.isFinite(intercept))
            throw new Error('Reescalado DICOM no válido');
        const spacing = ds('x00280030');
        const pixelSpacing = spacing?.length === 2 && spacing.every(x => x > 0) ? spacing : null;
        const position = ds('x00200032');
        const imgPos = position?.length === 3 ? position : null;
        const imgOrient = ds('x00200037');
        const sliceLoc = f('x00201041');
        const instanceNum  = i('x00200013') ?? 0;

        // PixelPaddingValue / RangeLimit: VR es US o SS según PixelRepresentation,
        // así que dataSet.string() no sirve — hay que leer el binario.
        const padding      = this._paddingValue(dataSet, 'x00280120', pixelRep);
        const paddingLimit = this._paddingValue(dataSet, 'x00280121', pixelRep);

        // Window sugerida por el archivo
        const wc = f('x00281050') ?? 40;
        const ww = f('x00281051') ?? 80;

        // Extraer pixel data
        const pixelData = this._extractPixelData(dataSet, rows, cols, bitsAlloc, pixelRep, bitsStored, transfer !== '1.2.840.10008.1.2.2');

        // Todos los tags para el panel de metadata
        const allTags = this._extractAllTags(dataSet);

        return {
            filename,
            sopInstanceUID:   s('x00080018') || '',
            modality:         s('x00080060') || '',
            contrastAgentPresent: !!s('x00180010'),
            // Cero explícito no es lo mismo que ausencia de la etiqueta.
            contrastVolume: s('x00181041')?.trim() ? Number(s('x00181041')) : null,
            contrastEvidence: ['x00181044','x00181046','x00181047'].some(tag=>
                (s(tag)||'').split('\\').some(v=>v.trim() && Number(v)!==0)) ||
                !!(s('x00181042') || s('x00181043')),
            bodyPart: (s('x00180015') || '').toUpperCase(),
            rescaleType: (s('x00281054') || '').toUpperCase(),
            imageType: (s('x00080008') || '').toUpperCase(),
            sopClassUID: s('x00080016') || '',
            frameOfReferenceUID: s('x00200052') || '',
            localizer: (s('x00080008') || '').split('\\').includes('LOCALIZER'),
            studyDate:        s('x00080020') || '',
            studyDesc:        s('x00081030') || '',
            seriesDesc:       s('x0008103e') || '',
            patientName:      s('x00100010') || 'Anónimo',
            patientID:        s('x00100020') || '',
            patientDOB:       s('x00100030') || '',
            patientSex:       s('x00100040') || '',
            institutionName:  s('x00080080') || '',
            rows,
            cols,
            bitsAllocated:    bitsAlloc,
            pixelRepresentation: pixelRep,
            rescaleSlope:     slope,
            rescaleIntercept: intercept,
            rescaleSlopeMissing:     slopeMissing,
            rescaleInterceptMissing: interceptMissing,
            pixelSpacing,           // [rowSpacing, colSpacing] mm/px
            imagePosition:    imgPos,
            imageOrientation: imgOrient,   // [rowX,rowY,rowZ, colX,colY,colZ] o null
            sliceLocation:    sliceLoc,
            sliceThickness:   f('x00180050'),
            instanceNumber:   instanceNum,
            windowCenter:     wc,
            windowWidth:      ww,
            pixelData,
            allTags,

            /* ── Píxeles fuera del FOV (padding) ── */
            pixelPaddingValue:      padding,
            pixelPaddingRangeLimit: paddingLimit,

            /* ── Identificadores y metadatos técnicos (trazabilidad) ── */
            studyInstanceUID:  s('x0020000d') || '',
            seriesInstanceUID: s('x0020000e') || '',
            seriesNumber:      i('x00200011') ?? null,
            acquisitionTime:   s('x00080032') || '',
            acquisitionDate:   s('x00080022') || '',
            studyTime:         s('x00080030') || '',
            manufacturer:      s('x00080070') || '',
            manufacturerModel: s('x00081090') || '',
            kvp:               f('x00180060') ?? null,
            tubeCurrent:       f('x00181151') ?? null,
            exposure:          f('x00181152') ?? null,
            convolutionKernel: s('x00181210') || '',
            protocolName:      s('x00181030') || '',
            bodyPart:          s('x00180015') || '',
            spacingBetweenSlices: f('x00180088') ?? null,
        };
    },

    // El signo está en BitsStored-1, incluso cuando el contenedor es mayor.
    _extractPixelData(dataSet, rows, cols, bitsAlloc, pixelRep, bitsStored, littleEndian) {
        const el = dataSet.elements.x7fe00010;
        const count = rows * cols;
        const size = count * (bitsAlloc / 8);
        if (!el || el.encapsulatedPixelData || el.length !== size + size % 2 ||
            el.dataOffset + el.length > dataSet.byteArray.byteLength)
            throw new Error('Longitud de píxeles incompatible con la imagen');
        const bytes = dataSet.byteArray;
        const view = new DataView(bytes.buffer, bytes.byteOffset + el.dataOffset, el.length);
        const values = !pixelRep && bitsStored === 16 ? new Uint16Array(count) : new Int16Array(count);
        // Big Endian OW invierte incluso los pares de muestras de 8 bits.
        const swapPairs = bitsAlloc === 8 && !littleEndian && el.vr === 'OW';
        const shift = 32 - bitsStored;
        for (let i = 0; i < count; i++) {
            const raw = bitsAlloc === 8 ? view.getUint8(swapPairs ? (i ^ 1) : i) : view.getUint16(i * 2, littleEndian);
            values[i] = pixelRep ? (raw << shift) >> shift : (raw << shift) >>> shift;
        }
        return values;
    },

    /* ── Helpers ─────────────────────────────────────── */
    _str(ds, tag) {
        try { return (ds.string(tag) || '').trim() || null; } catch { return null; }
    },
    _float(ds, tag) {
        try {
            const v = ds.floatString(tag);
            return (v !== undefined && v !== null && !isNaN(v)) ? v : null;
        } catch { return null; }
    },
    _int(ds, tag) {
        try {
            const v = ds.intString(tag);
            return (v !== undefined && v !== null) ? v : null;
        } catch { return null; }
    },
    _parseDS(str) {
        if (!str) return null;
        const parts = str.split('\\');
        return parts.every(x => x.trim() && Number.isFinite(Number(x))) ? parts.map(Number) : null;
    },

    /* ── PixelPaddingValue / RangeLimit (US o SS según PixelRepresentation) ── */
    // Devuelve el valor ALMACENADO, que es contra lo que hay que comparar
    // el píxel (PS3.3 C.7.5.1.1.2). null si el tag no está.
    _paddingValue(ds, tag, pixelRep) {
        const el = ds.elements[tag];
        if (!el || !el.length) return null;
        try {
            return pixelRep === 1 ? ds.int16(tag) : ds.uint16(tag);
        } catch { return null; }
    },

    /* ── Header-only parse (sin pixel data) ────────── */
    parseHeaderOnly(buffer) {
        try {
            // El llamador limita la lectura. untilTag detiene el parser antes
            // de intentar leer los píxeles que faltan en esa lectura parcial.
            const dataSet = dicomParser.parseDicom(new Uint8Array(buffer), { untilTag: 'x7fe00010' });
            const s = (tag) => { try { return (dataSet.string(tag) || '').trim() || null; } catch { return null; } };
            return {
                hasPixels: !!dataSet.elements.x7fe00010,
                studyInstanceUID: s('x0020000d'),
                seriesInstanceUID: s('x0020000e'),
                sopInstanceUID: s('x00080018'),
                patientID: s('x00100020') || '',
                localizer: (s('x00080008') || '').split('\\').includes('LOCALIZER'),
                patientName: s('x00100010') || '',
                studyDate:   s('x00080020') || '',
                studyDesc:   s('x00081030') || '',
                seriesDesc:  s('x0008103e') || '',
                bodyPart:    s('x00180015') || '',
                modality:    s('x00080060') || '',
            };
        } catch { return null; }
    },

    /* ── Extraer todos los tags para metadata panel ─── */
    _extractAllTags(dataSet) {
        const result = {};
        try {
            for (const tag in dataSet.elements) {
                const el = dataSet.elements[tag];
                if (el.items || el.fragments || tag === 'x7fe00010') continue; // skip sequences
                try {
                    const val = dataSet.string(tag);
                    if (val !== undefined) result[tag] = val.trim();
                } catch { /* skip unreadable tags */ }
            }
        } catch { /* best-effort */ }
        return result;
    },
};
