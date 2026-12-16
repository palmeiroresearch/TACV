# TACV Demo para Mac Intel

Demo técnica local para macOS Ventura 13. Descomprimir el ZIP en Finder, mover
TACV Demo.app a Aplicaciones y usar Control + clic → Abrir la primera vez.
La firma ad hoc carece de identidad Developer ID y de notarización. No desactivar
Gatekeeper. Para verificar el paquete en un Mac con las herramientas de desarrollo:

```sh
codesign --verify --deep --strict --verbose=2 "/Applications/TACV Demo.app"
```

## Ensayo

1. Con el wifi apagado, pulsar **Cargar demo sintética**. El fantoma del
   repositorio se ha convertido en 32 archivos DICOM para ejercitar el lector.
   Comprobar el contador 16 / 32 y el identificador FANTOMA.
2. Desplazarse por los cortes y ajustar ventana y nivel con arrastre secundario.
   Si la GPU permite MPR, comprobar los tres planos. La barra de herramientas
   se puede desplazar horizontalmente.
3. Usar ⌘R para volver al inicio o ⌘Q para salir. La sesión es temporal.
   Los archivos exportados sí permanecen en disco.

Esta variante no incluye la pasarela PACS de TACV-Desktop ni conecta con el
sitio publicado. Bloquea ventanas emergentes, incluida la de impresión.
Usar datos sintéticos. No se ha validado para decisiones clínicas.

## Regenerar desde la raíz del repositorio en Linux x86_64

Se necesitan Git, Node.js, Python 3 con pydicom 3.0.1, zip, unzip y
[rcodesign 0.29.0](https://github.com/indygreg/apple-platform-rs/releases/tag/apple-codesign/0.29.0)
en PATH. Verificar el SHA-256 publicado de rcodesign antes de instalarlo.
El script comprueba el SHA-256 de Electron antes de extraerlo.

```sh
curl -fL -o /tmp/electron-v45.7.0-darwin-x64.zip https://github.com/electron/electron/releases/download/v45.7.0/electron-v45.7.0-darwin-x64.zip
python3 scripts/mac-demo/build.py /tmp/electron-v45.7.0-darwin-x64.zip
```

El ZIP se genera en dist/mac/. Cada ejecución asigna identificadores DICOM nuevos.
La aplicación usa la copia de los recursos web incluidos en Git, sin modificar
el visor de origen. Para actualizar Electron hay que comprobar la versión mínima
de macOS, la arquitectura y el nuevo hash oficial.

## Biblioteca de la revisión 2

En **Biblioteca de casos → Abrir carpeta de casos** se puede elegir una
carpeta con imágenes sueltas o varios niveles de subcarpetas. El selector
entrega referencias de solo lectura. El índice dura hasta recargar o cerrar la
aplicación. El botón de reindexación vuelve a pedir la carpeta.

Se admiten nombres sin extensión, .dcm y .dicom. Descomprimir los ZIP primero.
El índice usa los identificadores DICOM y muestra la serie de más imágenes
por estudio, sin localizadores. Se omiten las cabeceras ilegibles o que no
incluyan los identificadores de estudio, serie e imagen dentro del límite de
lectura de 2 MiB. La carga no activa una serie si faltan imágenes del índice.

Para comprobar la biblioteca en una instancia de ensayo con Electron y
depuración local, usar Node y pydicom. El primer argumento es la ruta al
directorio de ejemplos sintéticos de la aplicación extraída y el segundo es
el puerto local de depuración de esa instancia. Ejecutar desde la raíz del
repositorio con una instancia sin otros estudios abiertos.

```sh
node scripts/mac-demo/test-library.cjs "/ruta/TACV Demo.app/Contents/Resources/app/viewer/sample" 9690
```

La prueba intercepta la elección de carpeta y entrega directorios temporales
al control real. El diálogo de Finder y los permisos del sistema se comprueban
por separado en macOS.

## Revisión 3

- El panel de datos sigue al visor y al corte seleccionados. Una selección
  parcial se abre en otra pestaña. La lectura original queda en su serie.
- Los cortes se ordenan por posición física cuando se puede calcular.
  El MPR requiere una pila axial compatible, escala y posiciones regulares.
- El lector acepta imágenes individuales MONOCHROME2 sin compresión de
  8 o 16 bits. Rechaza series con archivos ilegibles o identidad insuficiente.
- El JSON de investigación v3 usa claves por imagen y omite notas y texto
  libre de anotaciones. Las mediciones de plano requieren la misma pila.
  El control Anon oculta campos en pantalla. Revisar los códigos manuales y
  cualquier texto que forme parte de los píxeles antes de compartir imágenes.

La verificación automatizada usa datos sintéticos. Sigue pendiente la
comparación independiente con un visor de referencia en los equipos de destino.
