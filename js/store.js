// Stockage local : IndexedDB, une base par compte Google (les documents de deux personnes ne se mélangent jamais).
//  items  : métadonnées fichiers/dossiers { id, parentId, kind, name, mime, size, created, modified, opened, favorite, tags[], trashed, trashedAt }
//           + suivi de synchronisation { driveId, rv, md5, dpar, stId, stRv, dm, dBlob, dState, ver, nb }
//  blobs  : contenu binaire { id, blob }
//  thumbs : miniatures { id, url }
//  docs   : état d'édition PDF (annotations, pages, calques) { id, ... }
//  kv     : réglages, bibliothèques et état de synchronisation { key, value }

const LEGACY_DB = 'pdfipad';
const DB_VERSION = 1;
let DB_NAME = LEGACY_DB;
let dbp = null;

function openDb(name) {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(name, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('items')) {
        const s = db.createObjectStore('items', { keyPath: 'id' });
        s.createIndex('parentId', 'parentId');
      }
      for (const n of ['blobs', 'thumbs', 'docs']) if (!db.objectStoreNames.contains(n)) db.createObjectStore(n, { keyPath: 'id' });
      if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv', { keyPath: 'key' });
    };
    req.onsuccess = () => {
      const db = req.result;
      // iPad (Safari) peut fermer la connexion de lui-même (veille, manque de mémoire) :
      // on l'oublie pour que le prochain accès rouvre la base
      db.onclose = () => { if (dbConn === db) { dbConn = null; dbp = null; } };
      db.onversionchange = () => { try { db.close(); } catch { } if (dbConn === db) { dbConn = null; dbp = null; } };
      dbConn = db;
      resolve(db);
    };
    req.onerror = () => reject(req.error);
  });
}
let dbConn = null;
function open() {
  if (!dbp) { const p = dbp = openDb(DB_NAME); p.catch(() => { if (dbp === p) dbp = null; }); }
  return dbp;
}
// Connexion fermée par le système : « The database connection is closing », InvalidStateError
const isClosed = e => e && (e.name === 'InvalidStateError' || /closing|closed/i.test(e.message || ''));
function forget(db) { if (!db || dbConn === db) { dbConn = null; dbp = null; } try { db && db.close(); } catch { } }

// Choisit la base du compte connecté (à appeler avant tout accès)
export function useAccount(key) {
  DB_NAME = 'pdfipad-u-' + key;
  dbp = null; dbConn = null;
}
export function deleteDatabase(name = DB_NAME) {
  return new Promise(async (resolve) => {
    try { if (name === DB_NAME && dbp) (await dbp).close(); } catch { }
    if (name === DB_NAME) { dbp = null; dbConn = null; }
    const r = indexedDB.deleteDatabase(name);
    r.onsuccess = r.onerror = r.onblocked = () => resolve();
  });
}

function wrap(req) {
  return new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });
}
function tx1(db, store, mode, fn) {
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode); // lève InvalidStateError si la connexion a été fermée
    let out;
    Promise.resolve(fn(t.objectStore(store))).then(v => { out = v; }, reject);
    t.oncomplete = () => resolve(out);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new DOMException('Transaction interrompue', 'AbortError'));
  });
}
async function tx(store, mode, fn) {
  // si l'iPad a fermé la base, on la rouvre et on refait l'opération (jusqu'à quatre essais)
  for (let attempt = 0; ; attempt++) {
    const db = await open();
    try {
      return await tx1(db, store, mode, fn);
    } catch (e) {
      const closed = isClosed(e) || (e && e.name === 'AbortError' && dbConn !== db);
      if (!closed || attempt >= 3) throw e;
      forget(db);
      await new Promise(r => setTimeout(r, 60 * (attempt + 1)));
    }
  }
}

export const uid = () => (crypto.randomUUID ? crypto.randomUUID() : 'id-' + Date.now().toString(36) + Math.random().toString(36).slice(2));

// ---------- Accès bas niveau ----------
export const db = {
  get: (store, id) => tx(store, 'readonly', s => wrap(s.get(id))),
  put: (store, v) => tx(store, 'readwrite', s => wrap(s.put(v))),
  del: (store, id) => tx(store, 'readwrite', s => wrap(s.delete(id))),
  all: (store) => tx(store, 'readonly', s => wrap(s.getAll())),
  keys: (store) => tx(store, 'readonly', s => wrap(s.getAllKeys())),
  byParent: (pid) => tx('items', 'readonly', s => wrap(s.index('parentId').getAll(pid))),
};

// ---------- Suivi des modifications (pour la synchronisation) ----------
let dirtyHook = null;
export function onDirty(fn) { dirtyHook = fn; }
const kick = () => { try { dirtyHook && dirtyHook(); } catch { } };
function mark(item, { meta = true, blob = false } = {}) {
  if (meta) item.dm = true;
  if (blob) item.dBlob = true;
  item.ver = (item.ver || 0) + 1;
}
export async function kvGet(key, def) { const r = await db.get('kv', key); return r ? r.value : def; }
export async function kvSet(key, value) { await db.put('kv', { key, value }); }
async function addTombstone(id, app) {
  if (!id) return;
  const list = await kvGet('sync:del', []);
  list.push({ id, app: !!app });
  await kvSet('sync:del', list);
}

// Réglages partagés entre appareils (les autres restent propres à l'appareil)
export const SYNCED_SETTINGS = new Set(['stamps', 'signatures', 'presets', 'snippets', 'toolStyles', 'favTools', 'prefs', 'bookmarks']);

// ---------- Réglages ----------
export async function getSetting(key, def) { return kvGet(key, def); }
export async function setSetting(key, value) {
  await kvSet(key, value);
  if (SYNCED_SETTINGS.has(key)) {
    const ts = await kvGet('sync:setTs', {});
    ts[key] = Date.now();
    await kvSet('sync:setTs', ts);
    await kvSet('sync:setDirty', true);
    kick();
  }
}

// ---------- Événements ----------
const listeners = new Set();
export function onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }
export function notify(detail) { for (const fn of listeners) try { fn(detail); } catch (e) { console.error(e); } }

// ---------- Types ----------
const EXT_MIME = {
  pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
  heic: 'image/heic', heif: 'image/heif', bmp: 'image/bmp', svg: 'image/svg+xml', tif: 'image/tiff', tiff: 'image/tiff',
  mp4: 'video/mp4', mov: 'video/quicktime', m4v: 'video/x-m4v', webm: 'video/webm',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', aac: 'audio/aac', ogg: 'audio/ogg', flac: 'audio/flac',
  txt: 'text/plain', md: 'text/markdown', csv: 'text/csv', json: 'application/json', xml: 'application/xml', html: 'text/html', htm: 'text/html',
  js: 'text/javascript', css: 'text/css', log: 'text/plain', ini: 'text/plain', rtf: 'application/rtf',
  doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  zip: 'application/zip', dwg: 'application/acad', dxf: 'image/vnd.dxf',
};
export function extOf(name) { const m = /\.([^.\/]+)$/.exec(name || ''); return m ? m[1].toLowerCase() : ''; }
export function mimeFor(name, fallback) { return EXT_MIME[extOf(name)] || fallback || 'application/octet-stream'; }
export function kindOf(item) {
  if (item.kind === 'folder') return 'folder';
  const e = extOf(item.name), m = item.mime || '';
  if (e === 'pdf' || m === 'application/pdf') return 'pdf';
  if (m.startsWith('image/') || ['heic', 'heif'].includes(e)) return 'image';
  if (m.startsWith('video/')) return 'video';
  if (m.startsWith('audio/')) return 'audio';
  if (['doc', 'docx', 'rtf'].includes(e)) return 'word';
  if (['xls', 'xlsx', 'csv'].includes(e)) return 'excel';
  if (e === 'zip') return 'zip';
  if (m.startsWith('text/') || ['json', 'xml', 'md', 'log', 'ini', 'js', 'css'].includes(e)) return 'text';
  return 'file';
}

// ---------- Système de fichiers ----------
export const ROOT = 'root';

export async function getItem(id) { return id === ROOT ? { id: ROOT, kind: 'folder', name: 'Mes fichiers', parentId: null } : db.get('items', id); }
export async function listFolder(pid) { return (await db.byParent(pid)).filter(i => !i.trashed); }
export async function allItems() { return db.all('items'); }

export async function uniqueName(pid, name, exceptId) {
  const siblings = (await db.byParent(pid)).filter(i => !i.trashed && i.id !== exceptId);
  const names = new Set(siblings.map(i => i.name.toLowerCase()));
  if (!names.has(name.toLowerCase())) return name;
  const e = extOf(name);
  const base = e ? name.slice(0, -(e.length + 1)) : name;
  for (let n = 2; ; n++) {
    const cand = e ? `${base} ${n}.${e}` : `${base} ${n}`;
    if (!names.has(cand.toLowerCase())) return cand;
  }
}

export async function createFolder(pid, name = 'Nouveau dossier') {
  const now = Date.now();
  const item = { id: uid(), parentId: pid, kind: 'folder', name: await uniqueName(pid, name), created: now, modified: now, tags: [], favorite: false, trashed: false };
  mark(item);
  await db.put('items', item);
  notify({ type: 'create', item }); kick();
  return item;
}

export async function addFile(pid, blob, name, opts = {}) {
  const now = Date.now();
  name = (name || blob.name || 'Sans titre').replace(/[\\/:*?"<>|]/g, '_');
  const item = {
    id: uid(), parentId: pid, kind: 'file', name: await uniqueName(pid, name),
    mime: blob.type || mimeFor(name), size: blob.size, created: now, modified: opts.modified || now,
    tags: [], favorite: false, trashed: false,
  };
  if (!item.mime || item.mime === 'application/octet-stream') item.mime = mimeFor(name);
  mark(item, { blob: true });
  await db.put('blobs', { id: item.id, blob });
  await db.put('items', item);
  if (!opts.silent) notify({ type: 'create', item });
  kick();
  return item;
}

// Le contenu est chargé depuis Google Drive s'il n'est pas encore sur l'appareil
let remote = null;
export function setRemote(r) { remote = r; }
export async function getLocalBlob(id) { const r = await db.get('blobs', id); return r ? r.blob : null; }
export async function getBlob(id) {
  const local = await getLocalBlob(id);
  if (local || !remote) return local;
  return remote.blob(id);
}
// Blobs annexes de l'éditeur (PDF d'origine, PDF insérés) : envoyés vers le Drive à la prochaine synchronisation
export async function putBlob(id, blob) {
  await db.put('blobs', { id, blob });
  const up = await kvGet('sync:upBlobs', []);
  if (!up.includes(id)) { up.push(id); await kvSet('sync:upBlobs', up); }
  kick();
}
export async function getFile(id) {
  const [item, blob] = await Promise.all([getItem(id), getBlob(id)]);
  if (!item || !blob) return null;
  return new File([blob], item.name, { type: item.mime, lastModified: item.modified });
}

// Lecture-modification-écriture d'un élément dans UNE seule transaction : aucune autre écriture
// (synchronisation, éditeur) ne peut s'intercaler et être écrasée par une copie périmée.
// fn reçoit l'élément à jour et le modifie (sans attendre quoi que ce soit).
export function patchItem(id, fn) {
  return tx('items', 'readwrite', s => new Promise((res, rej) => {
    const r = s.get(id);
    r.onerror = () => rej(r.error);
    r.onsuccess = () => {
      const cur = r.result;
      if (!cur) { res(null); return; }
      const out = fn(cur) || cur;
      const w = s.put(out);
      w.onsuccess = () => res(out); w.onerror = () => rej(w.error);
    };
  }));
}
// Documents ouverts dans l'éditeur : la synchronisation ne doit jamais les remplacer pendant l'édition
export const openDocs = new Set();

export async function replaceBlob(id, blob) {
  await db.put('blobs', { id, blob });
  const item = await patchItem(id, it => {
    it.size = blob.size; it.modified = Date.now();
    delete it.nb;
    mark(it, { blob: true });
  });
  await db.del('thumbs', id);
  notify({ type: 'update', item }); kick();
  return item;
}

export async function updateItem(id, patch) {
  const item = await getItem(id);
  Object.assign(item, patch);
  mark(item);
  await db.put('items', item);
  notify({ type: 'update', item }); kick();
  return item;
}

export async function rename(id, name) {
  const item = await getItem(id);
  name = name.trim().replace(/[\\/:*?"<>|]/g, '_');
  if (!name) return item;
  item.name = await uniqueName(item.parentId, name, id);
  item.modified = Date.now();
  if (item.kind === 'file') item.mime = mimeFor(item.name, item.mime);
  mark(item);
  await db.put('items', item);
  notify({ type: 'update', item }); kick();
  return item;
}

async function isDescendant(id, ancestorId) {
  let cur = await getItem(id);
  while (cur && cur.parentId) {
    if (cur.parentId === ancestorId) return true;
    cur = await getItem(cur.parentId);
  }
  return false;
}

export async function move(ids, targetId) {
  for (const id of ids) {
    if (id === targetId || await isDescendant(targetId, id)) continue;
    const item = await getItem(id);
    if (item.parentId === targetId) continue;
    item.parentId = targetId;
    item.name = await uniqueName(targetId, item.name, id);
    mark(item);
    await db.put('items', item);
  }
  notify({ type: 'move' }); kick();
}

export async function copy(ids, targetId) {
  const out = [];
  for (const id of ids) out.push(await copyOne(id, targetId));
  notify({ type: 'copy' });
  return out;
}
async function copyOne(id, targetId) {
  const item = await getItem(id);
  if (item.kind === 'folder') {
    const f = await createFolder(targetId, item.name);
    for (const ch of await listFolder(id)) await copyOne(ch.id, f.id);
    return f;
  }
  const blob = await getBlob(id);
  if (!blob) throw new Error(`« ${item.name} » n’est pas disponible sur cet appareil`);
  const n = await addFile(targetId, blob, item.name, { silent: true });
  const doc = await getDocState(id);
  if (doc) {
    // l'état d'édition référence ses propres blobs (PDF d'origine, PDF insérés) : on les duplique
    const nd = { ...structuredClone(doc), id: n.id };
    if (doc.mainBlob && doc.mainBlob !== id) {
      const b = await getBlob(doc.mainBlob);
      nd.mainBlob = 'orig:' + n.id;
      if (b) await putBlob(nd.mainBlob, b);
    } else nd.mainBlob = n.id;
    nd.extDocs = {};
    for (const [k, bid] of Object.entries(doc.extDocs || {})) {
      const b = await getBlob(bid);
      nd.extDocs[k] = 'ext:' + uid();
      if (b) await putBlob(nd.extDocs[k], b);
    }
    await setDocState(nd);
  }
  return n;
}

export async function trash(ids) {
  const now = Date.now();
  for (const id of ids) {
    const item = await getItem(id);
    item.trashed = true; item.trashedAt = now;
    mark(item);
    await db.put('items', item);
  }
  notify({ type: 'trash' }); kick();
}
export async function restore(ids) {
  for (const id of ids) {
    const item = await getItem(id);
    item.trashed = false;
    const parent = item.parentId === ROOT ? { trashed: false } : await getItem(item.parentId);
    if (!parent || parent.trashed) item.parentId = ROOT;
    item.name = await uniqueName(item.parentId, item.name, id);
    mark(item);
    await db.put('items', item);
  }
  notify({ type: 'restore' }); kick();
}
// Suppression définitive : sur Google Drive, les fichiers partent dans la corbeille de Drive (récupérables 30 jours)
export async function purge(ids) {
  const blobMap = await kvGet('sync:blobs', {});
  for (const id of ids) {
    const item = await getItem(id);
    if (!item) continue;
    if (item.kind === 'folder') await purge((await db.byParent(id)).map(i => i.id));
    const doc = await db.get('docs', id);
    const extra = [];
    if (doc) {
      if (doc.mainBlob && doc.mainBlob !== id) extra.push(doc.mainBlob);
      extra.push(...Object.values(doc.extDocs || {}));
    }
    // un fichier lié (ouvert depuis Google Drive) est seulement retiré de PDFipad : l'original reste intact dans le Drive
    if (item.driveId && !item.ext) await addTombstone(item.driveId, false);
    if (item.stId) await addTombstone(item.stId, true);
    for (const bid of extra) { await db.del('blobs', bid); if (blobMap[bid]) await addTombstone(blobMap[bid], true); }
    await db.del('items', id); await db.del('blobs', id); await db.del('thumbs', id); await db.del('docs', id);
  }
  notify({ type: 'purge' }); kick();
}
export async function listTrash() { return (await db.all('items')).filter(i => i.trashed); }

export async function pathOf(id) {
  const out = [];
  let cur = await getItem(id);
  while (cur) {
    out.unshift(cur);
    if (!cur.parentId) break;
    cur = await getItem(cur.parentId);
  }
  return out;
}

export async function folderTreeSize(id) {
  let total = 0;
  for (const ch of await listFolder(id)) total += ch.kind === 'folder' ? await folderTreeSize(ch.id) : (ch.size || 0);
  return total;
}

// ---------- Miniatures ----------
export async function getThumb(id) { const r = await db.get('thumbs', id); return r ? r.url : null; }
export async function setThumb(id, url) { await db.put('thumbs', { id, url }); }
export async function clearThumb(id) { await db.del('thumbs', id); }

// ---------- État d'édition des PDF ----------
export async function getDocState(id) {
  const local = await db.get('docs', id);
  if (local || !remote) return local;
  return remote.docState(id);
}
export async function setDocState(state) {
  await db.put('docs', state);
  const item = await db.get('items', state.id);
  if (item) {
    item.dState = true;
    item.sver = (item.sver || 0) + 1;
    await db.put('items', item);
    kick();
  }
}

// ---------- Données d'un ancien stockage (avant la connexion Google) ----------
// Nombre de fichiers (hors dossiers) de l'ancien stockage ; s'il n'y en a aucun, l'ancien stockage est simplement effacé
export async function legacyFileCount() {
  try {
    if (indexedDB.databases) {
      const list = await indexedDB.databases();
      if (!list.some(d => d.name === LEGACY_DB)) return 0;
    }
    const ldb = await openDb(LEGACY_DB);
    const items = await new Promise((res) => {
      try { const r = ldb.transaction('items').objectStore('items').getAll(); r.onsuccess = () => res(r.result); r.onerror = () => res([]); }
      catch { res([]); }
    });
    ldb.close();
    const n = items.filter(i => i.kind === 'file' && !i.trashed).length;
    if (!n) await deleteDatabase(LEGACY_DB);
    return n;
  } catch { return 0; }
}
export function dropLegacy() { return deleteDatabase(LEGACY_DB); }
// Copie l'ancien stockage dans la base du compte, tout étant marqué « à envoyer ».
// Les dossiers de même nom au même endroit sont fusionnés (ex. « Documents », « Plans »).
export async function importLegacy() {
  const ldb = await openDb(LEGACY_DB);
  const read = (store) => new Promise((res, rej) => { const r = ldb.transaction(store).objectStore(store).getAll(); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const [items, blobs, docs, kv] = await Promise.all(['items', 'blobs', 'docs', 'kv'].map(read));
  ldb.close();
  const existing = new Set((await allItems()).map(i => i.id));
  const legacyById = new Map(items.map(i => [i.id, i]));
  const depthOf = (it, g = 0) => { const p = legacyById.get(it.parentId); return !p || g > 64 ? 0 : depthOf(p, g + 1) + 1; };
  items.sort((a, b) => depthOf(a) - depthOf(b));
  const remap = new Map(); // ancien id de dossier -> id retenu
  const imported = new Set();
  for (const it of items) {
    if (existing.has(it.id)) continue;
    it.parentId = remap.get(it.parentId) || it.parentId;
    if (it.kind === 'folder' && !it.trashed) {
      const twin = (await db.byParent(it.parentId)).find(s => s.kind === 'folder' && !s.trashed && s.name.toLowerCase() === it.name.toLowerCase());
      if (twin) { remap.set(it.id, twin.id); continue; }
    }
    delete it.driveId; delete it.nb;
    mark(it, { blob: it.kind === 'file' });
    await db.put('items', it);
    imported.add(it.id);
  }
  for (const b of blobs) {
    const extra = /^(orig|ext):/.test(b.id);
    if (!extra && !imported.has(b.id)) continue;
    await db.put('blobs', b);
    if (extra) {
      const up = await kvGet('sync:upBlobs', []);
      if (!up.includes(b.id)) { up.push(b.id); await kvSet('sync:upBlobs', up); }
    }
  }
  for (const d of docs) {
    if (!imported.has(d.id)) continue;
    await db.put('docs', d);
    const it = await db.get('items', d.id);
    if (it) { it.dState = true; await db.put('items', it); }
  }
  for (const r of kv) {
    if (r.key.startsWith('sync:') || r.key === 'welcomed') continue;
    if ((await db.get('kv', r.key)) == null) await setSetting(r.key, r.value);
  }
  await deleteDatabase(LEGACY_DB);
  notify({ type: 'import' }); kick();
}

// ---------- Utilitaires ----------
export function formatSize(n) {
  if (n == null) return '';
  if (n < 1024) return n + ' o';
  if (n < 1024 * 1024) return (n / 1024).toFixed(n < 10240 ? 1 : 0).replace('.', ',') + ' Ko';
  if (n < 1024 ** 3) return (n / 1024 / 1024).toFixed(1).replace('.', ',') + ' Mo';
  return (n / 1024 ** 3).toFixed(2).replace('.', ',') + ' Go';
}
export function formatDate(t) {
  if (!t) return '';
  const d = new Date(t), now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  return sameDay ? 'Aujourd’hui ' + d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })
    : d.toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' }) + ' ' + d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
}

export async function requestPersistence() {
  try { if (navigator.storage && navigator.storage.persist) return await navigator.storage.persist(); } catch { }
  return false;
}
export async function storageEstimate() {
  try { return await navigator.storage.estimate(); } catch { return null; }
}
