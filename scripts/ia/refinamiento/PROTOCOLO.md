# Comparación interna de los modelos de contexto

Uso exclusivo de investigación no comercial. Referencia web 1.13.0. Mantener
la primera etapa congelada, incluida la normalización y reflexión. Las particiones
de prueba ya se usaron en etapas anteriores. Los resultados son exploratorios y
no constituyen validación clínica ni una estimación de especificidad por paciente.

* Sangre a 192. Entrenar con las 50 series de BHSD con anotaciones de BleedScene3D
  y 89 adicionales de BHSD, separadas de las 10 de validación y 39 de prueba.
  En las adicionales usar todos los cortes con 1 a 100 píxeles positivos y hasta
  tres grandes y tres negativos por serie. Se considera pequeña la superficie
  anotada en un corte con 1 a 100 píxeles de la cuadrícula de 192. No es una
  medida de volumen, diámetro ni de lesiones individuales. La nueva máscara
  de sangre solo puede marcar cortes que ya tengan señal en la capa original.
* Patrones agudo y antiguo a 320. Mantener las 301 series AISD de entrenamiento,
  36 de validación y 52 de prueba. Muestrear todos los cortes con patrón antiguo
  y añadir por estudio hasta dos borrosos, uno claro, uno con lesión invisible y
  uno negativo. Objetivos 2 y 3 para agudo, 1 para antiguo. Excluir 5 del ajuste
  y evaluación, y no considerar 4 como marca visible. Evaluar contra los originales
  a 512 por vecino más próximo. Medir aparte la cobertura de la etiqueta 3.
  No se dispone del intervalo individual desde el inicio de síntomas. El aspecto
  borroso no demuestra isquemia hiperaguda.
* Ajustar 135 árboles por objetivo con gradiente, regularización y muestreo por
  serie. Los pacientes de entrenamiento son conocidos por la red de partida.
  No tratar las puntuaciones como probabilidades calibradas. Las entradas usan
  vecindarios a tres escalas, cortes contiguos, reflexión lateral y probabilidades
  de las redes originales. Sin datos identificativos ni resultados del hospital.
* Elegir umbral y mínimo de píxeles por corte en validación. Priorizar Dice
  global, Dice medio por estudio positivo, cobertura del subgrupo y precisión.
  Comparar contra la capa de partida. Para integrar una capa opcional se exige
  en prueba mayor Dice global sin disminuir el medio por estudio, sin aumentar
  los cortes negativos marcados ni las alertas por estudio negativo, sin perder
  estudios con intersección en el total y sin empeorar la cobertura del subgrupo
  objetivo. Si no cumple, conservar el experimento fuera del visor. Los
  intervalos de los cambios de Dice se estiman con 4.000 remuestreos emparejados
  por serie, sin corrección por comparaciones múltiples. No modificar la
  desviación de la línea media ni la máscara de infarto visible.

## Análisis posterior de contorno antiguo

El modelo antiguo libre incumplió el límite de falsas marcas por corte. Tras
conocer este resultado se propone una comparación exploratoria adicional, sin
cambiar pesos, umbral ni mínimo de píxeles. Limitar las adiciones a componentes
conectados con la marca antigua inicial en el mismo corte (ocho vecinos) y fuera
de la marca aguda original, manteniendo los píxeles antiguos de partida.
Se aplican los mismos límites y se exige además una mejora de cobertura de al
menos dos puntos porcentuales en validación y prueba. La decisión de explorar
esta variante usó resultados previos de prueba. No es una evaluación independiente.
