# ClipDrop PWA · v0.3

Gestión de videos, audios e imágenes, análisis de enlaces autorizados y consulta musical con Spotify. Mantiene la identidad Clean Dark y los recursos originales de ClipDrop.

## Desarrollo local

Requiere Node.js 22+ y npm. El backend de análisis utiliza yt-dlp y FFmpeg en el entorno de servidor; el modo de importación local y Spotify no dependen de ellos.

```sh
npm ci --ignore-scripts
npm test
# Terminal 1 (API; Spotify responde con un estado claro si no hay credenciales)
npm start
# Terminal 2 (build con API local)
CLIPDROP_API=http://localhost:8787 npm run build:prod
npm run preview
```

La API de pruebas original sigue disponible con `npm run mock` en lugar del servidor real; no usarla en producción. Sirve archivos sintéticos y no verifica servicios externos. La UI distingue los errores de configuración y no simula resultados si falla la API.

## Deploy: dos servicios

### Render (backend Docker)
- Rama: probar primero la rama de revisión en un entorno de prueba, no cambiar la rama de producción hasta aprobar el PR.
- Dockerfile de la raíz; `npm ci --omit=dev --ignore-scripts` instala las dependencias fijadas.
- Health check: `/health`.
- `ALLOWED_ORIGINS`: orígenes exactos de Vercel autorizados, incluidos los previews concretos que quieras probar.
- `PUBLIC_URL`: origen HTTPS del backend (opcional; si se omite devuelve rutas de archivo relativas). Usa el origen público real de Render.
- `TRUST_PROXY`: ajustar al número de proxies del despliegue (en el ejemplo de Render se usa 1). Revisa también los límites de almacenamiento y memoria de tu servicio.
- Spotify: `SPOTIFY_CLIENT_ID`, `SPOTIFY_CLIENT_SECRET` (solo en Render), `SPOTIFY_MARKET` (por defecto UY). Consulta las condiciones de acceso actuales del panel de desarrolladores de Spotify. No pegues claves en GitHub ni en el navegador.
- No se utiliza una cuenta personal ni cookies para acceder a contenido restringido. Si la plataforma bloquea el servidor, se informa el error; no se intenta eludir sus restricciones.

### Vercel (frontend)
- Framework: Other; directorio raíz del repo. `vercel.json` configura instalación, build y salida `dist`.
- `CLIPDROP_API`: origen HTTPS de Render, sin ruta. El valor por defecto es el origen público ya usado por ClipDrop; deja la variable explícita para cada entorno.
- Asegúrate de que Vercel no tenga overrides incompatibles con `vercel.json`. En previews usa el backend de prueba cuando sea posible.
- No se publican archivos de configuración privados, tests ni código Node en `dist`. Se generan CSS, iconos locales, manifest, CSP y un service worker versionado por contenido.

La actualización de frontend y backend debe coordinarse. El nuevo backend requiere la confirmación de autorización en el contrato `POST /extract`. No reemplaces el backend de producción antes de validar ambos lados en una preview.

## Música
Enlaces HTTPS de pistas de Spotify (`open.spotify.com/track/…`). Metadatos con Client Credentials, sin tokens ni identificadores secretos en el navegador; no descarga MP3 ni almacena audio/portadas del catálogo. La atribución y el enlace original se conservan, y el reproductor oficial se carga a pedido. Si faltan credenciales, el enlace y el reproductor siguen disponibles, pero no se inventan los datos. El acceso a la reproducción y a los metadatos está sujeto a Spotify, la región y los permisos de la aplicación. Antes de publicar o monetizar esta integración, verificar los términos de desarrollador y la aprobación aplicable.

Documentación: [Client Credentials](https://developer.spotify.com/documentation/web-api/tutorials/client-credentials-flow), [Track](https://developer.spotify.com/documentation/web-api/reference/get-track), [Embeds](https://developer.spotify.com/documentation/embeds), [Política](https://developer.spotify.com/policy).

## Datos locales
Los archivos se guardan en IndexedDB; no se sincronizan entre dispositivos. El navegador puede borrar almacenamiento si el usuario elimina los datos del sitio. El historial muestra archivos disponibles, no registros inventados. La eliminación individual, por categoría o selección afecta solo a ClipDrop, no a copias exportadas. Las valoraciones y comentarios se guardan localmente hasta conectar un servicio de recepción. ULTRA muestra precios previstos, sin cobros ni prueba real.

## Pruebas
```sh
npm test
npm audit --omit=dev
npm run build:prod
```
Prueba adicional de navegador: con la API y la web de prueba arriba, instalar Playwright para Python y Chromium (en un entorno local de desarrollo) y ejecutar `python tests/browser-smoke.py`. Opcionalmente indicar `CHROMIUM_EXECUTABLE`. No utiliza credenciales reales de Spotify.

Consulta [AUDITORIA.md](AUDITORIA.md) antes de incorporar el PR.
