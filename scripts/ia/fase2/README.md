# TACV · Fase 2 de investigación

**Uso experimental no comercial. Sin validación clínica.** Estos experimentos
no cambian los archivos de la aplicación ni las descargas de la versión 1.12.0.
Los parámetros de investigación de este directorio no deben utilizarse en
asistencia, triaje, diagnóstico o informes.

Se conservaron los pesos y las particiones de los dos modelos de partida. Se
ajustaron dos clasificadores que reutilizan las salidas existentes y se probó
un método de conectividad entre cortes. No hubo reentrenamiento completo de
las redes convolucionales. Las imágenes son reales de las colecciones públicas
AISD y BHSD con anotaciones de BleedScene3D. Los conjuntos de prueba ya se
habían usado para medir la versión anterior. Estos resultados son comparaciones
internas y requieren confirmación externa.

[Protocolo fijado antes de evaluar los candidatos](PROTOCOLO.md) ·
[Instrucciones de reproducción](REPRODUCIR.md) · [Resultados completos](resultados)

## Patrón de infarto antiguo

El clasificador adicional usa 100 árboles, 35 características de imagen y de
las salidas del especialista de infarto. Se muestrearon 1.910 cortes de 301
pacientes, incluidos los 759 cortes positivos de entrenamiento. Se utilizaron
210.070 candidatos, 30.205 positivos. Se excluyeron los píxeles de antigüedad
desconocida del cálculo de las métricas de antigüedad.

En 36 estudios de validación, 14 positivos, se eligió el umbral de 0,66 con
un mínimo de 24 píxeles conectados por corte en la cuadrícula de 192 × 192.
El Dice global pasó de 0,105 a 0,142. El número de cortes negativos marcados
bajó de 79 a 65. Ambas versiones tuvieron alguna intersección en 5 de los 14
estudios positivos. Cinco estudios reúnen aproximadamente el 95 % del área
de patrón antiguo a resolución original en validación. Por eso también se
calculó la media por estudio positivo.

### Resultado en los 52 estudios de prueba AISD

| Patrón antiguo | Versión 1.12.0 | Candidato |
|---|---:|---:|
| Dice global | 0,117 | 0,152 |
| Dice medio por estudio positivo | 0,065 | 0,109 |
| Cobertura de la referencia | 7,0 % | 10,6 % |
| Precisión por píxel | 36,7 % | 26,8 % |
| Estudios positivos con alguna intersección | 12/27 | 12/27 |
| Estudios negativos con marcas | 12/25 | 10/25 |
| Cortes positivos con alguna intersección | 39/145 | 43/145 |
| Cortes negativos marcados | 78/1.361 | 80/1.361 |

El cambio de Dice medio por estudio positivo fue de +0,044 con un intervalo
exploratorio del 95 % de +0,014 a +0,083. Para el cambio de Dice global el
intervalo fue de −0,006 a +0,059. Aunque mejora el solapamiento medio, se
marcó más tejido fuera de la referencia y la mayoría del área anotada siguió
sin detectarse. El límite de falsos positivos por corte usado para seleccionar
la configuración en validación no se mantuvo en prueba. Añadir el nuevo mapa
al de infarto visible también redujo ligeramente el Dice global, de 0,648 a
0,647. **Mantener el clasificador en investigación, sin activar la unión.**

Para la siguiente comparación conviene aumentar la resolución de las regiones
pequeñas durante el entrenamiento y disponer de anotaciones independientes
de infarto antiguo, incluyendo controles sin lesión. En los 759 cortes positivos
de entrenamiento la mediana del área marcada fue de 71 píxeles a 192 × 192.
Conviene medir cuánto detalle se pierde al reducir las imágenes desde 512 × 512.

## Desviación de línea media asociada a hemorragia

Se reestimó la posición central, combinando la curvatura con signo en cortes
vecinos, la asimetría ventricular y el lado de la sangre. La etiqueta de
referencia es una relación anotada y no una distancia. En validación los dos
métodos detectaron dos de los tres positivos y dejaron uno sin evaluar.

| Prueba en 39 estudios | Versión 1.12.0 | Candidato |
|---|---:|---:|
| Positivos marcados | 5/12 | 3/12 |
| Positivos con salida negativa | 7 | 6 |
| Positivos sin resultado | 0 | 3 |
| Falsas alertas | 8/27 | 5/27 |
| Negativos sin resultado | 0 | 1 |

**Descartar el candidato.** Cuatro estudios sin resultado, tres de ellos
positivos, impiden interpretar la reducción de alertas como una mejora fiable.
La regresión anterior también falla con frecuencia. Una futura evaluación
debe disponer de referencias independientes con puntos anatómicos y medida
en milímetros si se pretende estimar desplazamientos físicos.

## Continuidad de las regiones entre cortes

**Infarto visible.** Ninguna configuración superó los requisitos de validación.
Se conservó el mapa original. No se seleccionó otra configuración en prueba.

**Sangre.** En 10 estudios de validación se eligieron umbrales de 0,18 y 0,40.
En los 39 estudios de prueba los resultados fueron mixtos.

| Sangre | Versión 1.12.0 | Candidato |
|---|---:|---:|
| Dice global | 0,695 | 0,691 |
| Dice medio por estudio positivo | 0,577 | 0,586 |
| Cobertura de la referencia | 63,5 % | 68,4 % |
| Precisión por píxel | 76,7 % | 69,8 % |
| Estudios con alguna intersección | 37/39 | 37/39 |
| Cortes positivos con alguna intersección | 366/523 | 380/523 |
| Cortes negativos marcados | 44/659 | 44/659 |

Se recuperaron 15 cortes positivos y se perdió uno. De las falsas marcas
por corte, se corrigieron 11 y aparecieron 11 nuevas. El intervalo del 95 %
para el cambio de Dice global fue de −0,014 a +0,009. El aumento de cobertura
se acompañó de menor precisión. **Conservar la versión de partida.**

Una intersección puede ser un solo píxel. Un estudio sin ninguna marca no
descarta patología. Estas cohortes no permiten estimar la especificidad por
paciente de las capas de sangre ni de infarto visible.

## Verificación de la implementación

En los mismos tensores de entrada, el código local de JavaScript ejecutado en
Node reprodujo las máscaras calculadas en Python para 1.052 cortes de validación
y 1.506 de prueba de patrón antiguo. La continuidad de sangre coincidió en
342 cortes de validación y 1.182 de prueba. Las decisiones de desviación y las
abstenciones coincidieron en las 49 series anatómicas. Esto comprueba el
posprocesamiento. No se ha activado en la interfaz ni evaluado en hardware móvil.

Los tres experimentos permanecen separados de la versión web que se descarga.
Ninguno justifica reemplazar las capas actuales. Las limitaciones previas de
esas capas siguen vigentes. No deben emplearse para decisiones clínicas.

## Segunda comparación anatómica

Se entrenó un clasificador de 70 árboles en 50 volúmenes. Usa intensidades,
contexto local y las probabilidades de las redes de partida. Para la desviación
se ajustó otra regresión logística con rasgos de alineación relativos al cráneo.
Se exploraron umbrales de sangre en diez series de validación y se congeló
el valor de 0,34. Esta exploración posterior reutiliza los mismos conjuntos,
por lo que no constituye una confirmación independiente.

En las 39 series de prueba, el Dice de sangre pasó de 0,695 a 0,733, la cobertura
de 63,5 % a 65,9 % y la precisión por píxel de 76,7 % a 82,5 %. Se localizaron
388 de 523 cortes positivos frente a 366. Sin embargo, las marcas en cortes
negativos aumentaron de 44 a 51 de 659. La desviación pasó de 5 a 2 aciertos
sobre 12 positivos y de 8 a 6 falsas alertas sobre 27 negativos. El candidato se
abstuvo en dos positivos y un negativo. Se mantienen ambas funciones de partida.
[Tablas de prueba](resultados/contexto-test.json) · [Parámetros](resultados/contexto.json).

El experimento de [infarto a 320](../alta_resolucion/README.md) se ofrece
por separado en 1.13.0. Todos los resultados siguen siendo exploratorios.
