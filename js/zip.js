// Archives ZIP : compression d'éléments (dossiers récursifs), extraction, Blob pour la sauvegarde.
import { ROOT, addFile, getBlob, getItem, listFolder, createFolder, purge, mimeFor, extOf, notify } from './store.js';
import { busy, loadScript } from './ui.js';

// Formats déjà compressés : stockés tels quels (plus rapide, même taille).
const STORED_EXT = new Set([
  'jpg', 'jpeg', 'png', 'gif', 'webp', 'heic', 'heif', 'mp4', 'mov', 'm4v', 'webm', 'mp3', 'm4a', 'aac', 'ogg', 'flac',
  'zip', 'docx', 'xlsx', 'pptx', 'gz', '7z', 'rar',
]);

async function ensureJSZip() {
  if (!window.JSZip) await loadScript('vendor/jszip.min.js');
  if (!window.JSZip) throw new Error('bibliothèque ZIP indisponible');
  return window.JSZip;
}

function baseName(name) {
  const e = extOf(name);
  const b = e ? name.slice(0, -(e.length + 1)) : name;
  return b || name;
}
function safeSeg(name) {
  const s = String(name || '').replace(/[\\/]/g, '_').trim();
  return s || 'Sans titre';
}
function uniqueEntryName(used, name) {
  let cand = name, n = 2;
  const e = extOf(name), b = e ? name.slice(0, -(e.length + 1)) : name;
  while (used.has(cand.toLowerCase())) cand = e && b ? `${b} ${n++}.${e}` : `${name} ${n++}`;
  used.add(cand.toLowerCase());
  return cand;
}

// ---------- Construction de l'archive ----------
async function walk(item, path, out) {
  if (item.kind === 'folder') {
    out.push({ path, item, dir: true });
    const kids = (await listFolder(item.id)).sort((a, b) => a.name.localeCompare(b.name, 'fr'));
    const used = new Set();
    for (const k of kids) await walk(k, `${path}/${uniqueEntryName(used, safeSeg(k.name))}`, out);
  } else {
    out.push({ path, item, dir: false });
  }
}
async function collectEntries(ids) {
  const out = [], used = new Set();
  for (const id of ids) {
    const it = await getItem(id);
    if (!it) continue;
    await walk(it, uniqueEntryName(used, safeSeg(it.name)), out);
  }
  return out;
}

// onProgress({ phase: 'read', done, total }) puis onProgress({ phase: 'zip', percent })
async function buildZip(ids, onProgress) {
  const JSZip = await ensureJSZip();
  const entries = await collectEntries((ids || []).filter(Boolean));
  if (!entries.length) throw new Error('aucun élément à compresser');
  const zip = new JSZip();
  let i = 0;
  for (const e of entries) {
    const t = e.item.modified || e.item.created;
    const date = t ? new Date(t) : new Date();
    if (e.dir) zip.folder(e.path);
    else {
      const blob = await getBlob(e.item.id);
      if (blob) zip.file(e.path, blob, { binary: true, date, compression: STORED_EXT.has(extOf(e.item.name)) ? 'STORE' : 'DEFLATE' });
    }
    if (onProgress) onProgress({ phase: 'read', done: ++i, total: entries.length });
  }
  return zip.generateAsync(
    { type: 'blob', mimeType: 'application/zip', compression: 'DEFLATE', compressionOptions: { level: 6 } },
    meta => { if (onProgress) onProgress({ phase: 'zip', percent: meta.percent }); },
  );
}

function progressText(p) {
  return p.phase === 'read' ? `Lecture des fichiers… ${p.done}/${p.total}` : `Compression… ${Math.round(p.percent)} %`;
}

export async function compressItems(ids, parentId, name) {
  ids = (ids || []).filter(Boolean);
  if (!ids.length) throw new Error('aucun élément à compresser');
  const b = busy('Préparation de l’archive…');
  try {
    if (!name) {
      if (ids.length === 1) {
        const it = await getItem(ids[0]);
        name = it ? (it.kind === 'folder' ? it.name : baseName(it.name)) : 'Archive';
      } else name = 'Archive';
    }
    name = String(name).trim() || 'Archive';
    if (extOf(name) !== 'zip') name += '.zip';
    const blob = await buildZip(ids, p => b.set(progressText(p)));
    b.set('Enregistrement…');
    return await addFile(parentId || ROOT, blob, name);
  } finally {
    b.close();
  }
}

// Sans onProgress, affiche sa propre fenêtre de progression.
export async function zipBlobOf(ids, { onProgress } = {}) {
  if (onProgress) return buildZip(ids, onProgress);
  const b = busy('Préparation de l’archive…');
  try {
    return await buildZip(ids, p => b.set(progressText(p)));
  } finally {
    b.close();
  }
}

// ---------- Extraction ----------
// Noms de fichiers sans drapeau UTF-8 : UTF-8 si valide, sinon page de code DOS 850 (zip de l'Explorateur Windows).
const CP850 = 'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜø£Ø×ƒáíóúñÑªº¿®¬½¼¡«»░▒▓│┤ÁÂÀ©╣║╗╝¢¥┐└┴┬├─┼ãÃ╚╔╩╦╠═╬¤ðÐÊËÈıÍÎÏ┘┌█▄¦Ì▀ÓßÔÒõÕµþÞÚÛÙýÝ¯´­±‗¾¶§÷¸°¨·¹³²■ ';
function decodeFileName(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(u8); } catch { /* repli DOS */ }
  let s = '';
  for (const c of u8) s += c < 128 ? String.fromCharCode(c) : CP850[c - 128];
  return s;
}

// Découpe un chemin d'archive en segments sûrs ; null si l'entrée doit être ignorée.
function cleanPath(name) {
  const segs = String(name || '').replace(/\\/g, '/').split('/')
    .filter(s => s && s !== '.' && s !== '..')
    .map(s => s.replace(/[:*?"<>|]/g, '_'));
  if (!segs.length) return null;
  if (segs.some(s => s === '__MACOSX')) return null;
  const last = segs[segs.length - 1];
  if (last === '.DS_Store' || last.startsWith('._')) return null;
  return segs;
}

export async function extractZip(id, parentId) {
  const it = await getItem(id);
  if (!it) throw new Error('archive introuvable');
  const blob = await getBlob(id);
  if (!blob) throw new Error('contenu de l’archive introuvable');
  const target = parentId || it.parentId || ROOT;
  const b = busy('Ouverture de l’archive…');
  let folder = null;
  try {
    const JSZip = await ensureJSZip();
    let zip;
    try {
      zip = await JSZip.loadAsync(blob, { decodeFileName });
    } catch (e) {
      throw new Error(/encrypt/i.test(String(e && e.message))
        ? 'cette archive est protégée par mot de passe et ne peut pas être ouverte ici'
        : 'archive illisible ou endommagée');
    }

    let entries = [];
    zip.forEach((_rel, f) => {
      const segs = cleanPath(f.name);
      if (segs) entries.push({ segs, f });
    });

    // « Photos.zip » contenant un unique dossier « Photos/ » : on évite Photos/Photos/…
    const base = baseName(it.name);
    const tops = new Set(entries.map(e => e.segs[0].toLowerCase()));
    if (tops.size === 1 && tops.has(base.toLowerCase()) && entries.every(e => e.segs.length > 1 || e.f.dir)) {
      entries = entries.map(e => ({ segs: e.segs.slice(1), f: e.f })).filter(e => e.segs.length);
    }
    entries.sort((a, c) => a.segs.join('/').localeCompare(c.segs.join('/')));

    folder = await createFolder(target, base);
    const dirIds = new Map([['', folder.id]]);
    async function ensureDir(segs) {
      let key = '', pid = folder.id;
      for (const s of segs) {
        key = key ? `${key}/${s}` : s;
        let fid = dirIds.get(key);
        if (!fid) { fid = (await createFolder(pid, s)).id; dirIds.set(key, fid); }
        pid = fid;
      }
      return pid;
    }

    const total = entries.length;
    let i = 0;
    for (const { segs, f } of entries) {
      i++;
      if (f.dir) { await ensureDir(segs); continue; }
      b.set(`Extraction… ${i}/${total}`);
      const pid = await ensureDir(segs.slice(0, -1));
      const name = segs[segs.length - 1];
      const data = await f.async('blob');
      const fileBlob = new Blob([data], { type: mimeFor(name) });
      const t = f.date instanceof Date ? f.date.getTime() : NaN;
      await addFile(pid, fileBlob, name, { silent: true, modified: Number.isFinite(t) ? t : undefined });
    }
    notify({ type: 'create', item: folder });
    return folder;
  } catch (e) {
    if (folder) { try { await purge([folder.id]); } catch { /* rien */ } }
    throw e;
  } finally {
    b.close();
  }
}
