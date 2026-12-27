# Candidato experimental de infarto de 320 × 320

Solo investigación no comercial con AISD. Sin validación clínica. No usar para
asistencia, triaje, diagnóstico, descarte ni informes. Este directorio no se carga
desde el visor. El ONNX de 320 no es compatible con el importador de la versión
1.12.0, que requiere el modelo registrado de 192.

Se ajustó la red de infarto registrada a partir de los PNG originales de 512.
Se mantuvieron 301 series de entrenamiento, 36 de validación, 52 de prueba y
9 de auditoría. La prueba se reserva para la comparación posterior al ajuste.
Son las mismas particiones de las investigaciones anteriores y no constituyen
validación externa. Fuentes y condiciones en [especialistas](../especialistas/README.md).

## Ejecución

En Linux con el [entorno de entrenamiento](../especialistas/requirements-training.txt)
y ONNX 1.19.1, ONNX Runtime 1.23.2 y Python 3.12, trabajar en una carpeta privada
fuera del repositorio. Se necesitan images.zip y 1d08fFpEvK4D6YTKfRlNuv_OlIxigZxl6.zip
con imágenes y máscaras de AISD, ischemia/cases.json generado por preparar_aisd.py
y el checkpoint infarto.pt de la versión anterior. Definir H como la ruta absoluta
a este directorio y D como una carpeta privada de salida. Usar una carpeta nueva
si se cambia de modelo, datos o protocolo.

```bash
bash "$H/lanzar.sh" "$D"
```

El entrenamiento es reanudable desde ultimo.pt, con optimizador, estado del
generador aleatorio y promedio de pesos. Usa seis ejemplos por lote, con muestras
aleatorias, cortes sin infarto visible anotado, infarto visible, agudo, antiguo
y antiguo pequeño. Los tres cortes de entrada permanecen en el mismo estudio.
Se congelan las primeras capas del codificador. Se usa AdamW con tasas máximas
de 0,00005 y 0,00025, calentamiento, descenso cosenoidal y supervisión multiescala.
Se evalúa el promedio móvil de pesos al terminar la primera época y cada tres.
La selección combina Dice global, Dice medio de positivos, precisión y penalización
por marcas en cortes negativos. Ese criterio de selección no es una tasa de acierto.
En esta ejecución se completaron 18 épocas de 96 pasos con 8.244 cortes de
entrenamiento. El mejor candidato fue el de la época 18.

El exportador usa ONNX FP32, opset 17, entrada ct de tamaño [1,3,320,320] y
salida prob del mismo tamaño. Los canales son visible, agudo y antiguo. La
comparación de exportación aplica reflexión horizontal, promedia las puntuaciones
y comprueba las máscaras con los umbrales históricos. La paridad de conversión
no demuestra superioridad diagnóstica.

## Comparación separada

Requiere también la caché del modelo anterior generada desde el mismo directorio
privado. Con F apuntando a scripts/ia/fase2 y los datos de 192 ya preparados

```bash
python3 "$F/predecir.py" infarto/val infarto/test
python3 "$H/evaluar320.py" "$D"
```

El evaluador reconstruye las máscaras de ambos modelos por vecino más próximo en
la cuadrícula original de 512 y usa las mismas anotaciones. En validación explora
umbrales por canal entre 0,25 y 0,95 en incrementos de 0,05. Restringe las alertas
en estudios y cortes negativos al nivel de la versión anterior. Entre las opciones
que cumplen, elige por Dice medio (45 %), Dice global (35 %) y precisión (20 %).
Si no hay opción admisible, usa el umbral original solo para documentar el fallo.
Después comprueba los límites con todas las capas reconciliadas. Las regiones
de edad desconocida quedan fuera de las métricas de antigüedad.

Se escribe umbrales.json antes de procesar la prueba y prueba.json al finalizar.
Los intervalos de cambio de Dice usan 4.000 remuestreos emparejados por serie.
Las predicciones intermedias quedan en la carpeta privada para reanudar el cálculo.
El proceso no instala modelos, no publica resultados ni modifica la versión web.
