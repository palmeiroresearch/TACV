# Especialistas web · Pruebas técnicas

Uso experimental no comercial. [Datos, métricas, limitaciones y atribución](../../../models/especialistas.txt).
Verificar la anonimización antes de abrir imágenes. Nunca incorporar DICOM, capturas
de pacientes ni máscaras del estudio al control de versiones.

## Conversión

Con el entorno de [entrenamiento](../especialistas/README.md), PyTorch 2.8 CPU,
ONNX 1.19.1 y ONNX Runtime 1.23.2, desde el directorio privado que contiene
los dos checkpoints y las carpetas prepared e ischemia, ejecutar en Bash

```bash
python3 "$TACV/scripts/ia/web/convertir.py" "$SALIDA"
```

TACV es la ruta absoluta al repositorio y SALIDA es una carpeta externa. El
script verifica los SHA-256 de los pesos, exporta la red con sigmoide, compara
las puntuaciones y máscaras con PyTorch y genera registro.js para js/ia-modelos.js
y bloques .part para models/web. Los .onnx completos quedan fuera del repositorio.
El motor procede del paquete npm onnxruntime-web 1.23.2, archivos de dist
ort.wasm.bundle.min.mjs y ort-wasm-simd-threaded.wasm. El segundo se sirve
como ort-1.23.2.0.part y tiene la huella de js/ia-runtime.js. Ver licencias en
lib/ort. El paquete portátil concatena los bytes del motor y los de una red.

## Prueba de integración

Configurar CHROME_PATH con un navegador Chromium. IA_DICOM es una carpeta
privada con una única serie anonimizada TC axial LPS en archivos .dcm y
IA_MASK es una ruta nueva fuera del repositorio. Exportar ambas variables.
Desde el directorio de checkpoints, con pydicom instalado, ejecutar

```bash
python3 "$TACV/scripts/ia/web/referencia.py" "$IA_DICOM" "$IA_MASK"
cd "$TACV"
npm run test:ia-web
npm run build
IA_DIST=1 npm run test:ia-web
```

El ensayo comprueba que la instalación es opcional y reanudable, desconecta
la red del navegador, recarga, cancela una inferencia, ejecuta ambas redes y
compara los seis bits de cada píxel con la referencia de PyTorch. Comprueba
navegación, ocultación, limpieza, vista estrecha, eliminación y reimportación
local con rechazo de un archivo adulterado. Requiere una serie con marcas.

## Resultados de referencia

- Anatomía, 32 cortes de auditoría. Diferencia absoluta máxima de 2,98 × 10⁻⁶.
- Infarto, 14 cortes de prueba. Diferencia absoluta máxima de 8,35 × 10⁻⁷.
- Ninguna diferencia en las máscaras binarias de esas dos comparaciones.
- Prueba de integración con una serie pública AISD de 27 cortes y separación
  de 5 mm. Las seis máscaras a 192 × 192 coincidieron bit a bit en Chromium
  Linux con PyTorch. Ambas redes tardaron 63,8 s en la primera ejecución y
  56,6 s con el visor empaquetado, una vez instalados los modelos. En esta
  última ejecución se observaron hasta 919 MiB residentes en el proceso de
  renderizado de Chromium, muestreado cada 200 ms con ps. Incluye el visor y
  el DICOM. No representa el total del navegador ni un mínimo garantizado.
- Son pruebas de fidelidad y funcionamiento. No miden exactitud diagnóstica
  ni garantizan viabilidad en equipos reales de Apple, Android o Windows.
