# Subtipos de hemorragia en TC sin contraste

Experimento interno de investigación no comercial. No se distribuye como
herramienta diagnóstica. Los resultados de cada categoría son independientes.
Pueden coexistir varias en una sola región, corte o serie. La ausencia de
alertas no descarta una hemorragia.

## Protocolo

Se congeló la red de anatomía de TACV. Se conservaron los grupos por sujeto
de [BHSD y BleedScene3D](../especialistas/README.md), excluyendo la auditoría
y las discrepancias geométricas. BHSD aporta las cinco anotaciones originales.
Los pesos de la red base se ajustaron con el grupo de entrenamiento, de modo
que sus mapas en ese grupo pueden ser optimistas. No se usan las referencias
de validación o prueba para extraer descriptores.

1. Comprobar el SHA-256 de BHSD, la geometría imagen-máscara y la identidad de
   los píxeles preparados. Mantener todos los cortes de validación y prueba.
   Solo para las series extra de entrenamiento se reutiliza el muestreo
   estratificado de [refinamiento](../refinamiento/README.md).
2. Agrupar por corte los píxeles con salida de sangre de la red base superior
   a 0,30 en componentes de ocho vecinos de al menos tres píxeles. JavaScript
   calcula 50 descriptores de forma, contacto con tejido hiperdenso,
   intensidad, simetría, contexto de cortes contiguos y anatomía.
3. Para cada subtipo, entrenar un clasificador de árboles potenciados. Una
   región es positiva si coincide con al menos tres píxeles de la clase y
   estos cubren al menos el 10 % de la región. Se ponderan los componentes
   por el inverso de la raíz de su número por paciente.
4. Usar el máximo por paciente y clase. Fijar los umbrales por F1 en los
   diez casos de validación, en pasos de 0,10 de 0,25 a 0,85. El desempate
   favorece el umbral más alto. Los valores no son probabilidades calibradas.
5. Evaluar contra la presencia de cada subtipo en la anotación original
   completa, incluso si se perdió al remuestrear o faltaron candidatos.
   La columna `localizados` exige además que alguna alerta alcance el
   solapamiento del paso 3. Un acierto por paciente puede tener localización
   errónea. El VPP depende de la prevalencia de esta colección seleccionada.

Los resultados se mantienen fuera de la interfaz. Antes de considerar una
prueba visible se requiere como filtro de ingeniería un mínimo de diez casos
positivos por clase, sensibilidad y VPP de al menos 0,80 por clase y revisión
de las localizaciones. Superar este filtro no acredita utilidad clínica.
Faltan pacientes independientes con y sin hemorragia, lecturas de referencia
y comprobaciones de generalización a otros centros y equipos.

## Reproducir sin conexión

Partir de las cachés privadas de [fase 2](../fase2/REPRODUCIR.md) y del
directorio extra de refinamiento. Ejecutar desde donde estén prepared y
fase2/anatomia. Usar Node, Python, NumPy, SciPy, nibabel, pyzipper y
scikit-learn 1.8.0. Definir P como esta carpeta, BHSD como el zip original,
EXTRA como el directorio extra y U como una carpeta privada nueva.

```bash
mkdir -p "$U"
python3 "$P/preparar_subtipos.py" "$BHSD" "$EXTRA" "$U/features"
python3 "$P/verificar.py" "$U/features"
python3 "$P/entrenar.py" "$U/features" "$U/salida"
```

El último comando genera subtipos.json y resultados.json. Comprueba la
equivalencia de los cinco clasificadores de entrenamiento y de inferencia
JavaScript en todos los componentes. La extracción en JavaScript usa los
mapas de la red de entrenamiento, sin evaluar aquí la conversión ONNX.
No versionar cachés ni resultados individuales. Véanse las condiciones de
las [fuentes originales](../especialistas/README.md) antes de redistribuir.

## Resultados internos

Se entrenó con 138 series de 137 pacientes y se reservaron 10 pacientes para
validación y 39 para prueba. No se reutilizó la serie de auditoría. Una
serie de entrenamiento adicional tenía geometría incompatible con su máscara.
Solo 11 pacientes de entrenamiento aportaron regiones epidurales positivas.
Las particiones ya se habían usado para estudiar la red base. Se necesitan
datos externos para evaluar esta cascada de modelos.

| Subtipo | Pacientes positivos | Con candidato coincidente | Detectados | Localizados | Falsos positivos |
|---|---:|---:|---:|---:|---:|
| Epidural | 4 | 4 | 0 | 0 | 0 |
| Intraparenquimatosa | 29 | 28 | 22 | 22 | 1 |
| Intraventricular | 26 | 25 | 21 | 21 | 0 |
| Subaracnoidea | 19 | 12 | 10 | 7 | 7 |
| Subdural | 14 | 9 | 8 | 7 | 5 |

En epidural ningún umbral del protocolo detectó un positivo en validación.
La regla de desempate devolvió 0,85 sin valor operativo. Al no haber alertas,
el VPP es indefinido. No se reajustaron umbrales tras observar la prueba.
Para subaracnoidea y subdural la red previa ya pierde 7 y 5 pacientes,
respectivamente, antes de clasificar. Se priorizan más anotaciones de los
tres subtipos, propuestas a mayor resolución y evaluación en una cohorte
independiente antes de considerar integrarlos.

[Resultados por partición](resultados.json). Se compararon las decisiones
de JavaScript y Python sobre los 2 494 componentes de las tres particiones.
No hubo discrepancias. Esa coincidencia solo verifica la implementación.
