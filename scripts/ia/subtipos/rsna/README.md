# Subtipos en series RSNA

Experimento offline, sin activación en el visor. Estas señales por corte no
localizan lesiones ni validan la ausencia de hemorragia. No usarlas para la
asistencia clínica. No se utilizaron estudios del hospital para entrenar.

## Diseño

Se enlazaron [PNG de ventana cerebral de Ian Pan](https://www.kaggle.com/datasets/vaillant/rsna-ich-png)
y [etiquetas de RSNA por imagen](https://huggingface.co/datasets/ianpan/rsna-intracranial-hemorrhage-16bit-png)
por identificadores de paciente, estudio e imagen. Se descartaron los pacientes
del archivo de 192 estudios de [BHSD](https://huggingface.co/datasets/Wendy-Fly/BHSD),
que procede de la misma colección. Se seleccionó una serie de 10 a 80 cortes
con numeración continua por paciente. Se reservaron primero validación y prueba,
enriqueciendo por clase, con prioridad epidural. La prevalencia no representa
la del hospital. Las negativas de una clase pueden contener otros subtipos.

La entrada es una imagen de 512 × 512 con ventana ya aplicada. No se recuperan
las UH originales. Se extraen en JavaScript histogramas, asimetría, distancia
al límite de intensidades, morfología de componentes hiperdensos y cambios
entre cortes. Un clasificador LightGBM por clase usa los descriptores del corte
actual y dos vecinos. No depende del detector de sangre del visor. No pueden
atribuirse a este clasificador los contornos de ese otro detector.

Se entrenaron cinco modelos con 31 205 cortes de 918 pacientes, incluidos 218
con etiqueta epidural. Se seleccionaron las iteraciones por precisión media por
corte y los umbrales por F1 del máximo por paciente en 120 pacientes de
validación. Se aplicaron sin reajustes a otros 150 pacientes. Las decisiones
de Python y JavaScript coincidieron en los 9 229 cortes de validación y prueba.

| Subtipo | Pacientes positivos | Detectados | Con acierto de corte | Falsos positivos | Omitidos |
|---|---:|---:|---:|---:|---:|
| Epidural | 25 | 19 | 18 | 32 | 6 |
| Intraparenquimatosa | 79 | 58 | 54 | 20 | 21 |
| Intraventricular | 48 | 36 | 32 | 28 | 12 |
| Subaracnoidea | 55 | 23 | 16 | 11 | 32 |
| Subdural | 51 | 37 | 32 | 44 | 14 |

Un acierto de corte requiere que al menos una alerta coincida con una imagen
etiquetada para ese subtipo en el paciente. La localización dentro del plano es
desconocida. El conjunto y la referencia son diferentes a la prueba de 39 casos
con máscaras BHSD. No se pueden comparar los porcentajes como ganancia de
precisión. Hay demasiadas omisiones y falsas alarmas para publicar una función
de análisis. Faltan validación externa, comparación en los mismos pacientes y
comprobación independiente de la equivalencia de la ventana de entrada en DICOM.

## Reproducir

Usar datos obtenidos de forma autorizada y respetar sus licencias. Python 3.12,
NumPy, Pillow, scikit-learn 1.8.0, LightGBM 4.6.0 y Node 24. Desde esta carpeta,
definir D como carpeta privada nueva, L como slice_labels.csv, BHSD como
label_192.zip y PNG como el ZIP de imágenes. El archivo de PNG permite lecturas
parciales mediante su índice ZIP. Solo se necesitan las series seleccionadas.
No versionar datos, identificadores ni resultados individuales.

```bash
mkdir -p "$D"
python3 seleccion.py "$L" "$BHSD" "$D/selected"
python3 preparar.py "$D" "$PNG"
python3 extraer.py "$D"
python3 entrenar.py "$D"
python3 verificar.py "$D"
```

Las tablas y los árboles exportados se generan en el directorio model. La
[tabla agregada](resultados.json) incluye los umbrales, VPP y sensibilidad.
