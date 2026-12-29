# ASPECTS asistido · Investigación no comercial

Se conserva el [modelo AISD de 320](../alta_resolucion/README.md). El nuevo
clasificador recibe la salida de esa red y medidas bilaterales en dos cortes.
No hay etiquetas ASPECTS de lectores en los estudios utilizados. El objetivo
sustituto es si la anotación aguda (clases 2 y 3) ocupa al menos el 10 % de
los píxeles con edad conocida de una región proyectada. No equivale al criterio
clínico ASPECTS. Se excluyen regiones con más del 20 % de etiqueta 5 o menos
del 55 % de píxeles entre 0 y 60 en la ventana preparada, de cualquier lado.
La clase 4 no se contabiliza como cambio visible. Las imágenes AISD de
entrenamiento son PNG con ventana de intensidad derivada de la TC.

## Atlas y geometría

Sun Q, Wang G, Yang J y cols. [ASPECTS-281, v1](https://doi.org/10.6084/m9.figshare.26819290.v1),
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
[Artículo y metodología](https://doi.org/10.1038/s41597-024-03973-y). Se adaptaron
las cuatro plantillas de 50 a 69 años de los niveles ganglionar y supraganglionar
para la vista LPS y se remuestrearon a 2 mm. Es una referencia anatómica fija,
sin adaptación automática por edad. Se ajusta a los momentos de la mayor
componente de tejido y se escoge un par ordenado de cortes por similitud
de intensidad, tamaño y separación. En AISD se asumen 5 mm según la descripción
de la colección. En el visor se utiliza la posición física de los cortes.
Es una proyección geométrica aproximada. No se verificó contra segmentaciones
anatómicas manuales por paciente. La patología, la atrofia y la inclinación
pueden invalidar los límites.

## Reproducción

Desde el entorno privado de la fase anterior con Python 3.12, Node 24,
nibabel, scikit-learn y ONNX Runtime, definir P como este directorio, D como la
salida de 320, S como la carpeta muestra de refinamiento y A como una carpeta
privada nueva. No reutilizar cachés al cambiar el algoritmo ni versionar datos
individuales. Mantener las particiones de AISD. El muestreo S solo evita
repetir la misma inferencia del mismo ONNX para cortes ya procesados.

```bash
mkdir -p "$A"
curl -fsSL https://api.figshare.com/v2/articles/26819290/versions/1 -o "$A/details"
for id in 48742015 48742027 48742039 48742051
do
    curl -fsSL "https://ndownloader.figshare.com/files/$id" -o "$A/$id.nii.gz"
done
python3 "$P/atlas.py" "$A" > "$A/atlas.js"
cmp "$A/atlas.js" "$P/../../../js/aspects-atlas.js"
python3 "$P/verificar.py" "$D"
python3 "$P/preparar.py" "$D" "$S" "$A/cache"
python3 "$P/entrenar.py" "$A/cache" "$A"
python3 "$P/publicar.py" "$A" "$A/modelo.js"
```

La selección del clasificador de árboles y del punto de corte maximiza F1
en validación, priorizando especificidad de al menos 0,90. La referencia
compara con un solapamiento del 10 % de la máscara aguda a umbral 0,45. Las
métricas son por proyección y varias proyecciones corresponden al mismo
paciente. No son sensibilidad diagnóstica, acuerdo con neurorradiólogos
ni precisión de la puntuación total. La red base vio el entrenamiento y se
han reutilizado las particiones de trabajos anteriores. La prueba de los
árboles en JavaScript usa las mismas características que en Python.

## Control de entrega

Los [resultados agregados](resultados.json) excluyen series en las que
el algoritmo se abstuvo. El F1 regional de validación fue 0,563 frente a
0,603 para el solapamiento directo. En prueba fue 0,792 frente a 0,785.
Se ganó cobertura a costa de precisión. El clasificador solo se muestra
a petición del lector y nunca modifica el recuento manual. El siguiente paso
de validación requiere lecturas regionales independientes, revisión de la
geometría y comparación por paciente, incluidas las abstenciones.
