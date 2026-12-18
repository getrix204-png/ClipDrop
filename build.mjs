// Build de producción: compila y minifica Tailwind, inyecta la URL del backend y genera dist/ con CSP estricta.
// Uso:  CLIPDROP_API=https://api.tudominio.com npm run build:prod     (sin variable = Render actual; variable vacía = sin API)
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import { createHash } from 'node:crypto';

const API = (process.env.CLIPDROP_API ?? 'https://clipdrop-api-4pem.onrender.com').replace(/\/+$/, '');
if (API) {
  const u = new URL(API);
  if ((u.protocol !== 'https:' && !(u.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname))) || u.username || u.password || u.pathname !== '/' || u.search || u.hash) throw new Error('CLIPDROP_API debe ser un origen HTTPS (o localhost para pruebas).');
}
fs.rmSync('dist', { recursive: true, force: true });
fs.mkdirSync('dist/css', { recursive: true });
execSync('npx tailwindcss -c tailwind.config.js -i input.css -o dist/css/tailwind.css --minify', { stdio: 'inherit' });

// app.js: inyecta la URL del backend
let js = fs.readFileSync('app.js', 'utf8');
if (!js.includes("const API_BASE = '';")) throw new Error('No se encontró API_BASE en app.js');
js = js.replace("const API_BASE = '';", `const API_BASE = ${JSON.stringify(API)};`);
fs.writeFileSync('dist/app.js', js);

// index.html: el bloque TW-CDN (script CDN + config inline) se sustituye por el CSS compilado
let html = fs.readFileSync('index.html', 'utf8')
  .replace(/<!-- TW-CDN:START[\s\S]*?<!-- TW-CDN:END -->/, '<link rel="stylesheet" href="css/tailwind.css">')
  .replace(/https:\/\/cdnjs\.cloudflare\.com\/ajax\/libs\/font-awesome\/6\.5\.1\/css\/all\.min\.css/, 'css/fontawesome.css')
  .replace(/<link href="https:\/\/fonts\.googleapis\.com[^"]+" rel="stylesheet">/, '');

// Guardas: la CSP estricta no admite scripts ni manejadores en línea
if (/<script(?![^>]*\bsrc=)[^>]*>/i.test(html)) throw new Error('index.html tiene un <script> en línea');
const inlineHandler = /\son(click|error|input|change|load|submit|focus|blur|key\w+|mouse\w+|touch\w+|pointer\w+)=["']/i;
if (inlineHandler.test(html) || inlineHandler.test(js)) throw new Error('Quedan manejadores on* en línea: usa data-action');

const csp = [
  "default-src 'self'",
  "script-src 'self'",          // sin 'unsafe-inline'
  "script-src-attr 'none'",     // prohíbe cualquier on* en el HTML
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self'",
  "img-src 'self' data: blob: https:",
  "media-src 'self' blob:",
  `connect-src 'self' ${API}`,
  "frame-src https://open.spotify.com", "worker-src 'self'", "manifest-src 'self'", "object-src 'none'", "base-uri 'self'", "form-action 'self'"
].join('; ');
html = html.replace('<head>', `<head>\n    <meta http-equiv="Content-Security-Policy" content="${csp}">`);   // respaldo para hosts sin _headers
fs.writeFileSync('dist/index.html', html);

// _headers (Netlify / Cloudflare Pages): cabeceras reales; permiten frame-ancestors, que no funciona en <meta>
fs.writeFileSync('dist/_headers', [
  '/*',
  `  Content-Security-Policy: ${csp}; frame-ancestors 'none'`,
  '  X-Content-Type-Options: nosniff',
  '  Referrer-Policy: strict-origin-when-cross-origin',
  '  Permissions-Policy: camera=(), microphone=(), geolocation=()',
  '/index.html', '  Cache-Control: no-cache',
  '/app.js', '  Cache-Control: no-cache',
  '/sw.js', '  Cache-Control: no-cache',
].join('\n') + '\n');

// sw.js: precachea también el CSS compilado
const sw = fs.readFileSync('sw.js', 'utf8').replace("'./manifest.webmanifest',", "'./manifest.webmanifest', './css/tailwind.css',");
const files = ['index.html','app.js','music-ui.js','config.js','manifest.webmanifest','css/tailwind.css','css/fontawesome.css','icon-192.png','icon-512.png','maskable-512.png','apple-touch-icon.png','logo-mark.png','logo-wordmark.png','logo-wordmark-glow.png','favicon-32.png','webfonts/fa-solid-900.woff2','webfonts/fa-regular-400.woff2','webfonts/fa-brands-400.woff2'];
for (const f of ['music-ui.js','manifest.webmanifest','icon-192.png','icon-512.png','maskable-512.png','apple-touch-icon.png','logo-mark.png','logo-wordmark.png','logo-wordmark-glow.png','favicon-32.png']) fs.copyFileSync(f, 'dist/' + f);
fs.writeFileSync('dist/config.js', 'window.CLIPDROP_API = ' + JSON.stringify(API) + ';\n');
fs.mkdirSync('dist/webfonts', { recursive: true });
const fa = 'node_modules/@fortawesome/fontawesome-free/';
fs.copyFileSync(fa + 'css/all.min.css', 'dist/css/fontawesome.css');
for (const f of ['fa-solid-900.woff2','fa-regular-400.woff2','fa-brands-400.woff2']) fs.copyFileSync(fa + 'webfonts/' + f, 'dist/webfonts/' + f);
fs.copyFileSync(fa + 'LICENSE.txt', 'dist/fontawesome-license.txt');
const hash = createHash('sha256').update(sw);
for (const file of files) hash.update(fs.readFileSync('dist/' + file));
const version = hash.digest('hex').slice(0, 16);
fs.writeFileSync('dist/sw.js', sw.replace(/clipdrop-pwa-v[\w-]+/, 'clipdrop-pwa-v' + version).replace(/const SHELL_FILES = \[.*?\];/s, 'const SHELL_FILES = ' + JSON.stringify(['./', ...files.map(f => './' + f)]) + ';'));


console.log('dist/ listo · ' + (API ? 'API: ' + API : 'API sin configurar'));
