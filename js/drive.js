// Accès à l'API Google Drive v3 (REST, sans bibliothèque).
import { accessToken, expire } from './auth.js';

const API = 'https://www.googleapis.com/drive/v3';
const UP = 'https://www.googleapis.com/upload/drive/v3';
export const FOLDER = 'application/vnd.google-apps.folder';
export const FIELDS = 'id,name,mimeType,parents,version,md5Checksum,size,createdTime,modifiedTime,appProperties';

export class AuthError extends Error { constructor() { super('Connexion Google expirée'); this.auth = true; } }
export class OfflineError extends Error { constructor() { super('Pas de connexion Internet'); this.offline = true; } }

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function call(method, url, { json, body, headers = {}, raw = false, auth = true } = {}) {
  for (let attempt = 0; ; attempt++) {
    const h = { ...headers };
    if (auth) {
      const t = accessToken();
      if (!t) throw new AuthError();
      h.Authorization = 'Bearer ' + t;
    }
    if (json !== undefined) h['Content-Type'] = 'application/json; charset=UTF-8';
    let r;
    try {
      r = await fetch(url, { method, headers: h, body: json !== undefined ? JSON.stringify(json) : body, cache: 'no-store' });
    } catch (e) {
      if (!navigator.onLine) throw new OfflineError();
      if (attempt < 3) { await sleep(800 * 2 ** attempt); continue; }
      throw new OfflineError();
    }
    if (r.status === 401) { expire(); throw new AuthError(); }
    if ((r.status === 429 || r.status >= 500 || (r.status === 403 && /rate|quota/i.test(r.statusText))) && attempt < 4) {
      await sleep(1000 * 2 ** attempt + Math.random() * 500); continue;
    }
    if (!r.ok) {
      let msg = r.status + ' ' + r.statusText;
      try { const j = await r.json(); msg = j.error?.message || msg; } catch { }
      const e = new Error('Google Drive : ' + msg); e.status = r.status; throw e;
    }
    if (raw) return r;
    if (r.status === 204) return null;
    const txt = await r.text();
    return txt ? JSON.parse(txt) : null;
  }
}

const qs = (o) => new URLSearchParams(Object.entries(o).filter(([, v]) => v != null && v !== '')).toString();

export async function about() {
  const r = await call('GET', `${API}/about?fields=user(displayName,emailAddress,permissionId)`);
  return r.user;
}

// Liste complète des fichiers de la bibliothèque PDFipad (space : 'drive' ou 'appDataFolder').
// Le filtre sur les propriétés est indispensable quand l'accès à tout le Drive est accordé.
const LIB_Q = "trashed=false and (appProperties has { key='kind' and value='file' } or appProperties has { key='kind' and value='folder' } or appProperties has { key='pdfipad' and value='root' })";
export async function listAll(space = 'drive') {
  const out = [];
  let pageToken = '';
  do {
    const r = await call('GET', `${API}/files?` + qs({
      q: space === 'drive' ? LIB_Q : 'trashed=false', spaces: space, pageSize: 1000, pageToken,
      fields: `nextPageToken,files(${FIELDS})`,
    }));
    out.push(...(r.files || []));
    pageToken = r.nextPageToken || '';
  } while (pageToken);
  return out;
}

// Explorateur : liste libre (requête Drive), y compris Drives partagés
export async function query(q, { fields, driveId, orderBy = 'folder,name_natural', max = 2000 } = {}) {
  const out = [];
  let pageToken = '';
  do {
    const r = await call('GET', `${API}/files?` + qs({
      q, pageSize: 1000, pageToken, orderBy, fields: `nextPageToken,files(${fields})`,
      supportsAllDrives: 'true', includeItemsFromAllDrives: 'true',
      corpora: driveId ? 'drive' : '', driveId,
    }));
    out.push(...(r.files || []));
    pageToken = r.nextPageToken || '';
  } while (pageToken && out.length < max);
  return out;
}
export async function sharedDrives() {
  try { return (await call('GET', `${API}/drives?pageSize=100&fields=drives(id,name)`)).drives || []; }
  catch { return []; }
}
export function get(id, fields = FIELDS) {
  return call('GET', `${API}/files/${id}?` + qs({ fields, supportsAllDrives: 'true' }));
}
// Documents Google (Docs, Sheets, Slides…) : exportés en PDF
export async function exportPdf(id) {
  const r = await call('GET', `${API}/files/${id}/export?mimeType=application/pdf`, { raw: true });
  return new Blob([await r.arrayBuffer()], { type: 'application/pdf' });
}

export function createFolder(name, parents, appProperties) {
  return call('POST', `${API}/files?fields=${FIELDS}`, { json: { name, mimeType: FOLDER, parents, appProperties } });
}

// Métadonnées seules (nom, propriétés, déplacement)
export function patch(id, meta, { addParents, removeParents } = {}) {
  return call('PATCH', `${API}/files/${id}?` + qs({ fields: FIELDS, addParents, removeParents }), { json: meta });
}

// Envoi d'un contenu (création si pas d'id), en mode « reprenable » : pas de limite de taille pratique
export async function upload({ id, meta, blob, addParents, removeParents }) {
  const type = blob.type || 'application/octet-stream';
  const init = await call(id ? 'PATCH' : 'POST', `${UP}/files${id ? '/' + id : ''}?` + qs({ uploadType: 'resumable', fields: FIELDS, addParents, removeParents, supportsAllDrives: 'true' }), {
    json: meta, headers: { 'X-Upload-Content-Type': type }, raw: true,
  });
  const loc = init.headers.get('Location');
  if (!loc) throw new Error('Google Drive : adresse d’envoi manquante');
  return call('PUT', loc, { body: blob, headers: { 'Content-Type': type } });
}

export async function download(id) {
  const r = await call('GET', `${API}/files/${id}?alt=media&supportsAllDrives=true`, { raw: true });
  return r.blob();
}

export async function trashFile(id) {
  try { return await call('PATCH', `${API}/files/${id}`, { json: { trashed: true } }); }
  catch (e) { if (e.status === 404) return null; throw e; }
}
export async function remove(id) {
  try { return await call('DELETE', `${API}/files/${id}`); }
  catch (e) { if (e.status === 404) return null; throw e; }
}
