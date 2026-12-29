# TACV

Visor DICOM que corre entero en el navegador, pensado para TAC de cráneo.
Además de leer estudios, sirve como **instrumento de medición** para
investigación en ictus isquémico: calcula *net water uptake* (NWU), volumen
planimétrico, desviación de la línea media y ABC/2, con trazabilidad completa
de cada medida.

**→ [tacv.palmeiromed.com](https://tacv.palmeiromed.com)**

Funciona sin conexión una vez cargado. No hay servidor: todo el procesamiento
ocurre en el navegador y **ninguna imagen de paciente sale del equipo**.

---

## Lo primero, porque condiciona todo lo demás

**TACV no es un producto sanitario y no está certificado como tal.** No emite
diagnósticos ni los sugiere. Las cifras que produce son medidas sobre píxeles,
y la interpretación es siempre de quien lee el estudio.

Esto no es una fórmula de descargo: está construido así. El análisis automático
de asimetría, por ejemplo, habla de «región hipodensa de 14,2 mL, ΔUH −7,2» y
nunca de «infarto»; y viene **desactivado de fábrica** en la barra de
herramientas, para que nadie se lo encuentre sin haberlo activado a propósito.

---

## Qué hace

### Visor

Carga de carpetas o archivos sueltos, reconstrucción multiplanar, ventana/nivel
con presets, mediciones básicas (distancia, ángulo, Cobb, ROI), anotaciones,
biblioteca de casos que recuerda la carpeta entre sesiones, y exportación a PNG
o informe HTML.

El post-procesado (interpolación, denoising, CLAHE, superresolución) se hace en
WebGL2 y es **solo de visualización**: nunca toca los valores que se miden.

### Medición para investigación

- **NWU** — ROI en la lesión, ROI espejo generada automáticamente al otro lado
  de la línea media, y `NWU = (1 − lesión/contralateral) × 100`. La reflexión
  es métrica, no en píxeles: respeta el espaciado real aunque sea anisótropo.
- **Volumen planimétrico** con el espaciado deducido de `ImagePositionPatient`,
  y aviso si los cortes son irregulares o se solapan.
- **Desviación de la línea media** desde el septum pellucidum, perpendicular.
- **ABC/2** con la C derivada del número real de cortes con lesión.
- **Exportación CSV y JSON** con código de caso anonimizado, lector, fecha,
  versión de la app, metadatos técnicos del equipo y todas las ROI con sus
  coordenadas. El JSON vuelve a importarse para superponer las ROI y hacer una
  segunda lectura o una auditoría.

Todas las estadísticas se calculan sobre los **valores originales del píxel**
convertidos a unidades Hounsfield (`valor × RescaleSlope + RescaleIntercept`),
nunca sobre lo que se ve en pantalla, y excluyen el `PixelPaddingValue`.

### Modo investigación

Un interruptor que desactiva y bloquea todo el procesamiento que altera valores
de píxel, deja la ventana/nivel libre, muestra un indicador permanente, impide
que el service worker actualice la app sin confirmación, y sella cada medición
con la versión exacta y la marca de modo investigación.

Mientras está activo, el análisis automático queda **bloqueado por completo**:
ver una región marcada antes de medirla contamina la medición, y la ROI deja de
ser una observación independiente.

### Análisis automático de asimetría (en estudio)

Propone regiones hipodensas e hiperdensas comparando cada hemisferio con su
espejo, con sectores y sondas tipo ASPECTS. Exige confirmar la línea media
antes de ejecutarse: tres grados de error bastan para fabricar un mapa de
asimetría falso en un cerebro perfectamente simétrico.

**El detector propone; no mide.** Toda región aceptada se vuelve a medir por el
mismo camino validado que una ROI dibujada a mano.

---

## Revisión ASPECTS guiada

Abre una serie anonimizada compatible y entra en **IA → ASPECTS · Revisión
guiada**. Elige el hemisferio del paciente. El visor propone dos cortes con
un atlas orientativo. Revisa y ajusta cada nivel, el eje y la anatomía antes
de aceptar. Puedes recorrer los cortes vecinos y cambiar el elegido. Corregir
la geometría borra las lecturas y sondas de ese nivel en ambos lados.

- Evalúa C, L, IC, I y M1 a M6. Para medir una muestra y su espejo, toca
  la zona verde. Las sondas son de 5 mm de radio y solo cuentan de 0 a 60 UH.
  Los umbrales de las sondas antiguas ya no generan puntuación.
- La puntuación manual queda pendiente si falta alguna decisión, hay dudas
  o hay una región no evaluable. Cambiar de lado conserva ambas lecturas.
- **Revelar IA** utiliza la red opcional de 320 y un clasificador regional.
  Para leer a ciegas, espera a registrar tus diez decisiones. La señal no
  modifica el recuento. Solo se analizan los dos cortes confirmados, con
  sus vecinos como contexto. No hay validación de ASPECTS con lectores.
- En **Resumen** puedes corregir valoraciones y guardar un CSV del lado
  elegido sin imágenes ni identificadores DICOM. La sesión es temporal y
  se descarta al cambiar de serie, recargar o activar el modo investigación.

Solo investigación no comercial. La alineación puede fallar. El atlas y la
señal de IA no determinan tratamiento, cronología, diagnóstico ni descarte.

## Lectura con IA · Laboratorio opcional

**Versión web experimental 1.15.0. Solo investigación no comercial con datos
anonimizados.** Puede señalar regiones sanas y omitir lesiones. No usar para
asistencia, triaje, diagnóstico, descarte ni informes. No hay validación clínica externa.

1. Abre una TC craneal axial original sin contraste. Se requieren 10–80 cortes
   DICOM de 512 × 512, píxel cuadrado de 0,3–0,85 mm, separación uniforme de
   2–8 mm, orientación axial sin inclinación y calibración en UH.
2. Pulsa **IA**. Descarga anatomía y hemorragia, infarto visible o ambos.
   Elige **Infarto · Rápido** (192 × 192) o **Infarto · Alta resolución**
   (320 × 320). Puedes instalar ambos y ejecutar uno cada vez junto con
   anatomía. Al recargar con ambos instalados se selecciona el rápido.
   Siguen siendo válidas las redes instaladas en 1.12.0 y 1.13.0.
   El motor compartido ocupa 12 MB y cada red 89 MB. Los bloques completos
   se conservan si se corta la conexión. Espera a que figure como instalado.
3. Para otro equipo, pulsa **Guardar paquete** e **Importar** en la misma
   tarjeta del otro visor. Cada archivo .tacvweb incluye el motor. Con el
   motor instalado también se admite el ONNX exacto de la versión. El visor
   comprueba tamaño y SHA-256. No admite modelos arbitrarios.
4. Confirma que la serie cumple los requisitos y pulsa **Analizar serie**.
   Para comparar contornos alterna **Sangre** y **Sangre · contexto**, o bien
   **Patrón agudo** y **Agudo · contexto** con la red de alta resolución.
   Las variantes de contexto están desmarcadas inicialmente. La nueva capa
   de sangre revisa solo cortes ya marcados. El patrón agudo puede omitir
   más área anotada. No establece antigüedad ni excluye isquemia.
   Elige capas por color y pulsa números de corte. Los colores se mezclan
   cuando se superponen. Solo se dibujan en la vista axial. Se borran al
   cambiar de serie y se excluyen de mediciones e informes. La lectura se
   desactiva durante el modo de investigación de mediciones.
5. Para trabajar sin conexión, abre antes el visor por HTTPS y deja que su
   servicio de caché termine de instalarse. Usa el mismo navegador, perfil
   y dirección. La limpieza del almacenamiento del sitio borra los modelos.
   Una pestaña privada o un dispositivo con poca RAM puede perderlos o fallar.

El navegador necesita WebAssembly SIMD y almacenamiento IndexedDB. La IA usa
CPU en un worker y no envía DICOM para el análisis. Cada red procesa tres
cortes contiguos y promedia dos orientaciones. Las marcas se reescalan desde
la resolución propia de cada red. En 52 estudios de prueba, la versión de 320
marcó menos cortes negativos para infarto visible pero cubrió menos área anotada.
Los patrones no determinan antigüedad clínica. Ambas versiones omitieron más del
90 % del área de patrón antiguo. La desviación es exploratoria, sin medida en mm.
Consulta [método y limitaciones](models/especialistas.txt) y
[pruebas reproducibles](scripts/ia/web/README.md).

La opción **Ejemplos públicos** conserva el laboratorio CT-ICH de 4,43 MB.
Permite importar ct-ich-02.tacvia y comparar cuatro TAC públicos con
anotaciones de referencia. [Instrucciones](scripts/ia/README.md).

## Desarrollo

`dicom-parser`, `pako` y el módulo JS de ONNX Runtime Web van en `lib/`
y la única dependencia de desarrollo es `esbuild`, solo para el bundle.

```bash
npm test            # pruebas de Node sin navegador
npm run test:ia     # integración del laboratorio, configurar CHROME_PATH
npm run build       # bundle minificado en dist/  (opcional: se despliega sin empaquetar)
npm run publicar    # comprueba que todo cuadra antes de una versión
```

### Estructura

```
js/research-core.js    toda la matemática de medición, sin DOM y con pruebas
js/detect-core.js      morfología, mapas de asimetría, trazado de contornos
js/dicom-parser-bridge.js   lectura de píxeles y metadatos
js/viewport*.js        render WebGL2 y disposición
js/*-panel.js          paneles de interfaz
sw.js                  service worker: caché agresiva, primero la caché
```

`research-core.js` y `detect-core.js` son módulos puros: funcionan igual bajo
Node que en el navegador, y por eso toda la matemática se puede probar sin
abrir una ventana. Las pruebas incluyen un fantoma sintético de cabeza donde el
NWU esperado se conoce de antemano.

### Publicar

```bash
npm run publicar patch        # sube la versión, corre las pruebas, commit y etiqueta
git push origin main --follow-tags
```

La versión vive en cuatro sitios que deben coincidir —`package.json`,
`APP_VERSION`, `CACHE_NAME` y `CACHE_VERSION` de `sw.js`—. El script lo
comprueba, y también que todo lo que referencia `index.html` exista, que esté
en la caché del service worker, y que `_headers` no deje el `sw.js` cacheado en
el borde de Cloudflare.

Las tres cosas fallan igual: el despliegue parece correcto y nadie recibe la
actualización, sin ningún error que mirar.

El sitio se publica en **Cloudflare Pages** desde la raíz del repositorio, sin
paso de compilación. Los ajustes del panel y el orden de la migración están en
[DESPLIEGUE.md](DESPLIEGUE.md).

---

## Privacidad

No hay servidor, ni analítica, ni telemetría. Las imágenes se leen con la API
de archivos del navegador y los fotogramas parseados se guardan en IndexedDB,
en el equipo. La exportación de investigación excluye nombre e identificador de
paciente por construcción: usa un código derivado del `StudyInstanceUID`.

---

## Estado

En uso de prueba en un servicio de urgencias. La parte de investigación está
implementada y verificada; el análisis automático de asimetría está en estudio
y desactivado de fábrica.

El código del proyecto no tiene licencia declarada. Los ejemplos de CT-ICH
se distribuyen bajo [CC BY 4.0](models/LICENSE.txt). Si querés usarlo o colaborar, abrí un *issue*.
