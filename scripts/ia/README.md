# TACV · Lectura con IA 02

**Laboratorio experimental de hemorragia intracraneal.** Solo admite los cuatro ejemplos públicos del paquete. La red puede omitir hemorragias completas o marcar otros tejidos. No utilizar para triaje, diagnóstico, descarte, tratamiento ni elaboración de informes. No evalúa isquemia precoz, infartos establecidos ni desplazamiento de la línea media.

## Cómo probarlo

1. En TACV, abre **Lectura con IA**. La primera vez elige **Descargar modelo** o **Importar archivo local** y selecciona `ct-ich-02.tacvia` (4,43 MB). Puedes cancelar durante la transferencia. En la web se requiere HTTPS o localhost.
2. Elige **CT-ICH 97** y pulsa **Analizar serie**. Se procesa primero el corte visible y después el resto, en el dispositivo. Usa los botones numerados para saltar entre marcas ámbar. Activa **Referencia radiológica** para comparar con las regiones publicadas en turquesa. Prueba los cortes 16 y 17 para ver una coincidencia parcial y una omisión.
3. Repite con **CT-ICH 86**. El modelo genera dos avisos, ninguno en la zona anotada. Los estudios 99 y 100 no tienen hemorragia anotada ni marcas. Son ejemplos seleccionados, no una muestra representativa.
4. **Guardar archivo** permite llevar el paquete a otro equipo. **Eliminar del dispositivo** borra la copia de este navegador. Se conserva en IndexedDB mientras el navegador mantenga los datos del sitio. La primera carga del visor debe completarse con red para que el service worker lo deje disponible sin conexión.

La instalación comprueba longitud y SHA-256 antes de descomprimir o guardar. El paquete contiene pesos, parámetros fijos y ejemplos. El código del motor se distribuye con TACV. Requiere WebAssembly SIMD y un navegador con almacenamiento local habilitado. El laboratorio no lee la serie DICOM abierta, no escribe mediciones y se desactiva en modo investigación. La demo de Electron utiliza una sesión temporal aislada y admite importación durante esa sesión.

## Comparación interna con datos reales

Se usaron 82 TAC craneales sin contraste de pacientes con traumatismo de un único hospital en Iraq. Las 2 501 imágenes son reales. De ellas, 318 tenían anotación de hemorragia. Se separaron los pacientes en 53 para entrenamiento, 13 para selección de parámetros y 16 para comparación. El conjunto de comparación ya se había utilizado para evaluar la versión 01. No existe validación externa.

| Resultado en los mismos 16 estudios | 01 · Árboles | 02 · U-Net |
|---|---:|---:|
| Estudios positivos con alguna intersección | 4 de 7 | 4 de 7 |
| Estudios negativos con alguna alerta falsa | 6 de 9 | 2 de 9 |
| Cortes positivos con alguna intersección | 20 de 59 | 22 de 59 |
| Cortes positivos con marcas solo fuera de la lesión | 4 de 59 | 2 de 59 |
| Cortes positivos sin ninguna marca | 35 de 59 | 35 de 59 |
| Cortes negativos con marcas | 34 de 430 | 6 de 430 |
| Dice volumétrico medio entre los 7 positivos | 0,156 | 0,265 |

El criterio de localización es permisivo. Basta un píxel común entre predicción y referencia para contar un acierto. El coeficiente Dice mide cuánto se solapan las regiones completas, desde 0 hasta 1. Se calcula por volumen positivo tras expandir los bloques a la resolución original. Hay poca coincidencia y la muestra es pequeña. La puntuación de la red carece de calibración clínica. Los recuentos por caso se conservan en `results.json`.

## Datos y método

[CT-ICH](https://github.com/muschellij2/open_ct_sdh/tree/8fa749a5086d46eadc432bc7cb26c42b8c6f1141), *Computed Tomography Images for Intracranial Hemorrhage Detection and Segmentation*. Murtadha D. Hssayeni, Muayad S. Croock, Aymen Al-Ani, Hassan Falah Al-khafaji y Zakaria A. Yahya. Al Hilla Teaching Hospital, 2018. Anotaciones de dos radiólogos. Conversión a NIfTI de John Muschelli. [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Los avisos originales están en `models/README.txt` y `models/LICENSE.txt`.

Se recuperaron intensidades visuales de 8 bits procedentes de la ventana cerebral JPEG. No son unidades Hounsfield calibradas. Se comprobaron las sumas de los archivos, la unicidad de los volúmenes y la concordancia de las máscaras con las etiquetas por corte. En pantalla se muestran imágenes de 325 × 325 y las máscaras originales de 650 × 650. La red recibe promedios de bloques de 5 × 5 reducidos a 130 × 130 y recortados a 128 × 128, con los dos cortes vecinos. Las anotaciones no entran en el motor de predicción.

U-Net 2.5D de 122 465 parámetros. Se entrenó durante 36 épocas con AdamW, Dice y entropía cruzada ponderada. Solo durante el entrenamiento se aplicaron aumentos geométricos y de intensidad, inversión de vecinos y ruido a las imágenes reales. La época 17 obtuvo el mejor Dice global en validación con corte en 0,5. En validación también se seleccionaron el promedio con reflexión horizontal, el umbral de 0,35 y el mínimo de 24 bloques contiguos por corte con ocho vecinos. El criterio combina Dice, F1 de localización y detección equilibrada por estudio. La exportación fusiona convoluciones y normalización en 122 113 valores float32.

Se compararon las salidas del motor WebAssembly y PyTorch en los 489 cortes del grupo de comparación. Las 489 máscaras coincidieron exactamente. La diferencia absoluta máxima de puntuación fue 0,00000206. Esta comprobación verifica la implementación del motor y no establece su utilidad clínica.

Para evaluar una futura versión en DICOM se necesitan series originales con geometría e intensidades verificadas, anotaciones expertas por objetivo y un conjunto independiente de otros centros y equipos. Para isquemia temprana se necesita confirmar la referencia con seguimiento o difusión cuando corresponda. El desplazamiento de línea media requiere referencias anatómicas y medidas en milímetros.

## Reproducir el experimento

Desde la raíz de TACV en Linux, con Python 3.12, Node 24 y curl. La descarga recupera solo el conjunto público. Usar un directorio temporal fuera del sitio web. El resultado numérico de un entrenamiento nuevo puede variar según la CPU y las bibliotecas.

```sh
scripts="$PWD/scripts/ia"
work="$(mktemp -d)"
cd "$work"
python3 -m venv .venv
. .venv/bin/activate
python3 -m pip install --index-url https://download.pytorch.org/whl/cpu torch==2.8.0+cpu
python3 -m pip install numpy==2.3.5 scipy==1.17.0 nibabel==5.5.0 Pillow==13.0.0
cp "$scripts/split.json" .
export OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=4
python3 "$scripts/download.py"
python3 "$scripts/prepare.py"
python3 "$scripts/train.py" 412 36 46
python3 "$scripts/evaluate.py"
python3 "$scripts/verify.py"
python3 "$scripts/package_model.py"
```

Para recompilar el motor, instalar `ziglang==0.13.0` y ejecutar `sh build-runtime.sh` desde `scripts/ia`. Comparar `unet.wasm` con `../../js/ia-unet.wasm`. Verificar cualquier motor nuevo con `verify.py` antes de distribuirlo. El paquete aprobado tiene 4 429 755 bytes y SHA-256 `cb295d940eda2028f8fd4d6d58531e248b2cd031c3977b4be1881401651ce460`. Una versión diferente requiere otra identificación y revisión del descriptor de `js/ia-store.js`.
