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
3. **Apuntar el dominio** a Cloudflare.
4. **Ahora sí**: borrar `CNAME` y desactivar GitHub Pages en los ajustes del
   repositorio.

`CNAME` es exclusivo de GitHub Pages. Mientras GitHub Pages siga sirviendo, ese
archivo es lo que mantiene el dominio: borrarlo antes de tiempo tira el sitio.

---

## Verificación, en el `*.pages.dev` antes de tocar el dominio

No te fíes de que el despliegue salga verde. Esto es un instrumento de
medición, y los fallos de esta lista **no dan ningún error**:

- [ ] La portada carga y la consola del navegador no tiene errores.
- [ ] Se abre una carpeta de caso y la imagen aparece, con las UH correctas en
      la sonda.
- [ ] **`curl -I https://<proyecto>.pages.dev/sw.js`** devuelve
      `cache-control: public, max-age=0, must-revalidate`. Si no, las
      actualizaciones dejarán de llegar y no habrá forma de saberlo.
- [ ] Lo mismo para `/js/app.js`: sin hash en el nombre, una versión nueva
      reutiliza la misma URL.
- [ ] El service worker se registra (DevTools → Application → Service Workers).
- [ ] Se publica una versión de prueba y al recargar **sale el aviso de versión
      nueva**. Es la prueba de que el borde no está sirviendo un `sw.js` viejo.
- [ ] Con el modo investigación activo, ese aviso aparece pero la actualización
      **no se aplica** — la congelación es deliberada, y es lo que garantiza que
      la versión sellada en una medición sea la que la produjo.
- [ ] Sin red (DevTools → Network → Offline), el visor sigue abriendo.

---

## Lo que no se migra

Nada. TACV no tiene GitHub Actions, ni workflows, ni nada que genere contenido:
el repositorio es la única fuente y se publica tal cual.

**No borres el repositorio** aunque todo pase a Cloudflare. Es la única copia
remota del visor, y de él salen tanto el sitio como la app de escritorio
(`TACV-Desktop` lo sincroniza con `npm run sync`).
