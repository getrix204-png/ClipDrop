// ClipDrop API · Express + yt-dlp
//
//   POST /extract { url }   → { ok, platform, contentKind, title, author, thumb, formats: [{ id, type, label, ext, size, fileUrl }] }
//   GET  /file/:id          → binario retransmitido (CORS estricto, Content-Length exacto, sin compresión)
//   GET  /health            → estado del servicio
//
// Los errores siempre son JSON { ok:false, error:<código>, message:<texto>, retryAfter? } y nunca tumban el proceso.
import express from 'express';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import { config } from './server-config.js';
import { getSpotifyTrack } from './spotify.js';
import { HttpError } from './errors.js';
import { buildItems, clip, httpsOnly, onlyWatermarked } from './formats.js';
import { cleanHeaders, request } from './net.js';
import { pinterestImage } from './pinterest.js';
import { instagramImage, xPhotos } from './social.js';
import { detectPlatform, parseTarget } from './platforms.js';
import { Store, rateLimit } from './runtime.js';
import { discard, prepare, sweepTemp, ytdlp } from './ytdlp.js';

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', config.trustProxy);

const store = new Store(config.tokenTtlMs, 5000, discard);
const extractLimit = rateLimit({ max: config.rateExtract });
const spotifyLimit = rateLimit({ max: 15 });
const fileLimit = rateLimit({ max: config.rateFile });
let streams = 0;

// ── Registro: una línea JSON por petición (nunca se guardan las URLs de los usuarios) ──
app.use((req, res, next) => {
  const t = Date.now();
  res.on('close', () => console.log(JSON.stringify({
    t: new Date().toISOString(), m: req.method, p: req.path.startsWith('/file/') ? '/file/:id' : req.path,
    s: res.statusCode, ms: Date.now() - t, done: res.writableFinished, ...res.locals.log
  })));
  next();
});

// ── CORS estricto: solo orígenes autorizados; Vary: Origin siempre (también en los errores) ──
app.use((req, res, next) => {
  const o = req.headers.origin;
  res.setHeader('Vary', 'Origin');
  if (o) {
    if (!config.origins.includes(o) && !(config.originRegex && config.originRegex.test(o))) {
      return res.status(403).json({ ok: false, error: 'origin_not_allowed', message: 'Origen no autorizado.' });
    }
    res.setHeader('Access-Control-Allow-Origin', o);
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Expose-Headers', 'Content-Length, Content-Type, Content-Disposition, Retry-After');
    res.setHeader('Access-Control-Max-Age', '86400');
  }
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});
app.use(express.json({ limit: '2kb' }));

// ── Extracción ──
// yt-dlp no sigue acortadores sin el extractor genérico (desactivado a propósito), así que se resuelven aquí.
const SHORT = /^(pin\.it|t\.co|instagr\.am)$/i;
async function resolveShort(target) {
  if (!SHORT.test(new URL(target.url).hostname)) return target;
  try {
    const res = await request(target.url, { headers: { 'User-Agent': 'ClipDropBot/1.0' }, timeoutMs: 10_000, allow: (h) => detectPlatform(h) !== null });
    res.resume();
    if (res.statusCode >= 400) throw new HttpError(404, 'not_found', 'El enlace corto no existe o caducó.');
    return parseTarget(res.finalUrl);
  } catch (e) {
    if (e instanceof HttpError && e.code === 'blocked_destination') throw new HttpError(400, 'unsupported_platform', 'El enlace corto no apunta a una plataforma compatible.');
    throw e;
  }
}

const contentKind = (items) => {
  if (items.some((i) => /^\d+-/.test(i.id))) return 'carousel';
  if (items.some((i) => i.type === 'video')) return 'video';
  return items.some((i) => i.id === 'gif') ? 'gif' : 'image';
};

async function fromYtDlp(url, platform) {
  const out = await ytdlp(['-J', '--no-playlist', '--playlist-end', '10', '--', url], config.extractTimeoutMs);
  let info;
  try { info = JSON.parse(out); } catch { throw new HttpError(502, 'extractor_failed', 'El extractor devolvió una respuesta inválida.'); }
  if (Number(info.age_limit) >= 18 || (info.entries || []).some(e => Number(e?.age_limit) >= 18)) throw new HttpError(403, 'restricted_content', 'El contenido tiene restricciones de acceso.');
  if (info.is_live || info.live_status === 'is_live') throw new HttpError(422, 'live_unsupported', 'Las transmisiones en vivo no se pueden descargar.');
  if (config.maxDurationMin && info.duration > config.maxDurationMin * 60) throw new HttpError(413, 'too_long', `El video supera la duración máxima (${config.maxDurationMin} min).`);
  const items = buildItems(platform, info, url);
  if (!items.length) {
    throw onlyWatermarked(info)
      ? new HttpError(422, 'no_clean_source', 'La plataforma solo ofrece una versión con marca de agua de este contenido.')
      : new HttpError(404, 'no_formats', 'No se encontraron formatos descargables en este enlace.');
  }
  return {
    title: clip(info.title, 140) || 'Sin título', author: clip(info.uploader || info.channel || info.uploader_id, 80),
    thumb: httpsOnly(info.thumbnail || ((info.thumbnails || []).at(-1) || {}).url), contentKind: contentKind(items), items
  };
}

// Publicaciones solo con fotos (pines de imagen/GIF, tweets e Instagram con foto): yt-dlp solo entiende videos, así que se usa otra vía.
const PHOTO_FALLBACK = { pinterest: pinterestImage, x: xPhotos, instagram: instagramImage };

// Direct sin peso conocido: se pregunta al CDN (HEAD) para mostrar el tamaño real en vez de «—»
async function fillSizes(items) {
  await Promise.allSettled(items.filter((i) => i.kind === 'direct' && !i.size && i.fmt && i.fmt.url).slice(0, 6).map(async (i) => {
    const r = await request(i.fmt.url, { method: 'HEAD', headers: cleanHeaders(i.fmt.http_headers), timeoutMs: 5000 });
    r.resume();
    const n = Number(r.headers['content-length']);
    if (r.statusCode === 200 && n > 0) i.size = n;
  }));
}

// La portada se descarga aquí (varias plataformas bloquean el enlace directo o lo hacen caducar) y viaja como data URL:
// así la galería la guarda en el dispositivo y se ve también sin conexión.
async function fetchThumb(url) {
  if (!/^https:\/\//.test(url || '')) return '';
  try {
    const res = await request(url, { headers: { 'User-Agent': config.userAgent, Accept: 'image/*' }, timeoutMs: 5000 });
    const type = String(res.headers['content-type'] || '').split(';')[0];
    if (res.statusCode !== 200 || !/^image\/(jpeg|png|webp)$/.test(type)) { res.resume(); return ''; }
    const chunks = [];
    let n = 0;
    for await (const c of res) { chunks.push(c); n += c.length; if (n > 250_000) { res.destroy(); return ''; } }
    return `data:${type};base64,${Buffer.concat(chunks).toString('base64')}`;
  } catch (e) { return ''; }
}

async function extract(url, platform) {
  let data;
  const fallback = PHOTO_FALLBACK[platform];
  if (!fallback) data = await fromYtDlp(url, platform);   // TikTok y YouTube: sin respaldo de fotos, pero también reciben tamaños y portada
  else try { data = await fromYtDlp(url, platform); }
  catch (first) {
    if (first.code !== 'extractor_failed' && first.code !== 'no_formats') throw first;
    try { data = await fallback(url); }
    catch (e) { throw e.code === 'no_media' ? first : e; }   // si tampoco hay fotos, se informa el error original
  }
  const [, thumbData] = await Promise.all([fillSizes(data.items), fetchThumb(data.thumb)]);
  data.thumbData = thumbData;
  return data;
}

// Caché de 2 min + deduplicación de peticiones simultáneas a la misma URL (menos carga sobre yt-dlp y las plataformas)
const cache = new Map(), inflight = new Map();
function extractCached(url, platform) {
  const hit = cache.get(url);
  if (hit && hit.exp > Date.now()) return Promise.resolve(hit.data);
  if (inflight.has(url)) return inflight.get(url);
  const p = extract(url, platform)
    .then((data) => { cache.set(url, { exp: Date.now() + config.cacheMs, data }); if (cache.size > 200) cache.delete(cache.keys().next().value); return data; })
    .finally(() => inflight.delete(url));
  inflight.set(url, p);
  return p;
}

app.get('/health', (req, res) => res.json({ ok: true, uptime: Math.round(process.uptime()), streams }));

app.post('/spotify/track', spotifyLimit, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({ ok: true, track: await getSpotifyTrack(req.body?.url) });
});

app.post('/extract', extractLimit, async (req, res) => {
  if (req.body?.authorized !== true) throw new HttpError(400, 'authorization_required', 'Confirma que tienes autorización para descargar este contenido.');
  const target = await resolveShort(parseTarget(req.body?.url));
  res.locals.log = { platform: target.platform };
  const data = await extractCached(target.url, target.platform);
  const base = config.publicUrl; // enlaces relativos si no hay un origen público configurado; no confiar en Host
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    ok: true, platform: target.platform, contentKind: data.contentKind, title: data.title, author: data.author, thumb: data.thumb, thumbData: data.thumbData || '',
    formats: data.items.map((item) => {
      const id = store.add({ ...item, title: data.title });
      return { id: item.id, type: item.type, label: item.label, ext: item.ext, size: item.size, fileUrl: `${base}/file/${id}` };
    })
  });
});

// ── Retransmisión del binario ──
const MIME = { mp4: 'video/mp4', webm: 'video/webm', mp3: 'audio/mpeg', m4a: 'audio/mp4', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif' };
const mime = (name) => MIME[String(name).split('.').pop().toLowerCase()] || 'application/octet-stream';
const fileName = (e) => `${clip(e.title, 80).replace(/[^\p{L}\p{N} _.-]+/gu, '').trim() || 'clipdrop'}-${String(e.label).replace(/[^\w.-]+/g, '')}.${String(e.ext).toLowerCase()}`;
const upstreamError = (s) => (s === 404 || s === 410
  ? new HttpError(410, 'gone', 'El archivo ya no está disponible en el origen.')
  : (s === 429 || s === 403 || s === 401)
    ? new HttpError(429, 'platform_blocked', 'La plataforma bloqueó temporalmente la descarga. Inténtalo en unos minutos.')
    : new HttpError(502, 'upstream_blocked', `El origen rechazó la descarga (${s}).`));

app.get('/file/:id', fileLimit, async (req, res) => {
  const e = store.get(req.params.id);
  if (!e) throw new HttpError(404, 'link_expired', 'El enlace de descarga caducó. Vuelve a analizar el enlace.');
  if (streams >= config.maxStreams) throw new HttpError(503, 'busy', 'Hay demasiadas descargas en curso. Inténtalo de nuevo en unos segundos.', 10);
  streams++;
  const ac = new AbortController();
  res.on('close', () => { streams--; ac.abort(); });   // si el cliente cancela, también se corta la conexión con el origen
  res.locals.log = { kind: e.kind, type: e.type };

  res.setHeader('Cache-Control', 'no-store, no-transform');   // no-transform: ningún proxy puede recomprimir ni alterar el binario
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Accept-Ranges', 'none');
  res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(fileName(e))}`);

  let failure;
  if (e.kind === 'direct') {   // progresivo (MP4, imágenes, GIF): se retransmite desde el CDN sin tocar el disco
    try {
      const up = await request(e.fmt.url, { headers: cleanHeaders(e.fmt.http_headers), signal: ac.signal });
      if (up.statusCode === 200) {
        const len = up.headers['content-length'], enc = up.headers['content-encoding'];
        const max = config.maxFileMb * 1024 * 1024;
        if (Number(len) > max) { up.destroy(); throw new HttpError(413, 'too_large', 'El archivo supera el tamaño máximo permitido.'); }
        const upstreamType = String(up.headers['content-type'] || '').split(';')[0];
        if (upstreamType && !/^(video|audio)\/|^image\/(jpeg|png|webp|gif)$|^application\/octet-stream$/.test(upstreamType)) { up.destroy(); throw new HttpError(415, 'invalid_media', 'El origen no devolvió un archivo multimedia compatible.'); }
        let bytes = 0;
        const guard = new Transform({ transform(chunk, encoding, callback) {
          bytes += chunk.length;
          callback(bytes > max ? new HttpError(413, 'too_large', 'Archivo demasiado grande.') : null, chunk);
        } });
        res.setHeader('Content-Type', mime(e.ext));
        if (len && (!enc || enc === 'identity')) res.setHeader('Content-Length', len);   // sin Content-Length el progreso del cliente queda indeterminado
        return await pipeline(up, guard, res);
      }
      up.resume();
      failure = upstreamError(up.statusCode);
    } catch (err) {
      if (ac.signal.aborted || res.headersSent) throw err;   // el cliente canceló, o el corte ocurrió a mitad del binario
      failure = err instanceof HttpError ? err : new HttpError(502, 'upstream_error', 'No se pudo conectar con el origen.');
    }
    if (!e.args || [401, 403, 413, 415, 429, 410].includes(failure.status) || ['platform_blocked','blocked_destination','upstream_blocked'].includes(failure.code)) throw failure;   // sin respaldo posible (p. ej. imágenes de Pinterest)
    res.removeHeader('Content-Length');
  }

  // Fusión audio+video, conversión a MP3 o respaldo con yt-dlp (maneja las cookies y cabeceras del CDN)
  const file = await prepare(e);
  e.exp = Date.now() + config.tokenTtlMs;
  const { size } = await stat(file);
  if (size > config.maxFileMb * 1024 * 1024) { discard(e); throw new HttpError(413, 'too_large', 'El archivo supera el tamaño máximo permitido.'); }
  res.setHeader('Content-Type', mime(file));
  res.setHeader('Content-Length', size);   // tamaño exacto del archivo ya preparado
  await pipeline(createReadStream(file), res);
  discard(e);   // entrega completa: se libera el disco
});

// ── Errores: siempre JSON ──
app.use(() => { throw new HttpError(404, 'not_found', 'Ruta no encontrada.'); });

app.use((err, req, res, next) => {
  if (res.headersSent) return res.destroy();   // fallo a mitad de un binario: se corta la conexión para que el cliente detecte el truncado
  const e = err instanceof HttpError ? err
    : err.status >= 400 && err.status < 500 ? new HttpError(err.status, 'bad_request', err.type === 'entity.too.large' ? 'Solicitud demasiado grande.' : 'Solicitud inválida.')
      : new HttpError(500, 'internal', 'Error interno del servidor.');
  if (e.code === 'internal') console.error('Error interno:', err?.name || 'Error');
  res.locals.log = { ...res.locals.log, error: e.code };
  if (e.retryAfter) res.setHeader('Retry-After', e.retryAfter);
  res.removeHeader('Content-Disposition');
  res.removeHeader('Content-Length');
  res.removeHeader('Content-Type');
  res.status(e.status).json({ ok: false, error: e.code, message: e.message, ...(e.retryAfter && { retryAfter: e.retryAfter }) });
});

// ── Ciclo de vida ──
await sweepTemp();   // temporales de ejecuciones anteriores
const server = app.listen(config.port, () => console.log(`ClipDrop API escuchando en :${config.port} · orígenes: ${config.origins.join(', ') || '(ninguno)'}`));
server.keepAliveTimeout = 65_000;   // mayor que el de los balanceadores habituales (60 s)
server.headersTimeout = 66_000;
ytdlp(['--version'], 10_000).then((v) => console.log('yt-dlp', v.trim())).catch((e) => console.warn('⚠ yt-dlp no responde:', e.message));

const stop = () => { store.clear(); server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 10_000).unref(); };
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
process.on('unhandledRejection', (r) => console.error('unhandledRejection:', r));
process.on('uncaughtException', (e) => { console.error('uncaughtException:', e); process.exit(1); });
