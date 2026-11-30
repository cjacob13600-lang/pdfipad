// Stockage local : IndexedDB.
//  items  : métadonnées fichiers/dossiers { id, parentId, kind, name, mime, size, created, modified, opened, favorite, tags[], trashed, trashedAt }
//  blobs  : contenu binaire { id, blob }
//  thumbs : miniatures { id, url }
//  docs   : état d'édition PDF (annotations, pages, calques) { id, ... }
//  kv     : réglages et bibliothèques { key, value }

const DB_NAME = 'pdfipad';
const DB_VERSION = 1;
let dbp = null;

function open() {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('items')) {
        const s = db.createObjectStore('items', { keyPath: 'id' });
        s.createIndex('parentId', 'parentId');
      }
      for (const n of ['blobs', 'thumbs', 'docs']) if (!db.objectStoreNames.contains(n)) db.createObjectStore(n, { keyPath: 'id' });
      if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv', { keyPath: 'key' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbp;
}

function wrap(req) {
  return new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });
}
async function tx(store, mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    let out;
    Promise.resolve(fn(t.objectStore(store))).then(v => { out = v; }, reject);
    t.oncomplete = () => resolve(out);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

export const uid = () => (crypto.randomUUID ? crypto.randomUUID() : 'id-' + Date.now().toString(36) + Math.random().toString(36).slice(2));

// ---------- Accès bas niveau ----------
export const db = {
  get: (store, id) => tx(store, 'readonly', s => wrap(s.get(id))),
  put: (store, v) => tx(store, 'readwrite', s => wrap(s.put(v))),
  del: (store, id) => tx(store, 'readwrite', s => wrap(s.delete(id))),
  all: (store) => tx(store, 'readonly', s => wrap(s.getAll())),
  byParent: (pid) => tx('items', 'readonly', s => wrap(s.index('parentId').getAll(pid))),
};

// ---------- Réglages ----------
export async function getSetting(key, def) {
  const r = await db.get('kv', key);
  return r ? r.value : def;
}
export async function setSetting(key, value) { await db.put('kv', { key, value }); }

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
  await db.put('items', item);
  notify({ type: 'create', item });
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
  await db.put('blobs', { id: item.id, blob });
  await db.put('items', item);
  if (!opts.silent) notify({ type: 'create', item });
  return item;
}

export async function getBlob(id) { const r = await db.get('blobs', id); return r ? r.blob : null; }
export async function getFile(id) {
  const [item, blob] = await Promise.all([getItem(id), getBlob(id)]);
  if (!item || !blob) return null;
  return new File([blob], item.name, { type: item.mime, lastModified: item.modified });
}

export async function replaceBlob(id, blob) {
  const item = await getItem(id);
  item.size = blob.size; item.modified = Date.now();
  await db.put('blobs', { id, blob });
  await db.put('items', item);
  await db.del('thumbs', id);
  notify({ type: 'update', item });
  return item;
}

export async function updateItem(id, patch) {
  const item = await getItem(id);
  Object.assign(item, patch);
  await db.put('items', item);
  notify({ type: 'update', item });
  return item;
}

export async function rename(id, name) {
  const item = await getItem(id);
  name = name.trim().replace(/[\\/:*?"<>|]/g, '_');
  if (!name) return item;
  item.name = await uniqueName(item.parentId, name, id);
  item.modified = Date.now();
  if (item.kind === 'file') item.mime = mimeFor(item.name, item.mime);
  await db.put('items', item);
  notify({ type: 'update', item });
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
    await db.put('items', item);
  }
  notify({ type: 'move' });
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
  const n = await addFile(targetId, blob, item.name, { silent: true });
  const doc = await db.get('docs', id);
  if (doc) {
    // l'état d'édition référence ses propres blobs (PDF d'origine, PDF insérés) : on les duplique
    const nd = { ...structuredClone(doc), id: n.id };
    if (doc.mainBlob && doc.mainBlob !== id) {
      const b = await getBlob(doc.mainBlob);
      nd.mainBlob = 'orig:' + n.id;
      if (b) await db.put('blobs', { id: nd.mainBlob, blob: b });
    } else nd.mainBlob = n.id;
    nd.extDocs = {};
    for (const [k, bid] of Object.entries(doc.extDocs || {})) {
      const b = await getBlob(bid);
      nd.extDocs[k] = 'ext:' + uid();
      if (b) await db.put('blobs', { id: nd.extDocs[k], blob: b });
    }
    await db.put('docs', nd);
  }
  return n;
}

export async function trash(ids) {
  const now = Date.now();
  for (const id of ids) {
    const item = await getItem(id);
    item.trashed = true; item.trashedAt = now;
    await db.put('items', item);
  }
  notify({ type: 'trash' });
}
export async function restore(ids) {
  for (const id of ids) {
    const item = await getItem(id);
    item.trashed = false;
    const parent = item.parentId === ROOT ? { trashed: false } : await getItem(item.parentId);
    if (!parent || parent.trashed) item.parentId = ROOT;
    item.name = await uniqueName(item.parentId, item.name, id);
    await db.put('items', item);
  }
  notify({ type: 'restore' });
}
export async function purge(ids) {
  for (const id of ids) {
    const item = await getItem(id);
    if (!item) continue;
    if (item.kind === 'folder') await purge((await db.byParent(id)).map(i => i.id));
    const doc = await db.get('docs', id);
    if (doc) {
      if (doc.mainBlob && doc.mainBlob !== id) await db.del('blobs', doc.mainBlob);
      for (const bid of Object.values(doc.extDocs || {})) await db.del('blobs', bid);
    }
    await db.del('items', id); await db.del('blobs', id); await db.del('thumbs', id); await db.del('docs', id);
  }
  notify({ type: 'purge' });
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
export async function getDocState(id) { return db.get('docs', id); }
export async function setDocState(state) { await db.put('docs', state); }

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
