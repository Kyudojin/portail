'use strict';
(() => {
const $ = id => document.getElementById(id);
const CAT = self.CATALOG;
const BY_ID = new Map(CAT.map(x => [x.id, x]));

const GAMES = ["Spyro's Adventure", 'Giants', 'Swap Force', 'Trap Team', 'SuperChargers', 'Imaginators'];
const SHORT = ['SA', 'G', 'SF', 'TT', 'SC', 'I'];
const TYPES = {
  core: 'Figurine principale', giant: 'Géant', swap: 'SWAP Force', trapmaster: 'Trap Master',
  supercharger: 'SuperCharger', sensei: 'Sensei', lightcore: 'LightCore', elite: "Élite d'Eon",
  mini: 'Mini', sidekick: 'Sidekick', magicitem: 'Objet magique', adventure: 'Lieu (pack aventure)',
  trap: 'Piège', vehicle: 'Véhicule', crystal: 'Cristal de création', trophy: 'Trophée', special: 'Carte et édition spéciale'
};
const ELEMENTS = {
  air: 'Air', water: 'Eau', fire: 'Feu', light: 'Lumière', magic: 'Magie', undead: 'Morts-vivants',
  tech: 'Tech', dark: 'Ténèbres', earth: 'Terre', life: 'Vie', none: 'Sans élément'
};
const elOf = x => x.e || 'none';

/* ---------- Photos : trois adresses pour la même image ---------- */
const HOST = 'skylanderscharacterlist.com/wp-content/uploads/';
const PHOTO_CACHE = 'portail-photos-v1';
const sources = x => {
  const p = HOST + x.img.split('/').map(encodeURIComponent).join('/');
  return ['https://' + p, 'https://i0.wp.com/' + p, 'https://wsrv.nl/?url=' + encodeURIComponent(p)];
};
const RETRY_DELAYS = [3000, 12000];
const failed = new Set();

/* Une photo n'est déclarée en échec que si le navigateur signale une erreur sur
   les trois adresses, trois fois de suite. La lenteur n'est jamais un échec. */
function loadPhoto(box, item) {
  const img = box.querySelector('img'), msg = box.querySelector('.wait'), urls = sources(item);
  let i = 0, round = 0;
  const go = () => { img.src = urls[i] + (round ? (urls[i].includes('?') ? '&' : '?') + 'essai=' + round : ''); };
  const start = () => { i = 0; round = 0; failed.delete(start); msg.textContent = 'Chargement…'; go(); };
  box.retry = start;
  img.onload = () => { box.classList.add('ok'); failed.delete(start); };
  img.onerror = () => {
    if (++i < urls.length) return go();
    if (round < RETRY_DELAYS.length && navigator.onLine) {
      msg.textContent = 'Nouvel essai…';
      const wait = RETRY_DELAYS[round];
      i = 0; round++;
      return void setTimeout(() => { if (img.isConnected) go(); }, wait);
    }
    failed.add(start);
    msg.innerHTML = '';
    msg.append(navigator.onLine ? 'La photo ne répond pas.' : 'Photo pas encore enregistrée. Reconnecte-toi.');
    const b = document.createElement('b'); b.textContent = 'Réessayer'; msg.append(b);
  };
  go();
}
addEventListener('online', () => [...failed].forEach(f => f()));

/* ---------- Collection : localStorage + copie IndexedDB ---------- */
const KEY = 'portail.collection';
const UNDO = 'portail.avant-import';
const fresh = () => ({ app: 'PORTAIL', version: 1, updated: 0, exported: 0, changes: 0, items: {} });
let col = fresh();
let storageOk = true;

const validCol = d => d && typeof d === 'object' && d.items && typeof d.items === 'object' && !Array.isArray(d.items);
const readLocal = k => { try { const d = JSON.parse(localStorage.getItem(k)); return validCol(d) ? d : null; } catch { return null; } };

function idb(mode, fn) {
  return new Promise((ok, no) => {
    const r = indexedDB.open('portail', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onerror = () => no(r.error);
    r.onsuccess = () => {
      const db = r.result, tx = db.transaction('kv', mode), q = fn(tx.objectStore('kv'));
      tx.oncomplete = () => { db.close(); ok(q.result); };
      tx.onerror = tx.onabort = () => { db.close(); no(tx.error); };
    };
  });
}
let lastWrite = Promise.resolve();
function persist() {
  let local = true;
  try { localStorage.setItem(KEY, JSON.stringify(col)); } catch { local = false; }
  const copy = JSON.parse(JSON.stringify(col));
  lastWrite = lastWrite.catch(() => {}).then(() => idb('readwrite', s => s.put(copy, KEY)))
    .then(() => { storageOk = true; }, () => {
      storageOk = local;
      if (!local) toast("L'iPhone refuse d'enregistrer. Exporte ta collection maintenant.");
    });
  return lastWrite;
}
async function restore() {
  const a = readLocal(KEY);
  if (a) col = { ...fresh(), ...a };
  let b = null;
  try { b = await idb('readonly', s => s.get(KEY)); } catch {}
  if (validCol(b) && (!a || (b.updated || 0) > (a.updated || 0))) { col = { ...fresh(), ...b }; persist(); }
}
const st = id => col.items[id];
function setState(id, value) {
  if (value) col.items[id] = value; else delete col.items[id];
  col.updated = Date.now(); col.changes++;
  persist();
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
}

/* Deux onglets ouverts : garder la version la plus récente */
addEventListener('storage', e => {
  if (e.key !== KEY) return;
  const d = readLocal(KEY);
  if (d && d.updated > col.updated) { col = { ...fresh(), ...d }; refreshCards(); summary(); }
});

/* ---------- Recherche et filtres ---------- */
const norm = s => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/['’\-.&]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
for (const x of CAT) {
  const text = norm([x.fr, x.en, x.alt || ''].join(' '));
  x.search = text + ' ' + text.replace(/ /g, '');
}
const F = { view: 'collection', state: 'all', el: '', q: '', game: '', type: '', variant: '', compat: '', limited: false, sort: 'game' };

function matches(x) {
  const s = st(x.id);
  if (F.view === 'wish') { if (s !== 'wish') return false; }
  else if (F.state === 'owned' ? s !== 'owned' : F.state === 'missing' && s === 'owned') return false;
  if (F.el && elOf(x) !== F.el) return false;
  if (F.game !== '' && x.g !== +F.game) return false;
  if (F.type && x.t !== F.type) return false;
  if (F.variant && (F.variant === 'only') !== !!x.v) return false;
  if (F.compat !== '') { const c = x.c[+F.compat]; if (c !== '2' && !(F.limited && c === '1')) return false; }
  return F.q.split(' ').every(w => x.search.includes(w));
}

/* ---------- Cartes ---------- */
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
const CLS = { 0: '', 1: 'l', 2: 'y', 3: 'l' };
const WORD = { 0: 'non', 1: 'limitée', 2: 'oui', 3: 'à confirmer' };

function photoBox(x, label) {
  const b = el('button', 'photo'); b.type = 'button'; b.setAttribute('aria-label', label);
  const img = el('img'); img.alt = x.fr; img.decoding = 'async'; img.width = img.height = 300;
  b.append(img, el('span', 'wait', 'Chargement…'));
  return b;
}
function actions(x) {
  const a = el('div', 'acts');
  for (const [cls, val, text] of [['own', 'owned', 'Possédée'], ['buy', 'wish', 'À acheter']]) {
    const b = el('button', cls, text); b.type = 'button'; b.dataset.set = val; b.dataset.id = x.id;
    b.setAttribute('aria-pressed', st(x.id) === val); a.append(b);
  }
  return a;
}
function badges(x) {
  const d = el('div', 'badges');
  d.append(el('span', 'badge el', ELEMENTS[elOf(x)]));
  if (x.v) d.append(el('span', 'badge', 'Variante'));
  return d;
}
const lazy = new IntersectionObserver(es => es.forEach(e => {
  if (!e.isIntersecting) return;
  lazy.unobserve(e.target); loadPhoto(e.target, BY_ID.get(e.target.closest('.card').dataset.id));
}), { rootMargin: '500px 0px' });

function card(x) {
  const c = el('article', 'card' + (st(x.id) === 'owned' ? ' owned' : ''));
  c.dataset.id = x.id; c.style.setProperty('--el', `var(--${elOf(x)})`);
  const ph = photoBox(x, 'Voir la fiche de ' + x.fr);
  const b = el('div', 'body');
  b.append(el('h2', 'name', x.fr));
  if (x.en !== x.fr) b.append(el('p', 'orig', x.en));
  b.append(el('p', 'meta', TYPES[x.t] + ', ' + GAMES[x.g]), badges(x));
  if (x.p) b.append(el('p', 'warn', x.p));
  const u = el('ul', 'compat'); u.setAttribute('aria-label', 'Compatibilité');
  [...x.c].forEach((v, i) => { const l = el('li', CLS[v], SHORT[i]); l.setAttribute('aria-label', GAMES[i] + ' : ' + WORD[v]); u.append(l); });
  b.append(u, actions(x)); c.append(ph, b);
  lazy.observe(ph);
  return c;
}

let list = [], shown = 0;
const PAGE = 24;
function more() {
  if (shown >= list.length) return;
  const f = document.createDocumentFragment();
  list.slice(shown, shown + PAGE).forEach(x => f.append(card(x)));
  shown += PAGE; $('grid').append(f);
}
const pager = new IntersectionObserver(es => {
  if (!es.some(e => e.isIntersecting)) return;
  more(); pager.unobserve($('sentinel'));
  if (shown < list.length) requestAnimationFrame(() => pager.observe($('sentinel')));
}, { rootMargin: '900px 0px' });

const collator = new Intl.Collator('fr', { numeric: true });
function render(scroll = true) {
  list = CAT.filter(matches);
  if (F.sort === 'name') list.sort((a, b) => collator.compare(a.fr, b.fr));
  lazy.disconnect(); failed.clear(); $('grid').textContent = ''; shown = 0; more();
  pager.disconnect(); if (shown < list.length) pager.observe($('sentinel'));
  const active = ['game', 'type', 'variant', 'compat'].filter(k => F[k] !== '').length;
  $('filter-count').hidden = !active; $('filter-count').textContent = active;
  const any = active || F.q || F.el || (F.view === 'collection' && F.state !== 'all');
  $('count').textContent = list.length + (list.length > 1 ? ' objets' : ' objet');
  $('reset').hidden = !any;
  $('share-wish').hidden = F.view !== 'wish' || !list.length || !!any;
  $('empty').hidden = !!list.length;
  $('empty').textContent = any ? 'Aucun objet ne correspond. Essaie un autre nom ou efface les filtres.'
    : 'Ta liste est vide. Touche « À acheter » sur une figurine pour la retrouver ici.';
  if (scroll) {
    const y = $('tools').parentElement.offsetTop;
    if (scrollY > y) scrollTo(0, y);
  }
}
function refreshCards() {
  document.querySelectorAll('[data-set]').forEach(b => b.setAttribute('aria-pressed', st(b.dataset.id) === b.dataset.set));
  document.querySelectorAll('.card').forEach(c => c.classList.toggle('owned', st(c.dataset.id) === 'owned'));
}

/* ---------- Progression ---------- */
function summary() {
  let owned = 0, wish = 0; const tot = {}, got = {};
  for (const x of CAT) {
    const e = elOf(x), s = st(x.id); tot[e] = (tot[e] || 0) + 1;
    if (s === 'owned') { owned++; got[e] = (got[e] || 0) + 1; } else if (s === 'wish') wish++;
  }
  $('progress').textContent = `${owned} sur ${CAT.length} en ta possession, reste ${CAT.length - owned}`;
  $('wish-count').textContent = wish || '';
  const keys = Object.keys(ELEMENTS).filter(k => k !== 'none'), step = 360 / keys.length;
  const pt = a => { const r = (a - 90) * Math.PI / 180; return (50 + 43 * Math.cos(r)).toFixed(2) + ' ' + (50 + 43 * Math.sin(r)).toFixed(2); };
  const arc = (a, b, c, k) => `<path class="${k}" stroke="var(--${c})" d="M${pt(a)}A43 43 0 0 1 ${pt(b)}"/>`;
  $('ring').innerHTML = keys.map((k, i) => {
    const a = i * step + 2, w = step - 4, r = (got[k] || 0) / tot[k];
    return arc(a, a + w, k, 'bg') + (r ? arc(a, a + Math.max(w * r, 2), k, 'fg') : '');
  }).join('') + `<text x="50" y="58">${owned && owned * 100 < CAT.length ? '&lt;1' : Math.floor(owned * 100 / CAT.length)}%</text>`;
  saveInfo();
}
function saveInfo() {
  const n = Object.values(col.items), o = n.filter(v => v === 'owned').length, w = n.length - o;
  const when = col.exported ? 'Dernier export le ' + new Date(col.exported).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' }) + '.' : 'Aucun export pour le moment.';
  $('save-status').textContent = `Possédés : ${o}. À acheter : ${w}. ${storageOk ? 'Tout est enregistré sur cet appareil.' : 'Attention, rien n’est enregistré.'} ${when}`;
  $('undo').hidden = !readLocal(UNDO);
}

/* ---------- Fiche ---------- */
function why(x, i) {
  const v = x.c[i];
  if (v === '0') return 'Non compatible';
  if (v === '2') return 'Compatible';
  if (v === '3') return 'À confirmer';
  if (x.t === 'sidekick' || x.t === 'mini') return 'Compagnon non jouable';
  if (x.t === 'trap') return i === 4 ? 'Bonus de véhicule' : 'Bonus de course ou or, pas sur Switch';
  if (x.t === 'vehicle' || x.t === 'trophy') return 'Mode course, pas sur Switch';
  if (i === 5) return "Donne seulement de l'or";
  return "Décor de l'Académie";
}
function openDetail(x) {
  const d = $('detail-body'); d.textContent = ''; d.style.setProperty('--el', `var(--${elOf(x)})`);
  const h = el('div', 'sheet-head'), t = el('h2', '', x.fr), c = el('button', 'close', 'Fermer');
  t.id = 'd-name'; c.type = 'button'; c.onclick = () => $('detail').close(); h.append(t, c);
  const ph = photoBox(x, 'Photo de ' + x.fr);
  d.append(h);
  const names = [x.en !== x.fr ? x.en : '', x.alt ? '« ' + x.alt + ' »' : ''].filter(Boolean).join(' · ');
  if (names) d.append(el('p', 'orig', names));
  d.append(ph, badges(x), el('p', 'meta', TYPES[x.t] + ', sorti avec ' + GAMES[x.g]));
  for (const n of [x.p, x.n]) if (n) d.append(el('p', 'warn', n));
  const u = el('ul', 'compat-list');
  GAMES.forEach((g, i) => { const l = el('li', CLS[x.c[i]]); l.append(el('span', '', g), el('b', '', why(x, i))); u.append(l); });
  d.append(u, actions(x));
  $('detail').showModal(); $('detail').scrollTop = 0; loadPhoto(ph, x);
}

/* ---------- Export et import ---------- */
function toast(text, action, fn) {
  const t = $('toast'), b = t.querySelector('button');
  t.querySelector('span').textContent = text; b.hidden = !action; b.textContent = action || ''; b.onclick = () => { t.hidden = true; fn(); };
  t.hidden = false; clearTimeout(toast.t); if (!action) toast.t = setTimeout(() => { t.hidden = true; }, 5000);
}
const today = () => { const d = new Date(); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, '0')).join('-'); };
const isIOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

function exportText() {
  const pick = v => Object.keys(col.items).filter(k => col.items[k] === v).sort();
  const name = id => BY_ID.has(id) ? BY_ID.get(id).fr : id;
  return JSON.stringify({
    app: 'PORTAIL', version: 1, exporte: new Date().toISOString(), catalogue: CAT.length,
    items: col.items, noms: { possedes: pick('owned').map(name), aAcheter: pick('wish').map(name) }
  }, null, 2);
}
async function doExport() {
  const file = new File([exportText()], `portail-${today()}.json`, { type: 'application/json' });
  if (isIOS && navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file] }); }
    catch (e) { if (e.name === 'AbortError') return; download(file); }
  } else download(file);
  col.exported = Date.now(); col.changes = 0; persist(); saveInfo();
  toast('Sauvegarde exportée.');
}
function download(file) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = file.name;
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}

/* Lit le format PORTAIL, et au mieux d'anciens formats : listes d'identifiants
   ou de noms, objets { id, possede }, dictionnaires { id: true }. */
function parseBackup(text) {
  const d = JSON.parse(text), items = {}, unknown = [];
  const names = new Map();
  for (const x of CAT) for (const n of [x.id, x.en, x.fr]) { const k = norm(n); if (!names.has(k)) names.set(k, x.id); }
  const find = k => BY_ID.has(k) ? k : names.get(norm(String(k)));
  const put = (k, v) => { const id = find(k); if (id) { if (items[id] !== 'owned') items[id] = v; } else unknown.push(String(k)); };
  const value = v => {
    if (v === true || v === 1 || /^(owned|possede|possedee)$/i.test(norm(String(v)))) return 'owned';
    if (/^(wish|wishlist|a acheter)$/i.test(norm(String(v)))) return 'wish';
    if (v && typeof v === 'object') return v.owned || v.possede || v['possédé'] || v.possedee ? 'owned' : v.wish || v.wanted || v.aAcheter ? 'wish' : null;
    return null;
  };
  const many = (a, def) => {
    if (Array.isArray(a)) for (const v of a) {
      if (typeof v === 'string' || typeof v === 'number') put(v, def);
      else if (v && typeof v === 'object') { const s = value(v), ks = [v.id, v.name, v.nom, v.nameFr, v.fr, v.en].filter(k => k != null); if (s && ks.length) put(ks.find(find) ?? ks[0], s); }
    } else if (a && typeof a === 'object') for (const k in a) { const s = value(a[k]); if (s) put(k, s); }
  };
  if (Array.isArray(d)) many(d, 'owned');
  else if (d && typeof d === 'object') {
    if (d.items) many(d.items, 'owned');
    else {
      const o = d.owned ?? d.possedes ?? d.collection, w = d.wish ?? d.wishlist ?? d.wanted ?? d.aAcheter;
      many(o, 'owned'); many(w, 'wish');
      if (o === undefined && w === undefined) many(d, 'owned');
    }
  }
  const recognised = d && (d.app === 'PORTAIL' && validCol(d));
  if (!Object.keys(items).length && !recognised) throw new Error('vide');
  return { items, unknown };
}
async function doImport(file) {
  let r;
  try { r = parseBackup(await file.text()); }
  catch { return toast("Ce fichier n'est pas une sauvegarde PORTAIL. Ta collection n'a pas changé."); }
  const v = Object.values(r.items), o = v.filter(s => s === 'owned').length;
  $('ask-text').textContent = `Possédés dans le fichier : ${o}. À acheter : ${v.length - o}.` +
    (r.unknown.length ? ` Entrées inconnues, ignorées (${r.unknown.length}) : ${r.unknown.slice(0, 5).join(', ')}${r.unknown.length > 5 ? '…' : ''}.` : '');
  $('ask').showModal();
  $('ask').onclick = e => {
    const b = e.target.closest('[data-mode]'); if (!b) return;
    $('ask').close(); if (!b.dataset.mode) return;
    try { localStorage.setItem(UNDO, JSON.stringify(col)); } catch {}
    if (b.dataset.mode === 'replace') col.items = r.items;
    else for (const k in r.items) if (col.items[k] !== 'owned') col.items[k] = r.items[k];
    col.updated = Date.now(); persist(); summary(); render(false);
    toast('Collection importée.');
  };
}

/* ---------- Photos hors connexion ---------- */
async function cachedPhotos() {
  if (!self.caches) return null;
  const have = new Set((await (await caches.open(PHOTO_CACHE)).keys()).map(r => r.url));
  return CAT.filter(x => have.has(sources(x)[0]));
}
async function photoInfo() {
  let have = null; try { have = await cachedPhotos(); } catch {}
  $('photo-status').textContent = have ? `${have.length} photos sur ${CAT.length} enregistrées.` : "L'enregistrement hors connexion demande une adresse HTTPS.";
  $('dl-photos').hidden = !have || have.length === CAT.length;
}
async function downloadPhotos() {
  const btn = $('dl-photos'); btn.disabled = true;
  const cache = await caches.open(PHOTO_CACHE), have = new Set(await cachedPhotos());
  const todo = CAT.filter(x => !have.has(x)); let done = have.size, bad = [];
  const worker = async () => {
    for (let x; (x = todo.shift());) {
      let ok = false;
      for (const u of sources(x)) {
        try { const r = await fetch(u, { mode: 'cors', credentials: 'omit' }); if (r.ok) { await cache.put(sources(x)[0], r); ok = true; break; } } catch {}
      }
      ok ? done++ : bad.push(x.fr);
      $('photo-status').textContent = `${done} photos sur ${CAT.length} enregistrées…`;
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  btn.disabled = false; await photoInfo();
  toast(bad.length ? `${bad.length} photos n'ont pas pu être enregistrées. Relance le téléchargement plus tard.` : 'Toutes les photos sont enregistrées.');
}

/* ---------- Commandes ---------- */
const press = (box, key, val) => box.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', b.dataset[key] === val));
function syncControls() {
  $('q').value = F.q ? $('q').value : ''; press($('states'), 'state', F.state); press($('elements'), 'el', F.el);
  $('f-game').value = F.game; $('f-type').value = F.type; $('f-var').value = F.variant; $('f-compat').value = F.compat; $('f-limited').checked = F.limited; $('f-sort').value = F.sort;
}
function clearFilters() { Object.assign(F, { state: 'all', el: '', q: '', game: '', type: '', variant: '', compat: '', limited: false }); syncControls(); render(); }

function setView(v) {
  F.view = v; const save = v === 'save';
  $('view-list').hidden = save; $('view-save').hidden = !save; $('states').hidden = v === 'wish';
  document.querySelectorAll('.tabs button').forEach(b => b.dataset.view === v ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'));
  if (save) { saveInfo(); photoInfo(); } else render(false);
  scrollTo(0, 0);
}

function build() {
  for (const [k, n] of Object.entries(ELEMENTS)) {
    const b = el('button'); b.type = 'button'; b.dataset.el = k; b.style.setProperty('--el', `var(--${k})`); b.setAttribute('aria-pressed', 'false');
    b.append(el('i'), n); $('elements').append(b);
  }
  GAMES.forEach((g, i) => { $('f-game').add(new Option(g, i)); $('f-compat').add(new Option(g, i)); });
  Object.entries(TYPES).forEach(([k, n]) => $('f-type').add(new Option(n, k)));
  $('about').textContent = `${CAT.length} objets, dont ${CAT.filter(x => x.v).length} variantes. Les personnages gardent leur nom d'origine en France ; les noms français des objets, pièges et finitions sont des traductions, pas des noms officiels vérifiés.`;

  document.addEventListener('click', e => {
    const b = e.target.closest('[data-set]');
    if (b) {
      setState(b.dataset.id, st(b.dataset.id) === b.dataset.set ? null : b.dataset.set);
      refreshCards(); summary();
      if (col.changes === 25 || (col.changes > 25 && col.changes % 100 === 0)) toast('Pense à exporter ta collection.', 'Exporter', doExport);
      return;
    }
    const p = e.target.closest('.photo');
    if (p) {
      if (e.target.closest('b') && p.retry) return p.retry();
      const c = p.closest('.card'); if (c) openDetail(BY_ID.get(c.dataset.id));
    }
  });
  $('states').onclick = e => { const b = e.target.closest('button'); if (b) { F.state = b.dataset.state; press($('states'), 'state', F.state); render(); } };
  $('elements').onclick = e => { const b = e.target.closest('button'); if (b) { F.el = F.el === b.dataset.el ? '' : b.dataset.el; press($('elements'), 'el', F.el); render(); } };
  let t; $('q').oninput = () => { clearTimeout(t); t = setTimeout(() => { F.q = norm($('q').value); render(); }, 150); };
  $('q').onkeydown = e => { if (e.key === 'Enter') $('q').blur(); };
  $('reset').onclick = $('clear').onclick = clearFilters;
  $('open-filters').onclick = () => $('filters').showModal();
  for (const [id, k] of [['f-game', 'game'], ['f-type', 'type'], ['f-var', 'variant'], ['f-compat', 'compat'], ['f-sort', 'sort']]) $(id).onchange = e => { F[k] = e.target.value; render(); $('apply').textContent = 'Voir les résultats (' + list.length + ')'; };
  $('f-limited').onchange = e => { F.limited = e.target.checked; render(); $('apply').textContent = 'Voir les résultats (' + list.length + ')'; };
  for (const id of ['filters', 'detail']) $(id).addEventListener('click', e => { if (e.target === $(id)) $(id).close(); });
  $('open-scan').onclick = async () => {
    try { (await import('./scan/ui.mjs')).launch({ get: id => BY_ID.get(id), card }); }
    catch { toast('Le scan n\'a pas pu s\'ouvrir. Vérifie ta connexion et réessaie.'); }
  };
  $('scan-close').onclick = () => $('scan').close();
  document.querySelector('.tabs').onclick = e => { const b = e.target.closest('button'); if (b) setView(b.dataset.view); };
  $('export').onclick = doExport;
  $('import').onclick = () => $('file').click();
  $('file').onchange = () => { const f = $('file').files[0]; $('file').value = ''; if (f) doImport(f); };
  $('undo').onclick = () => { const d = readLocal(UNDO); if (d) { col = { ...fresh(), ...d, updated: Date.now() }; localStorage.removeItem(UNDO); persist(); summary(); toast('Import annulé.'); } };
  $('dl-photos').onclick = downloadPhotos;
  $('share-wish').onclick = async () => {
    const text = 'Skylanders à acheter\n' + CAT.filter(x => st(x.id) === 'wish').map(x => '- ' + (x.en === x.fr ? x.fr : `${x.fr} (${x.en})`)).join('\n');
    try { if (navigator.share) await navigator.share({ text }); else { await navigator.clipboard.writeText(text); toast('Liste copiée.'); } }
    catch (e) { if (e.name !== 'AbortError') toast("Le partage n'a pas fonctionné."); }
  };
  const standalone = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  $('install-title').hidden = $('install-steps').hidden = standalone;
}

/* ---------- Service Worker ---------- */
function worker() {
  if (!('serviceWorker' in navigator)) return;
  const had = !!navigator.serviceWorker.controller; let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (had && !reloading) { reloading = true; location.reload(); } });
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(reg => {
    const offer = w => toast('Nouvelle version de PORTAIL.', 'Mettre à jour', () => w.postMessage('activer'));
    if (reg.waiting && had) offer(reg.waiting);
    reg.addEventListener('updatefound', () => { const w = reg.installing; w && w.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) offer(w); }); });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) reg.update().catch(() => {}); });
  }).catch(() => {});
}

restore().then(() => { build(); summary(); render(false); worker(); });
})();
