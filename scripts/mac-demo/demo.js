'use strict';

// Se ejecuta solo en la copia empaquetada, después de los scripts del visor.
const demoButton = document.getElementById('demoButton');
demoButton.addEventListener('click', async () => {
    demoButton.disabled = true;
    demoButton.textContent = 'Cargando 32 cortes…';
    try {
        const files = await Promise.all(Array.from({ length: 32 }, async (_, i) => {
            const name = 'demo-' + (i + 1) + '.dcm';
            const response = await fetch('sample/' + name);
            if (!response.ok) throw new Error(name);
            return new File([await response.blob()], name, { type: 'application/dicom' });
        }));
        await loadFiles(files);
        if (SeriesPanel.getSeries().length === files.length) SeriesPanel.jumpTo(15);
    } catch (error) {
        console.error(error);
        demoButton.disabled = false;
        demoButton.textContent = 'Reintentar demo sintética';
        UI.showToast('No se pudo abrir la serie de demostración', 'error');
    }
});
