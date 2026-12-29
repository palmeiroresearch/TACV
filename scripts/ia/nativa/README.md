# Evaluación de refinadores nativos de 512 × 512

Investigación no comercial en datos públicos. No hay validación clínica,
despliegue automático ni cambios en los modelos del visor. La salida del
experimento no se debe usar para descartar lesiones ni tomar decisiones
clínicas. Los datos originales, particiones por identificador, predicciones y
pesos de esta etapa se guardan fuera del repositorio.

## Pregunta y comparadores

¿Aporta el detalle de la imagen original una mejora sobre la predicción de
TACV? ¿Qué añaden las variables de intensidad y de simetría cuando se mantiene
la resolución constante?

* El comparador es la red base de anatomía de 192 o la de infarto de 320,
  con sus umbrales previos y proyección de la máscara al corte original.
* El candidato de imagen utiliza tres planos originales de la misma serie y
  las tres predicciones congeladas de la red correspondiente. Aprende una
  corrección de los logits mediante un codificador y decodificador convolucional.
* El candidato híbrido añade intensidad, contraste y dispersión locales,
  comparación aproximada con el lado opuesto y, solo en BHSD, un intervalo
  de densidad y proximidad a estructuras hiperdensas. La reflexión usa el
  centro de la imagen. Puede fallar por rotación, asimetría o efecto de masa.
* Un control exploratorio para sangre aplica umbrales en UH, diferencia
  contralateral y exclusión de hiperdensidades próximas. Los umbrales se
  fijaron antes de evaluar. Este control permite medir las limitaciones de
  las reglas sobre calcificaciones, zonas próximas al hueso y lesiones tenues.
  No es un criterio clínico.

El diseño separa la contribución de los descriptores en la segunda etapa.
La comparación con la red base cambia también la arquitectura, por lo que no
aísla el efecto del tamaño de la matriz. No se agrega detalle mediante
superresolución. Los recortes de entrenamiento conservan el muestreo nativo
y se alternan con cortes completos. La evaluación siempre usa 512 × 512.

## Datos de desarrollo

Se mantienen las particiones de [especialistas](../especialistas/README.md),
[320](../alta_resolucion/README.md) y [refinamiento](../refinamiento/README.md).
No se entrena con los estudios del hospital. No se procesan casos de prueba
ni auditoría durante el ajuste.

| Tarea | Series de ajuste | Cortes centrales usados | Series de validación | Cortes de validación |
|---|---:|---:|---:|---:|
| Anatomía, sangre y subtipos | 139 | 2529 | 10 | 342 |
| Infarto visible, agudo y antiguo | 301 | 1679 | 36 | 1052 |

BHSD aporta intensidades de TC en NIfTI. El lector comprueba geometría y
reproduce la transformación de cada volumen de referencia. Se preservan
los canales de ventrículos, línea y sangre de BleedScene3D. En las 89 series
adicionales no se penalizan los dos primeros canales. Las cinco máscaras de
subtipo provienen de BHSD. Una discordancia geométrica en entrenamiento
inhabilita la supervisión de esos cinco canales en esa serie. Para epidural
hay solo 84 cortes centrales positivos en el muestreo. La línea media es una
máscara anatómica, no una estimación de la desviación.

AISD proporciona PNG con ventana de TC, sin acceso a la escala completa en UH.
La transformación inversa de ventana aproxima la intensidad dentro de su rango.
Se excluye la clase 5 del ajuste y evaluación de antigüedad. Los PNG de RSNA
del [experimento por corte](../subtipos/rsna/README.md) no contienen máscaras
por píxel y no se usan como referencia espacial para los subtipos.

Se reutilizan los mapas calculados antes del entrenamiento, incluidos cortes
seleccionados de las series extra y de AISD. El muestreo altera la prevalencia.
Los modelos base conocen el entrenamiento y los datos de validación ya se han
usado en iteraciones anteriores. Solo cabe comparación interna.

## Ajuste y decisión

Cada tarea mantiene dos redes y optimizadores independientes. Ambas reciben
los mismos cortes y recortes. Se alternan positivos, negativos difíciles,
focos pequeños y ejemplos de clases escasas. La red usa un lote de cuatro,
AdamW, tasa máxima 0,00085, calentamiento y descenso cosenoidal, recorte del
gradiente, promedio móvil y pérdida de Dice más focal. Cada 16 pasos se
incluye un lote completo de 512, con recortes nativos de 192 y luego 256
en los demás pasos. Se guardan los parámetros y el estado de cada optimizador
de forma atómica en los pasos 2, 5, cada 25 y en pausas controladas.

Se programan hasta 3600 pasos por candidato. En los pasos 300, 1200, 2400 y
3600 se evalúa el promedio móvil en las series completas. Las medidas por
canal incluyen Dice global, Dice medio por serie positiva, cobertura del área
anotada, precisión por píxel, cortes negativos alertados, series negativas
alertadas y cobertura en cortes con hasta 900 píxeles positivos. Ese límite
está expresado en píxeles y no cuantifica el volumen ni el tamaño de cada
lesión. La función de selección de evaluar512.py prioriza sangre en la primera
tarea y combina los tres canales en la segunda. El mejor paso según dicha
función puede no ser el mejor para un subtipo. Los cinco subtipos se evalúan
por separado. El punto de corte fijo 0,5 para ellos es exploratorio.

No se promueve ningún candidato directamente. Antes de cambiar TACV se
requieren como mínimo comparación con las capas de contexto opcionales,
revisión de falsos positivos y omisiones por clase y por paciente, medición
de latencia y memoria de navegador y prueba independiente del modelo
congelado. ASPECTS necesitará una comprobación separada si cambia la red
de infarto. Los resultados del refinador no son puntuaciones ASPECTS.

## Ejecución y recuperación

Usar el entorno del entrenamiento anterior, con PyTorch 2.8, NumPy, SciPy,
nibabel, pyzipper y Pillow. Desde el directorio de trabajo privado de fase 2,
definir P como este directorio de scripts, B como salida nueva, H como
directorio de 320, F como directorio de refinamiento y ZIP como label_192.zip.
Además de las cachés y fuentes anteriores se requieren scene.zip, prepared,
fase2/anatomia, images.zip, ischemia y el ZIP original de máscaras AISD.
No mezclar cachés de ejecuciones que usen geometría, versión o datos distintos.

```bash
python3 "$P/datos512.py" sangre "$B" "$ZIP" "$F" "$H"
python3 "$P/datos512.py" infarto "$B" "$ZIP" "$F" "$H"
python3 -u "$P/entrenar512.py" "$B" --hours 8
```

El último comando elige CUDA si está disponible. El presupuesto de horas es
por ejecución. Una validación en curso puede prolongarlo. Al reiniciar
se recupera el último paso guardado, con el optimizador y el promedio móvil.
Un bloqueo de archivo impide ejecutar dos tareas sobre la misma salida.
Para detener de forma controlada crear el archivo pausa en B y retirarlo
antes de reanudar. Cada tarea escribe estado.json, ultimo.pt, medidas
agregadas por paso y el mejor archivo por variante después de validar.

Para comprobar la restauración y la exportación ONNX se usan entradas de
validación reales. Instalar ONNX 1.19.1 y ONNX Runtime 1.23.2. Con
`--smoke` se prueba un corte con los últimos pesos sin publicar el binario.
Sin ese parámetro se requiere un candidato seleccionado, se comparan tres
cortes y se guardan las diferencias y el modelo en el directorio privado.
La exportación requiere planos nativos y mapas base interpolados. No es
un paquete autónomo compatible con el importador actual del visor.

```bash
for task in sangre infarto
do
    python3 "$P/verificar512.py" "$B" "$task"
    python3 "$P/exportar512.py" "$B" "$task" hibrido --smoke
done
```
