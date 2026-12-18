// Salida de red segura hacia las plataformas y sus CDN: solo HTTPS, sin IPs privadas (SSRF) y con redirecciones controladas.
import https from 'node:https';
import { lookup } from 'node:dns';
import { isIP, BlockList } from 'node:net';
import { HttpError } from './errors.js';

const reserved = new BlockList();
for (const [ip, bits] of [['0.0.0.0',8],['10.0.0.0',8],['100.64.0.0',10],['127.0.0.0',8],['169.254.0.0',16],['172.16.0.0',12],['192.0.0.0',24],['192.0.2.0',24],['192.168.0.0',16],['198.18.0.0',15],['198.51.100.0',24],['203.0.113.0',24],['224.0.0.0',4],['240.0.0.0',4]]) reserved.addSubnet(ip,bits,'ipv4');
reserved.addSubnet('2001:db8::',32,'ipv6');
reserved.addSubnet('2001::',32,'ipv6');
const global6 = new BlockList();
global6.addSubnet('2000::',3,'ipv6');
export const isPrivateIp = raw => {
  const ip = String(raw).split('%')[0];
  const family = isIP(ip);
  if (family === 4) return reserved.check(ip,'ipv4');
  if (family === 6) return !global6.check(ip,'ipv6') || reserved.check(ip,'ipv6');
  return true;
};

// Se valida la IP real a la que resuelve el nombre (también frente a DNS rebinding).
function safeLookup(host, opts, cb) {
  lookup(host, opts, (err, address, family) => {
    if (err) return cb(err);
    const found = Array.isArray(address) ? address : [{ address, family }];
    if (found.some((a) => isPrivateIp(a.address))) return cb(new HttpError(502, 'blocked_destination', 'Destino no permitido.'));
    cb(null, address, family);
  });
}

// Solo se reenvían al origen las cabeceras que yt-dlp considera necesarias para ese CDN.
const FORWARD = ['user-agent', 'referer', 'accept', 'accept-language', 'origin'];
export const cleanHeaders = (h = {}) =>
  Object.fromEntries(Object.entries(h).filter(([k, v]) => FORWARD.includes(k.toLowerCase()) && typeof v === 'string'));

// GET/HEAD con hasta 3 redirecciones. Pide siempre Accept-Encoding: identity (el Content-Length del origen es el real).
// Resuelve con la respuesta (IncomingMessage) sin consumirla; res.finalUrl es la URL final tras las redirecciones.
export function request(url, { method = 'GET', headers = {}, signal, timeoutMs = 30_000, hops = 3, allow = () => true } = {}) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(url); } catch { return reject(new HttpError(502, 'upstream_error', 'URL de origen inválida.')); }
    const bare = u.hostname.replace(/^\[|\]$/g, '');
    if (u.protocol !== 'https:' || u.username || u.password || u.port || !allow(u.hostname) || (isIP(bare) && isPrivateIp(bare))) {
      return reject(new HttpError(502, 'blocked_destination', 'Destino no permitido.'));
    }
    const req = https.request(u, { method, lookup: safeLookup, signal, timeout: timeoutMs, headers: { ...headers, 'Accept-Encoding': 'identity' } }, (res) => {
      const loc = res.headers.location;
      if (res.statusCode >= 300 && res.statusCode < 400 && loc) {
        res.resume();
        if (hops <= 0) return reject(new HttpError(502, 'upstream_error', 'Demasiadas redirecciones.'));
        let next;
        try { next = new URL(loc, u).href; } catch { return reject(new HttpError(502, 'upstream_error', 'Redirección inválida.')); }
        const redirectedHeaders = new URL(next).origin === u.origin ? headers : Object.fromEntries(Object.entries(headers).filter(([key]) => ['accept','accept-language','user-agent'].includes(key.toLowerCase())));
        return resolve(request(next, { method, headers: redirectedHeaders, signal, timeoutMs, hops: hops - 1, allow }));
      }
      res.finalUrl = u.href;
      resolve(res);
    });
    req.on('timeout', () => req.destroy(new HttpError(504, 'timeout', 'El origen tardó demasiado en responder.')));
    req.on('error', reject);
    req.end();
  });
}

// Lee el cuerpo como texto con un tope de bytes (evita agotar memoria con páginas enormes).
export async function readText(res, max) {
  const chunks = [];
  let n = 0;
  for await (const c of res) {
    chunks.push(c);
    n += c.length;
    if (n > max) { res.destroy(); break; }
  }
  return Buffer.concat(chunks).toString('utf8');
}
