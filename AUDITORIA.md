# ClipDrop 0.3 — informe de revisión

## Hallazgos y correcciones
| Hallazgo reproducido o inspeccionado | Modificación |
|---|---|
| config.js era un script de navegador, pero server.js/ytdlp.js y proveedores lo importaban como módulo Node. Ambas suites fallaban al importar. | server-config.js independiente, validación de variables y configuración pública solo en el frontend. |
| Express no estaba listado en package.json; Docker instalaba exclusivamente dependencias de producción. | Express 5, lockfile, Node ESM explícito y npm ci reproducible. |
| El build omitía logos y favicon y no permitía iframes de Spotify. La app dependía del CDN de Tailwind. | Build dist con estilos compilados, iconos de Font Awesome y logos locales; CSP con origen exacto del backend y frame-src de Spotify. |
| Historial fijo y archivos de demostración aparecían incluso sin una operación real. ULTRA fingía iniciar la suscripción. | Historial desde archivos guardados; galería nueva vacía; importación; planes marcados como no disponibles. Mocks solo para desarrollo. |
| Resultados concurrentes podían sobrescribirse, entrada vieja conservaba formatos y IDs podían colisionar. | Estado ocupado, invalidación de resultados, validación de archivo incompleto e ID monotónico. |
| La galería permitía borrar por pestaña pero no varios archivos elegidos individualmente; la actualización tardía de metadatos podría restaurar un elemento eliminado. | Selección múltiple, borrado en IndexedDB y comprobación de existencia dentro de la transacción. |
| Pegar podía apropiarse de Ctrl+V en otros campos y compartir/feedback informaban resultados no comprobados. | Pegado explícito con autolimpieza opcional, compartir real donde está soportado; feedback y valoración locales. |
| El service worker mantenía claves fijas y borraba todos los cachés del origen; faltaban recursos de marca. | Versiones derivadas del build, precaché de shell y limpieza exclusiva de cachés ClipDrop; nunca cachea API, Spotify ni archivos del backend. |
| Validación IP incompleta, cabeceras sensibles podían seguir redirecciones, no se aplicaba límite de tamaño a todas las respuestas directas. | Bloqueo de rangos no públicos, rechazos de credenciales/puertos, retirada de cookies y cabeceras en cambios de origen, límite de bytes, tipos de medio y errores sin detalles sensibles. |
| Error de YouTube y disponibilidad externa sin diagnóstico confirmado. | Bloqueo y restricción se notifican de forma clara, sin reintentar por otra vía cuando se rechaza el acceso. Se requiere autorización de descarga; no se comparten cookies ni se eluden restricciones. |

## Nueva sección Música
Módulos spotify.js y music-ui.js integrados en menú principal/lateral. Enlace, metadatos oficiales, portada original, fecha, artista, duración, enlace atribuido y reproductor oficial opt-in. Token de aplicación se reutiliza hasta expirar, sin guardar canciones. Los límites de la API son gestionados y la integración no ofrece descargas de Spotify ni letras sin licencia.

## Comprobaciones ejecutadas
- Antes: 2 suites abortadas por error de configuración.
- Después: 25 pruebas Node correctas (formatos, validación, red, procesos con extractor sintético, limpieza, CORS, autorización y Spotify con HTTP simulado).
- Build de producción: compilación Tailwind y archivos/caché generados correctamente con Node 24 (proyecto Node 22+).
- npm audit --omit=dev: 0 vulnerabilidades reportadas en la ejecución local. No constituye una auditoría de seguridad exhaustiva.
- API Express real local: /health 200; Spotify sin credenciales 503 controlado; origen no permitido 403; extracción sin confirmación 400.
- Chromium móvil 390×844: navegación, autorización visible, Spotify inválido y sin configuración, metadatos con fixture, iframe con URL oficial interceptado, importación de PNG, persistencia tras recarga, búsqueda, vista lista, historial, menú, ULTRA desactivado, vaciado y eliminación por selección. Sin errores JavaScript de página.
- Chromium escritorio 1280×800: pantalla de Música y shell offline mediante service worker; sin desbordamiento horizontal ni errores JS registrados.
- FFmpeg 7.1.6 disponible localmente; yt-dlp real no instalado en el entorno de pruebas. Los tests de proceso usan un binario sintético y no prueban extracción de plataformas.
- El entorno no tiene credenciales Spotify ni acceso al panel/registro de Render o Vercel; las consultas externas reales y ejecución Docker no se verificaron.

## Pendientes antes de merge
1. Configurar un backend de preview, credenciales Spotify autorizadas y origen CORS explícito. No activar cobros ni conectar pagos.
2. Probar el frontend de preview con ese backend y verificar los estados de los proveedores usando únicamente contenido cuya descarga esté autorizada. El bloqueo de YouTube puede seguir ocurriendo; no está resuelto externamente.
3. Probar iOS/Safari, Android en dispositivo real y Windows/macOS con sus navegadores; Chromium emulado solo valida el diseño y flujos verificables.
4. Revisar código y políticas de cada proveedor antes del lanzamiento público, protección de tráfico de varias instancias, cuotas y dependencias del extractor. No se afirma que toda descarga ni todo contenido sea permitido.
5. ULTRA, publicidad real, envío remoto de feedback, cuentas, sincronización, letras, redes oficiales y Discord requieren configuración o servicios futuros; no presentan éxito simulado. Cualquier monetización debe revisarse contra las condiciones de Spotify.
6. La confirmación de autorización informa y exige una declaración del usuario, no verifica derechos automáticamente. Las defensas de red no reemplazan restricciones de salida a nivel de infraestructura para procesos externos.

Se conservó el diseño, los archivos reales de galería y los precios 0.99 / 2.99 / 23.99 USD; el equivalente anual se redondea correctamente a USD 2.00/mes. La rama de revisión no debe fusionarse hasta probar los dos servicios juntos.
