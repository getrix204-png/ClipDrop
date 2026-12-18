// Configuración privada del proceso Node. Nunca se publica en dist ni se importa desde el navegador.
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const env = process.env;
const integer = (key, fallback, min, max) => {
  const value = env[key] === undefined ? fallback : Number(env[key]);
  if (!Number.isSafeInteger(value) || value < min || value > max) throw new Error('Configuración inválida: ' + key);
  return value;
};
const origin = (raw, key) => {
  const u = new URL(raw);
  if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password || u.pathname !== '/' || u.search || u.hash) throw new Error('Origen inválido: ' + key);
  if (u.protocol === 'http:' && !['localhost', '127.0.0.1'].includes(u.hostname)) throw new Error('Se requiere HTTPS: ' + key);
  return u.origin;
};
export const config = Object.freeze({
  port: integer('PORT', 8787, 1, 65535),
  origins: (env.ALLOWED_ORIGINS || 'https://clipdrop-test.vercel.app,http://localhost:3000,http://127.0.0.1:3000').split(',').map(x => origin(x.trim(), 'ALLOWED_ORIGINS')),
  originRegex: env.ALLOWED_ORIGIN_REGEX ? new RegExp(env.ALLOWED_ORIGIN_REGEX) : null,
  publicUrl: env.PUBLIC_URL ? origin(env.PUBLIC_URL, 'PUBLIC_URL') : '',
  trustProxy: integer('TRUST_PROXY', 0, 0, 5),
  maxFileMb: integer('MAX_FILE_MB', 1024, 1, 2048),
  maxDurationMin: integer('MAX_DURATION_MIN', 180, 0, 360),
  maxParallel: integer('MAX_PARALLEL', 3, 1, 10),
  maxPrepare: integer('MAX_PREPARE', 2, 1, 6),
  maxQueue: integer('MAX_QUEUE', 8, 0, 50),
  maxStreams: integer('MAX_STREAMS', 20, 1, 80),
  rateExtract: integer('RATE_EXTRACT_PER_MIN', 15, 1, 120),
  rateFile: integer('RATE_FILE_PER_MIN', 60, 1, 300),
  extractTimeoutMs: 45_000,
  prepareTimeoutMs: 180_000,
  tokenTtlMs: 10 * 60_000,
  cacheMs: 120_000,
  ytdlp: env.YTDLP_PATH || 'yt-dlp',
  tmpDir: env.TMP_DIR || join(tmpdir(), 'clipdrop'),
  userAgent: 'ClipDropBot/1.0',
  fxApi: env.FX_API ? origin(env.FX_API, 'FX_API') : '',
  spotifyId: env.SPOTIFY_CLIENT_ID || '',
  spotifySecret: env.SPOTIFY_CLIENT_SECRET || '',
  spotifyMarket: /^[A-Z]{2}$/.test(env.SPOTIFY_MARKET || '') ? env.SPOTIFY_MARKET : 'UY',
});
