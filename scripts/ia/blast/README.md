# TACV · Motor experimental BLAST-CT 3D

**Descartado como modelo clínico final. Solo investigación.** En el TAC independiente BHSD, la predicción de sangre cubrió apenas el 5,3 % del volumen anotado. La impresión visual de haber localizado los cortes puede ocultar una omisión extensa. No usar para diagnóstico, descarte, triaje, tratamiento ni informes. No estima isquemia ni desplazamiento de la línea media. El edema perilesional no es un marcador específico de infarto.

## Resultado reproducible

Se mantuvieron congeladas las 12 redes del modo de conjunto de [BLAST-CT 2.1.0](https://github.com/biomedia-mira/blast-ct/tree/613acbc1b6be455a44a9e6741eb899fbf082e6fd). Los autores indican que el modelo se entrenó con 680 TAC anotados de varios centros. Véase [Monteiro y colaboradores, The Lancet Digital Health, 2020](https://doi.org/10.1016/S2589-7500(20)30085-6). La publicación describe el método. Sus resultados no certifican esta adaptación.

| Volumen | Dice de sangre total | Intersección en cortes positivos | Volumen predicho / anotado | Cobertura de referencia |
|---|---:|---:|---:|---:|
| Ejemplo scan_0 del autor | 0,876 | 72 de 84 | 69,95 / 69,89 ml | 87,7 % |
| Caso de BHSD | 0,100 | 16 de 16 | 10,32 / 162,16 ml | 5,3 % |

La primera fila verifica el funcionamiento con el ejemplo de los autores, cuyo posible uso previo en el desarrollo se desconoce. La segunda corresponde al primer elemento de training del [índice de BHSD](https://huggingface.co/datasets/Wendy-Fly/BHSD/blob/e4751a31843ad7667b4459eaf3fd9698e6793beb/dataset.json), fijado antes de la inferencia. No se entrenó ni se ajustó ningún parámetro con este caso. Estas dos observaciones no permiten estimar el rendimiento poblacional ni comparar con las métricas de CT-ICH.

En BHSD, el Dice de hemorragia intraparenquimatosa fue 0,746. La etiqueta 5 (subdural) ocupaba 118 224 vóxeles, con mediana de 15 UH. Solo 783 de estos vóxeles quedaron señalados como sangre, el 0,66 %. Otros 20 006 quedaron clasificados como edema. Las geometrías de imagen, máscara y predicción coincidían. Se requiere revisión experta de estas diferencias. Las etiquetas de las dos colecciones no son idénticas.

Dice mide dos veces el volumen común dividido por la suma de volúmenes. Para sangre total se agrupan las clases 1, 2 y 4 de BLAST-CT y las cinco clases de hemorragia de BHSD. Se excluye el edema de la predicción de sangre. Un corte cuenta como localizado con un solo vóxel común. La cobertura es la fracción de vóxeles anotados que se predijo como sangre.

## Ejecutar sin conexión

Usar únicamente TAC de cráneo sin contraste anonimizados en NIfTI axial 3D con UH y geometría en milímetros comprobadas. Los controles de rango no verifican por sí solos estas condiciones. El modelo no acepta capturas, ventanas JPEG ni DICOM directamente. No enviar datos de pacientes a este repositorio.

El ZIP para Windows x64 incluye los pesos y cuatro paquetes de Python. Requiere Python 3.12 x64 con el iniciador py y el entorno de ejecución de Visual C++ correspondiente. Extraer el ZIP, ejecutar instalar-windows.cmd y arrastrar un archivo .nii o .nii.gz a analizar-windows.cmd. El resultado se conserva junto al archivo, en una nueva carpeta .resultado. Instalación probada en Linux con las dependencias indicadas. Los binarios de Windows se han descargado sin ejecutarlos en Windows.

Para uso por consola desde la carpeta del motor, con Python 3.12 y CPU x64 compatible con OpenVINO, usar un entorno virtual. En Windows añadir --no-index --find-links=win al comando de instalación si se dispone del ZIP. En Linux se necesita acceso a los paquetes durante la instalación inicial.

```sh
python -m pip install --no-deps -r requirements.txt
python estudio.py imagen.nii.gz salida --modelo BLAST-CT-12.npz --visor
python estudio.py imagen.nii.gz comparacion --referencia mascara.nii.gz --etiquetas bhsd --bloque 90 --hilos 3
```

El motor genera segmentacion.nii.gz en la geometría original, resultado.json con índices de corte desde 1 en el orden del archivo y, con --visor, revision.html con la vista reorientada a LPS. El HTML contiene imágenes, debe protegerse igual que el estudio. La máscara usa 0 para fondo, 1 para sangre intraparenquimatosa, 2 para extraaxial, 3 para edema perilesional y 4 para intraventricular. El visor marca con turquesa la referencia de todas las clases cuando se aporta una máscara. El orden visual puede cambiar con la orientación.

## Implementación y verificación

El paquete BLAST-CT-12.npz contiene exclusivamente matrices float32. Se verifica su SHA-256 antes de cargarlo. El motor aplica la orientación de BLAST-CT en estudios predominantemente axiales, remuestreo a 1 mm, ventana de −15 a 100 UH y rutas a escala 5, 3 y 1. Suma las probabilidades de las 12 redes y selecciona por vóxel la clase de máxima suma. Las etiquetas regresan al espacio original por vecino más cercano. Cambiar --bloque modifica el consumo de memoria. Los bloques son múltiplos de 15 para conservar la alineación de las tres rutas.

El ejemplo del autor se procesó con las redes PyTorch en bloques de salida de 75. El caso BHSD se procesó con el nuevo motor OpenVINO FP32 en bloques de 90. Ambas tareas ocuparon simultáneamente un entorno con cuatro núcleos virtuales. La ejecución de BHSD duró unos 54 minutos. El tiempo depende de la CPU. Este motor queda separado del visor web y del importador .tacvia.

Se compararon orientación, intensidades y las salidas de cada red con el código publicado en un bloque central real de BHSD. Las 27 000 etiquetas del conjunto coincidieron. La diferencia máxima de probabilidad individual fue 0,00000293. La comparación de implementaciones cubre ese bloque y no valida el uso clínico.

Para regenerar los pesos en un entorno de desarrollo separado, instalar numpy 2.3.5 y PyTorch 2.8.0, ejecutar python exportar.py o usar --local con los archivos originales. Se verifican los doce SHA-256 publicados en originales.json antes de abrirlos con weights_only. Para repetir el control, instalar además blast-ct==2.1.0 y ejecutar python verificar.py carpeta_de_pesos imagen.nii.gz. La descarga de pesos solo ocurre al ejecutar explícitamente el exportador sin --local.

## Créditos

BLAST-CT, copyright 2020 Imperial College London. Licencia Apache 2.0 incluida en LICENSE-BLAST.txt. Esta adaptación sustituye el motor de ejecución por OpenVINO, transforma los pesos a matrices NumPy y añade controles de entrada, métricas y revisión local. Los pesos y los casos no se incluyen en Git. El estudio independiente procede de Brain Hemorrhage Segmentation Dataset, archivo label_192.zip, referencia ID_05331dc6_ID_47213b7e2e. Los resultados agregados se incluyen en el informe. No se utilizó el estudio privado del usuario.
