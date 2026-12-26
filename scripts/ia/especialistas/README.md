# TACV · Especialistas offline para TAC craneal

**Solo para investigación no comercial. No usar en asistencia, triaje, diagnóstico, descarte, tratamiento ni informes clínicos.** El sistema puede pasar por alto lesiones o señalar regiones sanas. Los dos modelos se entrenaron por separado y se presentan como capas independientes. No hubo validación clínica externa, evaluación en el hospital ni prueba prospectiva de la combinación.

## Cómo probarlo

El paquete de Windows x64 requiere Python 3.12 x64 con el iniciador py y el entorno de ejecución Visual C++ correspondiente. Extrae el ZIP, ejecuta instalar-windows.cmd y arrastra un archivo .nii o .nii.gz sobre analizar-windows.cmd. La carpeta de salida lleva el sufijo .tacv y debe ser nueva. Los paquetes incluidos se instalan sin conexión. Se verificaron entrenamiento, conversión e inferencia en Linux con CPU. Falta ensayar en Windows físico.

El motor acepta TAC de cráneo sin contraste anonimizados en NIfTI axial, 512 × 512, 10 a 80 cortes, píxeles cuadrados de 0,3 a 0,85 mm y distancia entre cortes de 2 a 8 mm. Son filtros técnicos de entrada. No validan la indicación, la ausencia de contraste ni la calibración. Usar únicamente series con geometría y unidades Hounsfield comprobadas. No admite directamente archivos DICOM, JPEG ni el importador web .tacvia.

En Linux x64 con Python 3.12, desde la carpeta del paquete y en un entorno virtual, se puede instalar con `python -m pip install --no-deps -r requirements-offline.txt` y ejecutar `python motor.py estudio.nii.gz salida`. La instalación inicial para Linux requiere los paquetes correspondientes. Opcionalmente, usar `--tareas anatomia` o `--tareas infarto` para limitar el cálculo. `--pesos carpeta` localiza los modelos y `--hilos 4` controla la CPU.

El resultado incluye seis máscaras NIfTI en la geometría original al ejecutar ambas redes, un resumen JSON y un HTML interactivo con las marcas y los cortes relacionados. El HTML contiene imágenes. Proteger todos los archivos igual que el estudio de origen. El orden del visor es axial LPS, desde 1, y puede diferir del orden de almacenamiento. La ventana visual fija tiene ancho 100 y centro 40 UH. Las capas superpuestas se alternan por color. La ausencia de una marca no permite descartar una lesión.

## Prueba reservada

| Objetivo | Dice global | Dice medio de los positivos | Cobertura de referencia | Estudios positivos con alguna intersección |
|---|---:|---:|---:|---:|
| Ventrículos | 0,879 | 0,851 | 86,7 % | 39/39 |
| Línea media | 0,804 | 0,796 | 82,5 % | 39/39 |
| Hemorragia | 0,695 | 0,577 | 63,5 % | 37/39 |
| Infarto visible de cualquier antigüedad | 0,648 | 0,453 | 71,7 % | 52/52 |
| Patrón agudo | 0,579 | 0,383 | 66,0 % | 47/51 |
| Patrón antiguo | 0,117 | 0,065 | 7,0 % | 12/27 |

Las métricas corresponden a las máscaras de 192 × 192, antes del retorno a 512 × 512. Dice es el doble del área común dividido por la suma de áreas, agregado sobre los cortes. La media por estudio da el mismo peso a cada positivo. Una intersección puede ser de un solo píxel. Los estudios con hemorragia y los de ictus son cohortes diferentes, enriquecidas en positivos. No se puede estimar la especificidad por paciente para sangre o infarto visible. Hubo marcas en 44 de 659 cortes sin sangre y 199 de 953 cortes sin infarto visible anotado. La cobertura del patrón antiguo es especialmente insuficiente.

El clasificador de desviación asociada a hemorragia usa geometría de las tres máscaras anatómicas y regresión logística regularizada. Marcó 5 de 12 positivos y dio 8 alertas entre 27 negativos. Se le escaparon 7 casos. **No mide milímetros**. Delinear la línea media y reconocer su desplazamiento son tareas diferentes. Las etiquetas de relación de BleedScene3D no son mediciones clínicas del septo pelúcido.

En el caso BHSD reservado aparte que había expuesto una omisión de BLAST-CT, se repitió la comparación con la misma máscara BHSD a 512 × 512. El Dice de sangre pasó de 0,100 a 0,537. La nueva red cubrió 45 345 de 118 224 vóxeles anotados como subdurales, el 38,4 %. Es una comprobación de un solo caso conocido. La fila audit en anatomia-resultados.json usa otra referencia, BleedScene3D a 192 × 192, y no es directamente comparable.

## Método y procedencia

Dos redes ResNet34 con decodificador de atención, supervisión a tres escalas y 22 309 062 parámetros cada una. Cada red usa tres cortes consecutivos reales. Se aplicó aumento geométrico y de intensidad solo al entrenar. Se seleccionó el mejor Dice medio de validación en 20 épocas por red, épocas 15 y 18 respectivamente. La inferencia promedia dos orientaciones horizontales. Los umbrales se congelaron en validación. No se ajustaron sobre la prueba. Las puntuaciones no son probabilidades clínicas calibradas.

- Anatomía y hemorragia. [BHSD](https://huggingface.co/datasets/Wendy-Fly/BHSD) y [BleedScene3D](https://www.kaggle.com/datasets/sannera/bleedscene3d) de Antoine P. Sanner y colaboradores. 50 volúmenes con tres objetivos y 89 con sangre únicamente, 4 615 cortes de entrenamiento. Otros 10 volúmenes de validación, 39 de prueba y un caso anterior reservado para auditoría. Los dos volúmenes con el mismo identificador de sujeto quedaron en entrenamiento. Se excluyeron tres series adicionales con geometría discordante. Se respetó el muestreo alterno de seis series anotadas. Las anotaciones adaptadas de BleedScene3D se rigen por CC BY-NC-SA 4.0. Véase LICENSE-BleedScene3D.txt.
- Infarto. [AISD](https://github.com/GriffinLiang/AISD), Liang y colaboradores, *Symmetry-Enhanced Attention Network for Acute Ischemic Infarct Segmentation with Non-Contrast CT Images*, MICCAI 2021. Uso no comercial. La documentación describe 397 estudios. Los ZIP comprobados contienen 398 carpetas emparejadas con huellas distintas. Se usaron 301 para entrenamiento, 36 para validación, los 52 casos oficiales de prueba y 9 para auditoría. Un caso oficial también figuraba en la revisión anterior del modelo de terceros. No se usó para ajustar esta red. Los autores describen CT antes de 24 h del inicio y difusión en las 24 h posteriores. La etiqueta 1 es antigua, 2 y 3 agudas, 5 sin antigüedad definida. La 4, invisible en TAC, no se cuenta como lesión visible. No se ha demostrado capacidad para detectar isquemia hiperaguda invisible. Los píxeles de clase 5 no se puntúan al separar agudo y antiguo.
- Los PNG AISD corresponden al recorte de (UH + 10) × 2,55. De 10 962 cortes DICOM examinados, 10 946 coincidieron exactamente y 16 difirieron. Las métricas de infarto se calcularon con PNG originales. No se ha demostrado equivalencia universal con DICOM.
- El modelo de terceros [GATUNet](https://github.com/DROID-dev-bit/gatunet-stroke-lesion-segmentation/tree/025b788fffd46981c465b2fb1a39b4446e85f07e) se excluyó del motor. En sus diez ejemplos, evaluados como series completas, marcó los 97 cortes negativos. No se pudieron reproducir exactamente las referencias de su caché. isquemia.py y evaluar_aisd.py documentan esa comprobación histórica, con licencia MIT en LICENSE-GAT.txt.

## Reproducibilidad

Los datos de investigación y los pesos van fuera del repositorio. Desde un directorio privado, preparar Python 3.12 y las dependencias de requirements-training.txt. Usar los ZIP originales de las fuentes indicadas. El archivo de inicialización de [torchvision](https://download.pytorch.org/models/resnet34-b627a593.pth) debe llamarse resnet34.pth. La segunda red hereda el codificador anatómico entrenado. Los parámetros y versiones quedan registrados en los CSV, JSON y scripts.

```sh
python "$scripts/preparar.py" label_192.zip bleedscene3d.zip prepared
python "$scripts/preparar_aisd.py" image.zip mask.zip ischemia
python "$scripts/entrenar.py"
python "$scripts/entrenar.py" --infarto
python "$scripts/evaluar.py"
python "$scripts/evaluar.py" --infarto
python "$scripts/exportar.py"
```

Definir scripts como la ruta absoluta de esta carpeta. La exportación OpenVINO conserva FP32. El motor comprueba la huella del manifiesto y de cada archivo antes de cargarlo. Un reentrenamiento puede producir pesos diferentes. Para una nueva distribución hay que revisar el manifiesto, actualizar su huella en motor.py y repetir verificar.py con el volumen BHSD reservado. En la distribución probada se compararon 32 cortes de anatomía y 14 de infarto con PyTorch. Ninguna máscara binaria cambió en esos 46 cortes. Ese control evalúa la conversión y no certifica la utilidad clínica.
