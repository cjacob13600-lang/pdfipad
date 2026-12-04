// Connexion « Google Drive » : parcourir tout le Drive de l'utilisateur, ouvrir un fichier pour l'annoter,
// et réenregistrer le résultat dans le fichier d'origine (Drive garde l'historique des versions).
// Les fichiers ouverts deviennent des éléments locaux « liés » (ext) : id « gd-<id Drive> », hors du dossier PDFipad.
import * as S from './store.js';
import * as D from './drive.js';
import * as A from './auth.js';

export const FULL_SCOPE = 'https://www.googleapis.com/auth/drive';
export const LINKED = 'gdrive'; // parentId des fichiers liés
export const hasAccess = () => A.hasScope(FULL_SCOPE);
export const requestAccess = () => A.signIn({ extra: [FULL_SCOPE] });

const GFIELDS = 'id,name,mimeType,size,modifiedTime,capabilities(canEdit),shortcutDetails(targetId,targetMimeType),appProperties';
const GAPPS = 'application/vnd.google-apps.';
const esc = (s) => String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'");

// Fichier Drive -> pseudo-élément affichable par le gestionnaire
async function toItems(files) {
  const all = await S.allItems();
  const linked = new Map(all.filter(i => i.ext && i.driveId).map(i => [i.driveId, i]));
  const out = [];
  for (const f of files) {
    let id = f.id, mime = f.mimeType;
    if (mime === GAPPS + 'shortcut') {
      if (!f.shortcutDetails) continue;
      id = f.shortcutDetails.targetId; mime = f.shortcutDetails.targetMimeType;
    }
    const folder = mime === D.FOLDER;
    if (!folder && mime.startsWith(GAPPS) && !/document|spreadsheet|presentation|drawing/.test(mime)) continue; // formulaires, cartes… non exportables
    const gdoc = !folder && mime.startsWith(GAPPS);
    const name = gdoc ? f.name + '.pdf' : f.name;
    out.push({
      id: 'g:' + id, gid: id, remote: true, kind: folder ? 'folder' : 'file', name,
      mime: gdoc ? 'application/pdf' : (mime || S.mimeFor(name)), size: +f.size || 0, modified: Date.parse(f.modifiedTime) || 0,
      canEdit: !gdoc && f.capabilities?.canEdit !== false, gdoc, iid: f.appProperties?.iid,
      linkedId: linked.get(id)?.id, tags: [], favorite: false,
    });
  }
  return out;
}

// Points d'entrée : Mon Drive, Partagé avec moi, Drives partagés
export async function places() {
  const out = [
    { id: 'g:root', gid: 'root', remote: true, kind: 'folder', name: 'Mon Drive', place: { type: 'folder', id: 'root' } },
    { id: 'g:shared', remote: true, kind: 'folder', name: 'Partagé avec moi', place: { type: 'shared' } },
  ];
  for (const d of await D.sharedDrives()) out.push({ id: 'g:d:' + d.id, gid: d.id, remote: true, kind: 'folder', name: d.name, place: { type: 'drive', id: d.id } });
  return out;
}

export async function list(place) {
  let files;
  if (place.type === 'shared') files = await D.query('sharedWithMe=true and trashed=false', { fields: GFIELDS });
  else if (place.type === 'drive') files = await D.query(`'${esc(place.id)}' in parents and trashed=false`, { fields: GFIELDS, driveId: place.id });
  else files = await D.query(`'${esc(place.id)}' in parents and trashed=false`, { fields: GFIELDS });
  return toItems(files);
}
export async function search(text) {
  const files = await D.query(`name contains '${esc(text)}' and trashed=false`, { fields: GFIELDS, orderBy: 'folder,modifiedTime desc', max: 300 });
  return toItems(files);
}

// Ouvre un fichier Drive : renvoie l'élément local à ouvrir dans l'éditeur ou la visionneuse
export async function open(p) {
  if (p.iid) { const own = await S.getItem(p.iid); if (own) return own; } // fichier de la bibliothèque PDFipad
  const id = 'gd-' + p.gid;
  const known = await S.getItem(id);
  if (known) { if (known.trashed) { known.trashed = false; await S.db.put('items', known); } return known; }
  const now = Date.now();
  let blob, meta = null;
  if (p.gdoc) blob = await D.exportPdf(p.gid);
  else {
    meta = await D.get(p.gid, 'id,name,md5Checksum,version,mimeType,capabilities(canEdit)');
    blob = await D.download(p.gid);
  }
  const stMap = await S.kvGet('sync:stateMap', {});
  const it = {
    id, parentId: LINKED, kind: 'file', ext: true, ro: p.gdoc || meta?.capabilities?.canEdit === false,
    driveId: p.gdoc ? null : p.gid, gdoc: !!p.gdoc, gname: meta?.name,
    name: p.name, mime: p.mime || blob.type, size: blob.size, created: now, modified: p.modified || now, opened: now,
    tags: [], favorite: false, trashed: false, md5: meta?.md5Checksum, rv: meta?.version, ver: 0,
  };
  if (stMap[id]) { it.stId = stMap[id].id; it.stRv = stMap[id].v; }
  await S.db.put('blobs', { id, blob: blob.type ? blob : new Blob([blob], { type: it.mime }) });
  await S.db.put('items', it);
  S.notify({ type: 'create', item: it });
  return it;
}

// Envoie des fichiers de l'appareil dans un dossier du Drive
export async function uploadTo(place, files, onProgress) {
  const parent = place.type === 'drive' ? place.id : place.id || 'root';
  let n = 0;
  for (const f of files) {
    onProgress && onProgress(++n, files.length, f.name);
    await D.upload({ meta: { name: f.name, parents: [parent], mimeType: f.type || S.mimeFor(f.name) }, blob: f });
  }
}
