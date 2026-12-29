# Especialistas web · Pruebas técnicas

Uso experimental no comercial. [Datos, métricas, limitaciones y atribución](../../../models/especialistas.txt).
Verificar la anonimización antes de abrir imágenes. Nunca incorporar DICOM, capturas
de pacientes ni máscaras del estudio al control de versiones.

## Conversión

Con el entorno de [entrenamiento](../especialistas/README.md), PyTorch 2.8 CPU,
ONNX 1.19.1 y ONNX Runtime 1.23.2, desde el directorio privado que contiene
los dos checkpoints originales y las carpetas prepared e ischemia, definir D
como el directorio privado con infarto320.onnx y mejor.pt de la época 18.
El entrenamiento y la evaluación de 320 se documentan en scripts/ia/alta_resolucion
de la rama investigacion/fase2. Ejecutar en Bash

```bash
python3 "$TACV/scripts/ia/web/convertir.py" "$SALIDA" --alta "$D/infarto320.onnx"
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

Para evaluar anatomía y la red de 320, definir IA_MASK_320 como otra ruta
nueva externa. La prueba también verifica el cambio entre redes, la recuperación
de un bloque alterado y la importación portátil de alta resolución.

```bash
export IA_MASK_320
python3 "$TACV/scripts/ia/web/referencia.py" "$IA_DICOM" "$IA_MASK_320" --alta "$D/mejor.pt"
IA_DIST=1 npm run test:ia-web
```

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

## Comparación en 1.13.0

En la serie AISD de 27 cortes, con los modelos instalados y Chromium Linux
sin conexión, las máscaras coincidieron bit a bit con PyTorch para las dos
combinaciones. Los tiempos incluyen anatomía y una de las redes de infarto.

| Versión | Tiempo | Máximo RSS muestreado del proceso de renderizado |
|---|---:|---:|
| 1.12.0 | 56,9 s | 925 MiB |
| 1.13.0 rápida | 49,6 s | 957 MiB |
| 1.13.0 alta resolución | 94,0 s | 910 MiB |

Una ejecución por opción en un entorno compartido, con muestreo cada 250 ms.
Las diferencias de carga y la gestión de memoria del navegador impiden inferir
una aceleración sistemática o una reducción del pico de RAM. Se reutiliza la
entrada y se verifican los paquetes por bloques de hasta 16 MiB sin calcular
una copia adicional completa para la huella. El motor aún necesita el modelo
completo en memoria. No se midió el rendimiento en iPad.

## Comprobación de las capas de contexto en 1.14.0

Se mantienen las seis máscaras iniciales. El worker activa además el bit 64 para
sangre con anatomía y el bit 128 para agudo con la red de 320. Los árboles y los
descriptores están incluidos en el servicio de caché de la web. El usuario puede
alternar capas sin volver a analizar. La red de 192 para infarto no cambia.

Para comparar estas dos capas en Chromium, ver las instrucciones de
scripts/ia/refinamiento en la rama investigacion/fase2. Se necesitan las
variables opcionales IA_BHSD (carpeta privada de la auditoría) e IA_ACUTE
(máscara binaria externa de patrón agudo). Los estudios y sus resultados
individuales nunca van al repositorio.

## Comprobación de ASPECTS en 1.15.0

Con el mismo entorno y la misma serie pública, definir IA_ASPECTS=1 para
probar la revisión manual con IA_MASK_320 sin definir. Repetir con la variable
de alta resolución definida para comprobar la inferencia offline. Se verifican
la medición bilateral, los cambios de lado, las dudas, el resumen, el CSV,
la lectura previa a la IA y la invalidación al modificar la geometría. Los
clics de control comprueban la interfaz, no son anotaciones de referencia.
