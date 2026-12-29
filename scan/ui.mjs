/* Écran du scan : photo, cadrage, propositions. */
const CACHE = 'portail-scan-v1';
const BIG = { model: ['model.onnx', 24451943], wasm: ['ort-wasm-simd-threaded.wasm', 14848852] };
const SIZE = 224, FIRST = 6;
const url = f => new URL(f, import.meta.url).href;

let ctx, box, body, worker, ready, closing, call = 0;
const waiting = new Map();

/* ---------- Fichiers du modèle : téléchargés une fois, puis gardés ---------- */
async function stored() {
  try { const c = await caches.open(CACHE); return (await Promise.all(Object.values(BIG).map(([f]) => c.match(url(f))))).every(Boolean); }
  catch { return false; }
}
async function load(progress) {
  const total = Object.values(BIG).reduce((s, [, n]) => s + n, 0), out = {}; let got = 0;
  for (const [key, [file, size]] of Object.entries(BIG)) {
    let cache = null, hit = null;
    try { cache = await caches.open(CACHE); hit = await cache.match(url(file)); } catch {}
    if (hit) { out[key] = await hit.arrayBuffer(); got += size; progress(got / total); continue; }
    const r = await fetch(url(file)); if (!r.ok) throw new Error('réseau');
    const parts = [], reader = r.body.getReader();
    for (let s; !(s = await reader.read()).done;) { parts.push(s.value); got += s.value.length; progress(Math.min(1, got / total)); }
    const blob = new Blob(parts);
    if (blob.size !== size) throw new Error('fichier incomplet');
    try { if (cache) await cache.put(url(file), new Response(blob)); } catch {}
    out[key] = await blob.arrayBuffer();
  }
  return out;
}

/* ---------- Dialogue avec le moteur ---------- */
function ask(op, arg, transfer = []) {
  return new Promise((ok, no) => { const n = ++call; waiting.set(n, [ok, no]); worker.postMessage({ n, op, arg }, transfer); });
}
function stop() { if (worker) worker.terminate(); worker = ready = null; for (const [, no] of waiting.values()) no(new Error('arrêt')); waiting.clear(); }
function start(progress = () => {}) {
  if (ready) return ready;
  ready = (async () => {
    const f = await load(progress);
    worker = new Worker(url('worker.mjs'), { type: 'module' });
    worker.onmessage = ({ data }) => { const w = waiting.get(data.n); waiting.delete(data.n); if (w) data.error ? w[1](new Error(data.error)) : w[0](data.ok); };
    worker.onerror = e => { e.preventDefault(); for (const [, no] of waiting.values()) no(new Error('moteur')); waiting.clear(); };
    await ask('init', f, [f.model, f.wasm]);
  })();
  ready.catch(() => stop());
  return ready;
}

/* ---------- Petits outils ---------- */
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
const button = (text, fn, main) => { const b = el('button', main ? 'main' : '', text); b.type = 'button'; b.onclick = fn; return b; };
const stack = (...b) => { const s = el('div', 'stack'); s.append(...b); return s; };
const show = (...nodes) => { body.replaceChildren(...nodes); box.scrollTop = 0; };
const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
const status = text => { const p = el('p', 'status', text); p.setAttribute('role', 'status'); return p; };

function picker(camera) {
  const i = el('input'); i.type = 'file'; i.accept = 'image/*'; i.hidden = true; if (camera) i.setAttribute('capture', 'environment');
  i.onchange = () => { const f = i.files[0]; i.value = ''; if (f) frame(f); };
  return i;
}

/* ---------- Étape 1 : préparer, puis prendre la photo ---------- */
async function first() {
  if (ready || await stored()) { start().catch(() => {}); return choose(); }
  show(el('p', '', "Prends une figurine en photo : PORTAIL te propose les objets les plus ressemblants."),
    el('p', '', "Le premier scan demande de télécharger environ 40 Mo, une seule fois. Fais-le plutôt en Wi-Fi. Ensuite, le scan fonctionne sans Internet."),
    el('p', '', "Tes photos restent sur ton téléphone : elles ne sont ni envoyées, ni enregistrées."),
    stack(button('Télécharger et continuer', prepare, true)));
}
async function prepare() {
  const p = el('progress'), s = status('Téléchargement…'); p.max = 1; p.value = 0; p.setAttribute('aria-label', 'Téléchargement du scan');
  show(s, p);
  try { await start(v => { p.value = v; s.textContent = v < 1 ? `Téléchargement : ${Math.floor(v * 100)} %` : 'Préparation…'; }); if (s.isConnected) choose(); }
  catch (e) { if (s.isConnected) failure(e, prepare); }
}
function failure(e, retry) {
  const net = !navigator.onLine || /réseau|incomplet|fetch|load failed|network/i.test(e.message);
  show(status(net ? "Le téléchargement n'a pas abouti." : "Le scan n'a pas pu démarrer sur cet appareil."),
    el('p', '', net ? 'Vérifie ta connexion, puis réessaie.' : "Il demande iOS 16.4 ou plus récent. Ferme les autres applications et réessaie, ou cherche la figurine par son nom."),
    stack(button('Réessayer', retry, true)));
}
function choose() {
  const cam = picker(true), lib = picker(false);
  show(el('p', '', 'Une seule figurine, de face, bien éclairée, sur un fond simple.'),
    stack(button('Prendre une photo', () => cam.click(), true), button('Choisir une photo', () => lib.click())), cam, lib);
}

/* ---------- Étape 2 : cadrer la figurine ---------- */
async function open(file) {
  const u = URL.createObjectURL(file);
  try {
    const i = new Image(); i.src = u; await i.decode();
    const z = Math.min(1, 1600 / Math.max(i.naturalWidth, i.naturalHeight)), c = canvas(Math.max(1, Math.round(i.naturalWidth * z)), Math.max(1, Math.round(i.naturalHeight * z)));
    c.getContext('2d').drawImage(i, 0, 0, c.width, c.height); return c;
  } finally { URL.revokeObjectURL(u); }
}
async function frame(file) {
  let src;
  try { src = await open(file); }
  catch { choose(); return body.prepend(status("Cette image ne s'ouvre pas. Essaie une autre photo.")); }
  const max = Math.min(src.width, src.height), v = { x: src.width / 2, y: src.height / 2, s: max };
  adjust(src, v, max);
}
function adjust(src, v, max) {
  const view = canvas(640, 640), g = view.getContext('2d'), min = Math.min(max, Math.max(80, max / 6));
  view.className = 'scan-view'; view.setAttribute('role', 'img'); view.setAttribute('aria-label', 'Photo à cadrer');
  const zoom = el('input'); zoom.type = 'range'; zoom.min = 0; zoom.max = 100; zoom.step = 1; zoom.setAttribute('aria-label', 'Zoom');
  const draw = () => {
    v.s = Math.min(max, Math.max(min, v.s)); const h = v.s / 2;
    v.x = Math.min(src.width - h, Math.max(h, v.x)); v.y = Math.min(src.height - h, Math.max(h, v.y));
    g.drawImage(src, v.x - h, v.y - h, v.s, v.s, 0, 0, 640, 640);
    zoom.value = max === min ? 0 : 100 * Math.log(max / v.s) / Math.log(max / min);
  };
  zoom.oninput = () => { v.s = max / Math.pow(max / min, zoom.value / 100); draw(); };
  const pts = new Map();
  view.onpointerdown = e => { view.setPointerCapture(e.pointerId); pts.set(e.pointerId, [e.clientX, e.clientY]); };
  view.onpointerup = view.onpointercancel = e => pts.delete(e.pointerId);
  view.onpointermove = e => {
    const old = pts.get(e.pointerId); if (!old) return;
    const k = v.s / view.clientWidth, share = pts.size, other = [...pts].find(([id]) => id !== e.pointerId);
    v.x -= (e.clientX - old[0]) * k / share; v.y -= (e.clientY - old[1]) * k / share;
    if (other) { const d = p => Math.hypot(p[0] - other[1][0], p[1] - other[1][1]) || 1; v.s *= d(old) / d([e.clientX, e.clientY]); }
    pts.set(e.pointerId, [e.clientX, e.clientY]); draw();
  };
  const lab = el('label', 'scan-zoom'); lab.append(el('span', '', 'Zoom'), zoom);
  show(el('p', '', 'Glisse et zoome pour que la figurine remplisse le cadre.'), view, lab,
    stack(button('Reconnaître', () => recognise(src, v, max), true), button('Autre photo', choose)));
  draw();
}

/* ---------- Étape 3 : comparer et proposer ---------- */
/* Réduction par moitiés successives : garde les détails fins. */
function crop(src, x, y, s) {
  let cur = src;
  while (s > SIZE * 2) {
    const n = Math.max(SIZE, Math.round(s / 2)), t = canvas(n, n), g = t.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, n, n); g.imageSmoothingQuality = 'high'; g.drawImage(cur, x, y, s, s, 0, 0, n, n);
    cur = t; x = y = 0; s = n;
  }
  const c = canvas(SIZE, SIZE), g = c.getContext('2d', { willReadFrequently: true });
  g.fillStyle = '#fff'; g.fillRect(0, 0, SIZE, SIZE); g.imageSmoothingQuality = 'high'; g.drawImage(cur, x, y, s, s, 0, 0, SIZE, SIZE);
  return g.getImageData(0, 0, SIZE, SIZE).data;
}
async function recognise(src, v, max) {
  const s = status('Recherche en cours…'); show(s);
  try {
    await start(p => { if (p < 1) s.textContent = `Téléchargement : ${Math.floor(p * 100)} %`; });
    s.textContent = 'Recherche en cours…';
    const crops = [1, .8, .62].map(z => { const q = v.s * z; return crop(src, v.x - q / 2, v.y - q / 2, q); });
    const found = await ask('find', crops);
    if (s.isConnected) results(found, () => adjust(src, v, max));
  } catch (e) { if (s.isConnected) failure(e, () => recognise(src, v, max)); }
}
function results(found, back) {
  const items = found.map(([id, score]) => [ctx.get(id), score]).filter(([x]) => x), sure = items.length && items[0][1] >= .68;
  const grid = el('div', 'grid'), add = a => a.forEach(([x]) => grid.append(ctx.card(x)));
  add(items.slice(0, FIRST));
  const more = button('Voir plus de propositions', () => { add(items.slice(FIRST)); more.remove(); });
  show(el('p', 'status', sure ? 'Laquelle est-ce ?' : 'Pas de ressemblance nette. Voici les plus proches.'),
    el('p', '', "Vérifie la couleur et le socle : les variantes d'un même personnage se ressemblent beaucoup."),
    grid, stack(more, button('Scanner une autre figurine', choose, true), button('Recadrer la photo', back)));
}

export function launch(context) {
  ctx = context; box = document.getElementById('scan'); body = document.getElementById('scan-body');
  clearTimeout(closing);
  /* Le moteur occupe de la mémoire : il s'arrête deux minutes après la fermeture. */
  box.onclose = () => { body.replaceChildren(); closing = setTimeout(stop, 120000); };
  body.replaceChildren(); box.showModal(); first();
}
