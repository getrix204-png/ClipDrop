/* Aislado de la galería y del extractor. Solo catálogo y reproductor oficial. */
(() => {
  const byId = id => document.getElementById(id);
  const input = byId('spotifyInput'), form = byId('spotifyForm'), result = byId('spotifyResult');
  const metadata = byId('spotifyMetadata'), player = byId('spotifyPlayer'), status = byId('spotifyStatus');
  const submit = byId('spotifySubmit');
  let generation = 0, controller, selectedId;
  const trackId = raw => {
    try {
      const u = new URL(raw.trim());
      if (u.protocol !== 'https:' || u.hostname !== 'open.spotify.com' || u.port || u.username || u.password) return null;
      return /^\/(?:intl-[a-z]{2}\/)?track\/([A-Za-z0-9]{22})\/?$/.exec(u.pathname)?.[1] || null;
    } catch { return null; }
  };
  function reset() {
    generation++; controller?.abort(); controller = null; selectedId = null;
    result.classList.add('hidden'); metadata.classList.add('hidden');
    byId('spotifyArtwork').removeAttribute('src'); player.replaceChildren();
    status.textContent = ''; submit.disabled = false;
    byId('spotifyClear').classList.toggle('hidden', !input.value);
    byId('spotifyEmbedBtn').disabled = false;
  }
  input.addEventListener('input', reset);
  byId('spotifyClear').addEventListener('click', () => { input.value = ''; reset(); input.focus(); });
  byId('spotifyPaste').addEventListener('click', async () => {
    try { input.value = (await navigator.clipboard.readText()).trim(); reset(); }
    catch { input.focus(); status.textContent = 'Pega el enlace manualmente.'; }
  });
  const showBasic = id => {
    selectedId = id;
    byId('spotifyOriginal').href = 'https://open.spotify.com/track/' + id;
    result.classList.remove('hidden');
  };
  form.addEventListener('submit', async e => {
    e.preventDefault(); reset();
    const id = trackId(input.value);
    if (!id) { status.textContent = 'Pega el enlace completo de una canción de Spotify.'; input.focus(); return; }
    const run = generation;
    if (!DOWNLOAD_API) { showBasic(id); status.textContent = 'API sin configurar. Puedes cargar el reproductor oficial.'; return; }
    controller = new AbortController();
    const requestController = controller;
    const timer = setTimeout(() => requestController.abort(), 20000);
    submit.disabled = true; status.textContent = 'Analizando canción…';
    try {
      const res = await fetch(DOWNLOAD_API + '/spotify/track', { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'omit', body: JSON.stringify({ url: 'https://open.spotify.com/track/' + id }), signal: controller.signal });
      if (!res.ok) throw await apiErrorFrom(res);
      const { track } = await res.json();
      if (!track || typeof track.title !== 'string' || !/^[A-Za-z0-9]{22}$/.test(track.id)) throw new Error('Respuesta de Spotify inválida.');
      if (run !== generation) return;
      showBasic(track.id);
      const fields = {
        spotifyTrack: track.title, spotifyArtists: Array.isArray(track.artists) ? track.artists.join(', ') : '',
        spotifyAlbum: track.album, spotifyDuration: Number.isFinite(track.durationMs) ? fmtDur(Math.floor(track.durationMs / 1000)) : '',
        spotifyDate: track.releaseDate
      };
      for (const [key, value] of Object.entries(fields)) byId(key).textContent = value || 'No disponible';
      const img = byId('spotifyArtwork');
      img.classList.add('hidden');
      try {
        const u = new URL(track.artwork);
        if (u.protocol === 'https:' && u.hostname === 'i.scdn.co') { img.src = u.href; img.classList.remove('hidden'); }
      } catch { /* sin portada */ }
      metadata.classList.remove('hidden');
      if (track.playable === false) byId('spotifyEmbedBtn').disabled = true;
      status.textContent = track.playable === false ? 'Canción no disponible para reproducción en este mercado.' : 'Canción encontrada.';
    } catch (err) {
      if (run !== generation) return;
      const message = err.name === 'AbortError' ? 'La consulta tardó demasiado.' : err.message || 'No se pudo conectar con Spotify.';
      showBasic(id); status.textContent = message + ' Puedes usar el reproductor oficial.';
    } finally {
      clearTimeout(timer);
      if (run === generation) { submit.disabled = false; controller = null; }
    }
  });
  byId('spotifyArtwork').addEventListener('error', () => byId('spotifyArtwork').classList.add('hidden'));
  byId('spotifyEmbedBtn').addEventListener('click', () => {
    if (!selectedId) return;
    const frame = document.createElement('iframe');
    frame.title = 'Reproductor oficial de Spotify';
    frame.src = 'https://open.spotify.com/embed/track/' + selectedId;
    frame.allow = 'autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture';
    frame.loading = 'lazy';
    frame.referrerPolicy = 'strict-origin-when-cross-origin';
    player.replaceChildren(frame);
    byId('spotifyEmbedBtn').disabled = true;
  });
  window.clipdropMusic = { leave() { player.replaceChildren(); byId('spotifyEmbedBtn').disabled = false; }, open(raw) { input.value = raw; reset(); input.focus(); } };
})();
