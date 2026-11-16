# Desplegar TACV

El visor se publica en **tacv.palmeiromed.com**. Lo que se sirve es la **raíz
del repositorio tal cual** — `index.html`, `js/`, `css/`, `lib/` — sin paso de
compilación. `build.js` existe y genera `dist/` minificado, pero **eso no es lo
que se despliega**: lo que mide pacientes es el código legible del repositorio,
y la migración a Cloudflare no cambia eso.

---

## Publicar una versión

```
node scripts/publicar.js minor      # o patch, o 1.11.0
git push origin main --follow-tags
```

El script hace todo lo que se puede olvidar: corre las pruebas, sube la versión
en **los cuatro sitios** donde vive, comprueba que nada referenciado falta, que
el service worker lo precachea todo y que `_headers` protege el `sw.js`. Se
niega a publicar si algo de eso no cuadra. Después crea el commit y la etiqueta.

**El push nunca lo hace solo.** Es el único paso irreversible.

---

## Cloudflare Pages

### Crear el proyecto

Workers & Pages → Create → Pages → Connect to Git → repositorio `TACV`.

| Campo | Valor |
|---|---|
| Production branch | `main` |
| Framework preset | `None` |
| Build command | **vacío** |
| Build output directory | `/` |
| Root directory | `/` |

No hace falta `NODE_VERSION`: no hay compilación. Cloudflare clona el
repositorio y publica la raíz.

El repositorio puede estar **en privado**: Cloudflare Pages funciona con repos
privados sin ningún problema.

### Qué se publica de más

Sin comando de build se publica la raíz entera del repositorio, así que
`tests/`, `scripts/`, `build.js` y `package.json` quedan accesibles por URL.
Era igual con GitHub Pages, así que no es un cambio — pero conviene saberlo.
Ninguno de esos archivos contiene datos de pacientes ni credenciales.

### El dominio

En el proyecto de Pages: Custom domains → `tacv.palmeiromed.com`. Cloudflare
indica el registro DNS que hay que apuntar.

---

## El orden de la migración, que importa

Dos pasos rompen el sitio si se hacen antes de tiempo:

1. **`_headers` al repositorio.** Ya está. GitHub Pages lo ignora, así que no
   rompe nada mientras siga sirviendo él.
2. **Conectar el repositorio en Cloudflare y desplegar.** Verificar en la URL
   provisional `*.pages.dev` — no solo que la portada carga.
3. **Apuntar el dominio** a Cloudflare. Hay una ventana, y conviene saberlo:
   el DNS propaga en minutos y el certificado del dominio propio tarda unos
   minutos más en emitirse. Entre las dos cosas, el sitio da
   `ERR_SSL_VERSION_OR_CIPHER_MISMATCH` — que es lo que devuelve el edge cuando
   no tiene certificado que presentar para ese nombre. En esta migración fueron
   unos cuatro minutos. A quien ya tenga el visor instalado no le afecta: el
   service worker lo sirve de su caché.
4. **Esperar a que caduque el TTL del registro ANTERIOR** antes del último
   paso. El viejo tenía TTL 14400 —cuatro horas—, así que durante ese tiempo
   todavía hay resolutores que mandan gente a GitHub Pages.
5. **Ahora sí**: borrar `CNAME` y desactivar GitHub Pages en los ajustes del
   repositorio. *Hecho el 15-11-2026, con el DNS ya resolviendo a
   `tacv.pages.dev` y el TTL viejo caducado.*

`CNAME` es exclusivo de GitHub Pages, y es lo que hace que GitHub acepte servir
este dominio. Borrarlo mientras quede algún resolutor apuntando allí deja a esa
gente sin sitio: hasta que el TTL viejo caduque, ese archivo es la red de
seguridad.

---

## Verificar

```
npm run test:sitio                              el dominio de producción
npm run test:sitio -- https://tacv.pages.dev/   una URL concreta
```

Comprueba las cabeceras de caché sobre la respuesta de verdad, que el visor
arranque, que el service worker sea el de **esta** versión —la lee de
`js/config.js`, así que también responde «¿está publicado lo que tengo
delante?»—, que la congelación del modo investigación funcione contra el worker
desplegado, y que **sin red** el visor siga abriendo.

No te fíes de que el despliegue salga verde. Los fallos de esta lista no dan
ningún error.

Lo único que no comprueba, porque hace falta un caso: abrir una carpeta DICOM y
mirar que las UH de la sonda cuadran. Eso sí hay que hacerlo a mano una vez.

### Dos cosas aprendidas desplegando esto

**Cloudflare CONCATENA las reglas de `_headers`, no se queda con la más
específica.** Una regla `/css/fonts/*` además de `/css/*` produjo una sola
cabecera con dos políticas contradictorias dentro:

```
Cache-Control: public, max-age=0, must-revalidate, public, max-age=604800
```

Como solo se permite un comodín por regla, no hay forma de decir «css menos
css/fonts». Se quitó la regla de las fuentes: el service worker las precachea,
así que la caché del borde no aportaba casi nada.

**Cloudflare Pages no emite `cf-cache-status`**, ni en `*.pages.dev` ni en el
dominio propio — está medido en los dos. Así que no hay forma de ver «esto
vino del caché del borde». Lo que sí se puede comprobar, y es lo que importa,
es el `Cache-Control` que devuelve el edge: si dice `max-age=0,
must-revalidate`, no hay caché que pueda servir una versión vieja. Eso es lo
que mira `npm run test:sitio`.

---

## Lo que no se migra

Nada. TACV no tiene GitHub Actions, ni workflows, ni nada que genere contenido:
el repositorio es la única fuente y se publica tal cual.

**No borres el repositorio** aunque todo pase a Cloudflare. Es la única copia
remota del visor, y de él salen tanto el sitio como la app de escritorio
(`TACV-Desktop` lo sincroniza con `npm run sync`).
