import test from 'node:test';
import assert from 'node:assert/strict';
import { createSpotifyService, spotifyTrackId } from './spotify.js';

const id = '0123456789abcdefghijAB';
const link = 'https://open.spotify.com/track/' + id;
const json = (body, status = 200, headers = {}) => Response.json(body, { status, headers });
test('Spotify: solo enlaces a pistas oficiales, incluidos enlaces localizados', () => {
  assert.equal(spotifyTrackId(link + '?si=abc'), id);
  assert.equal(spotifyTrackId(link.replace('/track/', '/intl-es/track/')), id);
  for (const url of [link.replace('https:', 'http:'), link.replace('open.spotify.com', 'open.spotify.com.evil.test'), link.replace('/track/', '/album/'), link.replace('open.spotify.com', 'u:p@open.spotify.com'), 'https://open.spotify.com:8443/track/' + id, 'https://spotify.link/x'])
    assert.throws(() => spotifyTrackId(url), { code: 'spotify_invalid_link' });
});
test('Spotify: datos reales del contrato, portada sin modificar, token reutilizado', async () => {
  let n = 0;
  const fetcher = async (url, options) => {
    if (url.includes('accounts.spotify.com')) { n++; assert.match(options.headers.Authorization, /^Basic /); return json({ access_token: 'test-token', expires_in: 3600 }); }
    assert.equal(url, 'https://api.spotify.com/v1/tracks/' + id + '?market=UY');
    assert.equal(options.headers.Authorization, 'Bearer test-token');
    assert.equal(options.redirect, 'error');
    return json({ id, name: 'Prueba', artists: [{ name: 'Artista' }], album: { name: 'Álbum', release_date: '2024', images: [{ width: 64, url: 'https://i.scdn.co/image/small' }, { width: 640, url: 'https://i.scdn.co/image/large' }] }, duration_ms: 120000 });
  };
  const service = createSpotifyService({ clientId: 'test', clientSecret: 'secret', fetcher });
  const track = await service(link);
  assert.equal(track.title, 'Prueba'); assert.equal(track.artwork, 'https://i.scdn.co/image/large');
  assert.equal(track.embedUrl, 'https://open.spotify.com/embed/track/' + id);
  assert.equal(track.durationMs, 120000); assert.ok(!('access_token' in track));
  await service(link); assert.equal(n, 1);
});
test('Spotify: errores sin credenciales, límite y autorización', async () => {
  await assert.rejects(createSpotifyService({})(link), { code: 'spotify_not_configured' });
  const options = { clientId: 'x', clientSecret: 'y' };
  await assert.rejects(createSpotifyService({ ...options, fetcher: async () => json({}, 429, { 'retry-after': '60' }) })(link), { code: 'spotify_rate_limited', retryAfter: 60 });
  await assert.rejects(createSpotifyService({ ...options, fetcher: async () => json({}, 401) })(link), { code: 'spotify_auth' });
});
