import { HttpError } from './errors.js';
import { config } from './server-config.js';

export function spotifyTrackId(raw) {
  let u;
  try { u = new URL(typeof raw === 'string' && raw.length <= 2048 ? raw.trim() : ''); } catch { /* invalid */ }
  const id = u && /^\/(?:intl-[a-z]{2}\/)?track\/([A-Za-z0-9]{22})\/?$/.exec(u.pathname)?.[1];
  if (!id || u.protocol !== 'https:' || u.hostname !== 'open.spotify.com' || u.port || u.username || u.password) {
    throw new HttpError(400, 'spotify_invalid_link', 'Pega el enlace HTTPS de una canción de Spotify, no un álbum o playlist.');
  }
  return id;
}

function artwork(images) {
  if (!Array.isArray(images)) return '';
  const valid = images.filter(i => {
    try { const u = new URL(i.url); return u.protocol === 'https:' && u.hostname === 'i.scdn.co' && !u.username && !u.password && !u.port; } catch { return false; }
  });
  return valid.sort((a,b) => (b.width || 0) - (a.width || 0))[0]?.url || '';
}

// Solo dos destinos fijos oficiales. Se conserva el token de aplicación, no las canciones.
export function createSpotifyService({ clientId, clientSecret, market = 'UY', fetcher = fetch, now = Date.now } = {}) {
  let token = null, expiresAt = 0, pending;
  const call = async (url, options) => {
    let res;
    try { res = await fetcher(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(10000) }); }
    catch { throw new HttpError(503, 'spotify_unavailable', 'Spotify no está disponible en este momento.'); }
    if (res.status === 429) {
      const wait = Math.min(3600, Math.max(1, Number(res.headers.get('retry-after')) || 30));
      throw new HttpError(429, 'spotify_rate_limited', 'Spotify limitó las consultas temporalmente.', wait);
    }
    return res;
  };
  async function getToken() {
    if (token && now() < expiresAt) return token;
    if (!clientId || !clientSecret) throw new HttpError(503, 'spotify_not_configured', 'El servicio de metadatos de Spotify aún no está configurado.');
    if (!pending) pending = (async () => {
      const res = await call('https://accounts.spotify.com/api/token', {
        method: 'POST', headers: { Authorization: 'Basic ' + Buffer.from(clientId + ':' + clientSecret).toString('base64'), 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'grant_type=client_credentials'
      });
      if (!res.ok) throw new HttpError(503, 'spotify_auth', 'No se pudo autorizar la aplicación de Spotify.');
      const data = await res.json().catch(() => ({}));
      if (typeof data.access_token !== 'string' || !data.access_token) throw new HttpError(502, 'spotify_invalid_response', 'Spotify devolvió una respuesta inválida.');
      token = data.access_token;
      expiresAt = now() + Math.max(0, (Number(data.expires_in) || 0) - 30) * 1000;
      return token;
    })().finally(() => { pending = null; });
    return pending;
  }
  return async raw => {
    const id = spotifyTrackId(raw);
    const url = 'https://api.spotify.com/v1/tracks/' + id + '?market=' + encodeURIComponent(market);
    const perform = async () => call(url, { headers: { Authorization: 'Bearer ' + await getToken() } });
    let res = await perform();
    if (res.status === 401) { token = null; res = await perform(); }
    if (res.status === 404) throw new HttpError(404, 'spotify_not_found', 'No se encontró la canción.');
    if (res.status === 401 || res.status === 403) throw new HttpError(503, 'spotify_auth', 'Spotify no autorizó el acceso a los metadatos de esta aplicación.');
    if (!res.ok) throw new HttpError(502, 'spotify_unavailable', 'Spotify no pudo responder a esta consulta.');
    const track = await res.json().catch(() => ({}));
    if (typeof track.name !== 'string') throw new HttpError(502, 'spotify_invalid_response', 'Spotify devolvió una respuesta inválida.');
    const trackId = /^[A-Za-z0-9]{22}$/.test(track.id || '') ? track.id : id;
    return {
      id: trackId, title: track.name,
      artists: Array.isArray(track.artists) ? track.artists.map(a => a.name).filter(a => typeof a === 'string') : [],
      album: typeof track.album?.name === 'string' ? track.album.name : '',
      durationMs: Number.isFinite(track.duration_ms) ? track.duration_ms : null,
      releaseDate: typeof track.album?.release_date === 'string' ? track.album.release_date : '',
      artwork: artwork(track.album?.images),
      url: 'https://open.spotify.com/track/' + trackId,
      embedUrl: 'https://open.spotify.com/embed/track/' + trackId,
      playable: track.is_playable !== false
    };
  };
}

export const getSpotifyTrack = createSpotifyService({
  clientId: config.spotifyId, clientSecret: config.spotifySecret, market: config.spotifyMarket
});
