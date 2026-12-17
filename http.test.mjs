import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';

test('API HTTP: health, CORS, autorización y Spotify no configurado', async () => {
  const socket = createServer();
  socket.listen(0,'127.0.0.1');
  await once(socket,'listening');
  const port = socket.address().port;
  await new Promise(resolve => socket.close(resolve));
  const dir = await mkdtemp(join(tmpdir(),'clipdrop-http-'));
  const child = spawn(process.execPath, ['server.js'], {
    env: { ...process.env, PORT: String(port), TMP_DIR: dir, ALLOWED_ORIGINS: 'http://localhost:3000', ALLOWED_ORIGIN_REGEX: '', SPOTIFY_CLIENT_ID: '', SPOTIFY_CLIENT_SECRET: '', YTDLP_PATH: '/nonexistent-test-extractor' },
    stdio: ['ignore','pipe','pipe']
  });
  child.stdout.resume(); child.stderr.resume();
  const base = 'http://127.0.0.1:' + port;
  const send = (route, body, origin = 'http://localhost:3000') => fetch(base + route, {
    method: 'POST', headers: { 'Content-Type':'application/json', Origin:origin }, body: JSON.stringify(body)
  });
  try {
    let health;
    for (let i=0; i<40; i++) {
      try { health = await fetch(base + '/health'); if (health.ok) break; } catch { /* startup */ }
      await new Promise(r=>setTimeout(r,50));
    }
    assert.equal(health?.status,200);
    assert.equal((await health.json()).ok,true);
    const denied = await send('/extract',{},'https://unauthorized.example');
    assert.equal(denied.status,403);
    assert.equal(denied.headers.get('Access-Control-Allow-Origin'),null);
    const noPermission = await send('/extract',{url:'https://www.youtube.com/watch?v=test'});
    assert.equal(noPermission.status,400);
    assert.equal((await noPermission.json()).error,'authorization_required');
    const invalid = await send('/extract',{authorized:true,url:'https://example.org'});
    assert.equal((await invalid.json()).error,'unsupported_platform');
    const noCredentials = await send('/spotify/track',{url:'https://open.spotify.com/track/0123456789abcdefghijAB'});
    assert.equal(noCredentials.status,503);
    assert.equal(noCredentials.headers.get('Cache-Control'),'no-store');
    assert.equal((await noCredentials.json()).error,'spotify_not_configured');
    assert.equal(noCredentials.headers.get('Access-Control-Allow-Origin'),'http://localhost:3000');
  } finally {
    child.kill('SIGTERM');
    if (child.exitCode === null) await Promise.race([once(child,'exit'),new Promise(r=>setTimeout(r,1500))]);
    if (child.exitCode === null) child.kill('SIGKILL');
    await rm(dir,{recursive:true,force:true});
  }
});
