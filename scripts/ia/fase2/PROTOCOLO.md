# Fase 2 · Protocolo de comparación interna

Solo investigación no comercial. Los resultados no permiten diagnosticar, descartar
lesiones ni definir tratamiento. Esta rama deja intactos el visor y las dos redes
de la versión web 1.12.0. Los módulos de investigación no se cargan desde index.html.

La referencia es el commit 6e23c3a. Se mantienen sin cambios los identificadores,
las particiones, las etiquetas, la normalización, la reflexión horizontal y los
pesos [registrados](../especialistas/registro.json). Véanse [fuentes y condiciones
de uso](../especialistas/README.md). Los casos de prueba ya se evaluaron en la
fase anterior. Su reutilización permite comparar versiones, aunque no constituye
una validación independiente. Se requiere una nueva cohorte para confirmar cualquier
mejora. Las series locales del hospital quedan fuera de este experimento.

## Comparaciones

- **Patrón antiguo (AISD).** Conservar los 301 estudios de entrenamiento y todos
  sus cortes con etiqueta 1. Por paciente añadir hasta dos cortes con infarto
  agudo sin etiqueta 1 y dos sin ambas anotaciones. Los dos cortes de contexto de
  cada entrada se toman antes de muestrear. Para candidatos con puntuación de
  patrón antiguo mayor que 0,065 y de patrón agudo como máximo 0,5 se ajustan
  cien árboles de gradiente con 35 características de imagen, contexto local y
  salidas de la red. Por paciente se muestrean hasta 450 vóxeles positivos y 600
  negativos. La etiqueta 5 de antigüedad desconocida queda fuera del ajuste y
  del cálculo de las métricas de antigüedad. La etiqueta 4 no es un objetivo
  visible. El submuestreo altera la prevalencia y los valores resultantes no
  son probabilidades clínicas. La red base ya vio los pacientes de entrenamiento.
  El segundo clasificador podría sobreajustarse a sus aciertos.
- En las 36 series de validación elegir un umbral entre 0,02 y 0,98 y un área
  mínima por componente de 1, 8 o 24 píxeles a 192 × 192. Maximizar 60 % de
  Dice medio por estudio positivo y 40 % de Dice global. Restringir las falsas
  alarmas a un máximo igual al basal, tanto por estudio como por corte negativo.
  Evaluar aparte qué pasaría si se añadiesen las nuevas regiones al mapa de
  infarto visible. No se cambia la salida aguda ni se reinterpretan etiquetas
  sin antigüedad.
- **Desviación asociada a hemorragia (BleedScene3D).** Regresión logística
  regularizada sobre las segmentaciones automáticas de los 50 volúmenes de
  entrenamiento. Usar deflexión con signo de la zona central de la línea media
  respecto a sus extremos, consistencia entre cortes, asimetría ventricular y
  lateralidad de la sangre. Los vecinos son índices consecutivos, sin normalizar
  distancias físicas. La etiqueta es una relación anotada, sin medida en mm.
  Umbral fijo de 0,5. Informar abstenciones y todas las celdas de la tabla de
  clasificación. La exclusión por sujeto durante el entrenamiento solo reajusta
  la regresión y no estima el rendimiento del sistema completo. La validación
  tiene apenas 10 casos. El control con máscaras manuales sirve únicamente
  para comprobar la geometría en entrenamiento.
- **Continuidad del volumen.** Probar por separado sangre e infarto visible
  con una región de umbral bajo unida a una semilla de umbral alto en vecindad
  de 26 vóxeles. Usar las rejillas de continuidad.py. En validación, conservar
  todos los estudios previamente localizados, exigir al menos el mismo total
  de cortes localizados, cobertura, Dice global y medio, y no aumentar cortes
  negativos alertados. Si no hay opción admisible, conservar la versión basal
  y omitir esta comparación en prueba. El resultado se considera independiente
  de la regresión de desviación y del modelo de patrón antiguo.

## Análisis y decisión

Los 52 estudios AISD y los 39 BleedScene3D de prueba se utilizan después de
fijar los parámetros respectivos. Una intersección de un solo píxel cuenta
como localización. El Dice medio incluye los estudios positivos en la máscara
de referencia. La cobertura es la fracción del área anotada recuperada.
La precisión por píxel es la fracción de la máscara predicha que coincide con
la referencia. Los intervalos de cambio de Dice son percentiles de 4.000
remuestreos emparejados por estudio, con semilla fija. Son exploratorios y
no se corrigen por comparaciones múltiples.

Se informarán ganancias y pérdidas, aunque el candidato resulte peor. La
cohorte de hemorragia no permite estimar especificidad por paciente para sangre,
ni la de infarto para cualquier infarto visible. Mantener los cambios aislados
hasta obtener evidencia suficiente en negativos, lesiones pequeñas, distintos
equipos y una cohorte externa. La paridad de JavaScript se comprueba con los
mismos tensores reales que Python, sin transferir datos a servicios externos.
