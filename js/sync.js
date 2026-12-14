// Synchronisation avec le Google Drive de l'utilisateur connecté.
//  - Dossier visible « PDFipad » dans Mon Drive : vrais dossiers et fichiers, avec leurs noms.
//  - Dossier caché de l'application (appDataFolder) : annotations modifiables, PDF d'origine, réglages partagés.
// Règles : l'appareil garde une copie locale (travail hors ligne) ; les modifications locales sont envoyées,
// puis celles des autres appareils sont récupérées. Si un même fichier a été modifié des deux côtés,
// la version de l'appareil est gardée en copie « (conflit) ».
import * as S from './store.js';
import * as D from './drive.js';
import { CONFIG } from './config.js';
import { isSignedIn, onAuthChange } from './auth.js';

const listeners = new Set();
export const status = { state: 'idle', msg: '', last: null, pending: 0, progress: '' };
export function onStatus(fn) { listeners.add(fn); fn(status); return () => listeners.delete(fn); }
function setStatus(patch) { Object.assign(status, patch); for (const fn of listeners) try { fn(status); } catch { } }

const raw = {
  put: (it) => S.db.put('items', it),
};
const notice = (msg) => window.dispatchEvent(new CustomEvent('pdfipad:notice', { detail: msg }));

// ---------- Fichiers ouverts depuis Google Drive : suivre les changements de l'original ----------
let lastLinkedCheck = 0;
const warnedConflict = new Set();
// Contenu Drive envoyé par PDFipad (cet appareil ou un autre) : marque laissée dans le fichier, ou empreinte retenue ici
const isOurs = (r, mineList) => !!r.md5Checksum && ((mineList || []).includes(r.md5Checksum) || r.appProperties?.pdfipadMd5 === r.md5Checksum);
async function checkLinked(force) {
  if (!force && Date.now() - lastLinkedCheck < 180_000) return false;
  lastLinkedCheck = Date.now();
  let changed = false;
  const mine = await S.kvGet('sync:mine', {});
  for (const l0 of (await S.allItems()).filter(i => i.ext && i.driveId)) {
    // plan ouvert dans l'éditeur : on ne le remplace jamais sous les doigts (vérifié à la fermeture)
    if (S.openDocs.has(l0.id)) continue;
    let r;
    try { r = await D.get(l0.driveId, 'id,name,md5Checksum,version,trashed,capabilities(canEdit),appProperties'); }
    catch (e) { if (e.auth || e.offline) throw e; r = e.status === 404 ? null : undefined; }
    const l = await S.getItem(l0.id); // relu après l'attente réseau : l'éditeur a pu l'enregistrer entre-temps
    if (!l || S.openDocs.has(l.id)) continue;
    if (r === undefined || (r && r.version === l.rv)) continue;
    if (!r || r.trashed) {
      // supprimé de Drive : le fichier reste dans PDFipad, mais n'est plus lié
      if (!l.ro) { await S.patchItem(l.id, x => { x.ro = true; }); changed = true; notice(`« ${l.name} » a été supprimé de Google Drive : la copie de PDFipad est conservée en lecture seule.`); }
      continue;
    }
    // contenu envoyé par PDFipad lui-même (sur cet appareil) : ce n'est pas une modification faite ailleurs
    const ours = isOurs(r, mine[l.id]);
    if (r.md5Checksum && r.md5Checksum !== l.md5 && ours) {
      await S.patchItem(l.id, x => { x.rv = r.version; x.md5 = r.md5Checksum; x.gname = r.name; x.ro = r.capabilities?.canEdit === false; });
      continue;
    }
    l.ro = r.capabilities?.canEdit === false;
    if (r.md5Checksum && r.md5Checksum !== l.md5) {
      if (l.dBlob) {
        const blob = await S.getLocalBlob(l.id);
        if (blob) { const e = S.extOf(l.name), base = e ? l.name.slice(0, -(e.length + 1)) : l.name; await S.addFile(S.ROOT, blob, `${base} (conflit)${e ? '.' + e : ''}`, { silent: true }); }
        notice(`« ${l.name} » a été modifié dans Google Drive pendant que vous l’annotiez : votre version est gardée en copie « (conflit) » dans Mes fichiers.`);
      }
      // Le contenu a changé ailleurs (nouvel indice…) : il devient la nouvelle base, les annotations modifiables précédentes sont retirées
      await S.db.del('blobs', l.id); await S.db.del('thumbs', l.id); await S.db.del('docs', l.id);
      const tomb = await S.kvGet('sync:del', []);
      if (l.stId) tomb.push({ id: l.stId, app: true });
      await S.kvSet('sync:del', tomb);
      await S.patchItem(l.id, x => { delete x.stId; delete x.stRv; delete x.dBlob; delete x.dState; x.nb = true; });
    }
    const ro = l.ro;
    await S.patchItem(l.id, x => { x.rv = r.version; x.md5 = r.md5Checksum; x.ro = ro; if (!x.dm) x.name = r.name; x.gname = r.name; });
    changed = true;
  }
  return changed;
}

// ---------- Propriétés Drive <-> élément local ----------
function toProps(it) {
  return {
    iid: it.id, pid: it.parentId || S.ROOT, kind: it.kind,
    fav: it.favorite ? '1' : '0', tr: it.trashed ? '1' : '0', ta: it.trashedAt ? String(it.trashedAt) : '',
    tags: (it.tags || []).join(','), cr: String(it.created || ''), mo: String(it.modified || ''), op: String(it.opened || ''),
  };
}
function fromRemote(r, local) {
  const p = r.appProperties || {};
  const kind = p.kind || (r.mimeType === D.FOLDER ? 'folder' : 'file');
  const it = {
    ...(local || {}),
    id: p.iid, parentId: p.pid || S.ROOT, kind, name: r.name,
    created: +p.cr || Date.parse(r.createdTime), modified: +p.mo || Date.parse(r.modifiedTime),
    favorite: p.fav === '1', tags: p.tags ? p.tags.split(',').filter(Boolean) : [], trashed: p.tr === '1',
    driveId: r.id, rv: r.version, md5: r.md5Checksum, dpar: (r.parents || [])[0],
  };
  if (+p.op) it.opened = Math.max(+p.op, local?.opened || 0);
  if (+p.ta) it.trashedAt = +p.ta; else delete it.trashedAt;
  if (kind === 'file') { it.mime = r.mimeType && r.mimeType !== 'application/octet-stream' ? r.mimeType : S.mimeFor(r.name); it.size = +r.size || 0; }
  return it;
}

// ---------- Téléchargement à la demande ----------
async function fetchBlob(id) {
  if (!isSignedIn()) return null;
  let driveId;
  if (/^(orig|ext):/.test(id)) driveId = (await S.kvGet('sync:blobs', {}))[id];
  else { const it = await S.getItem(id); driveId = it?.driveId; }
  if (!driveId) return null;
  const blob = await D.download(driveId);
  await S.db.put('blobs', { id, blob });
  if (!/^(orig|ext):/.test(id)) {
    const it = await S.getItem(id);
    if (it && it.nb) { delete it.nb; await raw.put(it); }
  }
  return blob;
}
async function fetchDocState(id) {
  if (!isSignedIn()) return undefined;
  const it = await S.getItem(id);
  if (!it?.stId) return undefined;
  const blob = await D.download(it.stId);
  const st = JSON.parse(await blob.text());
  st.id = id;
  await S.db.put('docs', st);
  return st;
}
const inflight = new Map();
function once(key, fn) {
  if (!inflight.has(key)) inflight.set(key, fn().finally(() => inflight.delete(key)));
  return inflight.get(key);
}
S.setRemote({
  blob: (id) => once('b:' + id, () => fetchBlob(id).catch(e => { console.warn(e); return null; })),
  docState: (id) => once('s:' + id, () => fetchDocState(id).catch(e => { console.warn(e); return undefined; })),
});

// ---------- Dossier racine ----------
async function ensureRoot(mine) {
  const roots = (mine || []).filter(f => f.appProperties?.pdfipad === 'root' && f.mimeType === D.FOLDER)
    .sort((a, b) => Date.parse(a.createdTime) - Date.parse(b.createdTime));
  if (roots.length) { await S.kvSet('sync:root', roots[0].id); return roots[0].id; }
  const f = await D.createFolder(CONFIG.driveFolderName, undefined, { pdfipad: 'root' });
  await S.kvSet('sync:root', f.id);
  return f.id;
}

function depthMap(items) {
  const byId = new Map(items.map(i => [i.id, i]));
  const memo = new Map();
  const depth = (it, guard = 0) => {
    if (memo.has(it.id)) return memo.get(it.id);
    const p = byId.get(it.parentId);
    const d = (!p || guard > 64) ? 0 : depth(p, guard + 1) + 1;
    memo.set(it.id, d);
    return d;
  };
  for (const it of items) depth(it);
  return memo;
}

// ---------- Réception ----------
async function pull(mine, app) {
  const items = await S.allItems();
  const local = new Map(items.map(i => [i.id, i]));
  // Les fichiers supprimés sur cet appareil mais pas encore côté Drive ne doivent pas réapparaître
  const tomb = new Set((await S.kvGet('sync:del', [])).map(d => d.id));
  const remoteMain = mine.filter(f => f.appProperties?.iid && !tomb.has(f.id));
  app = app.filter(f => !tomb.has(f.id));
  const seen = new Set();
  let changed = false;

  for (const r of remoteMain) {
    const iid = r.appProperties.iid;
    if (seen.has(iid)) continue; // doublon éventuel : on garde le premier
    seen.add(iid);
    const l = local.get(iid);
    if (!l) {
      const it = fromRemote(r, null);
      if (it.kind === 'file') it.nb = true;
      await raw.put(it); local.set(iid, it); changed = true;
      continue;
    }
    if (l.driveId && l.driveId !== r.id) continue;
    if (r.version === l.rv) continue;
    const blobChanged = l.kind === 'file' && r.md5Checksum && r.md5Checksum !== l.md5;
    if (l.dBlob && blobChanged) {
      // Conflit : les deux côtés ont modifié le contenu. On garde la version locale en copie.
      const blob = await S.getLocalBlob(iid);
      if (blob) {
        const e = S.extOf(l.name), base = e ? l.name.slice(0, -(e.length + 1)) : l.name;
        await S.addFile(l.parentId, blob, `${base} (conflit)${e ? '.' + e : ''}`, { silent: true });
      }
    }
    if ((l.dm || l.dBlob) && !blobChanged) {
      // Modifications locales en attente : elles seront envoyées et l'emportent ; on note seulement la version distante
      l.rv = r.version; l.driveId = r.id; l.dpar = (r.parents || [])[0];
      await raw.put(l); continue;
    }
    const it = fromRemote(r, l);
    delete it.dm; delete it.dBlob;
    if (blobChanged) {
      await S.db.del('blobs', iid); await S.db.del('thumbs', iid);
      it.nb = true;
    }
    await raw.put(it); local.set(iid, it); changed = true;
  }

  // Supprimés ailleurs (ou mis à la corbeille de Drive)
  for (const l of items) {
    if (!l.driveId || seen.has(l.id) || l.ext) continue;
    if (l.dm || l.dBlob || l.dState) { delete l.driveId; delete l.rv; delete l.dpar; delete l.stId; l.dm = true; if (l.kind === 'file') l.dBlob = true; await raw.put(l); continue; }
    await S.db.del('items', l.id); await S.db.del('blobs', l.id); await S.db.del('thumbs', l.id); await S.db.del('docs', l.id);
    local.delete(l.id); changed = true;
  }

  // Données cachées : annotations, blobs annexes, réglages
  const blobMap = {};
  const states = new Map();
  let settingsFile = null;
  for (const f of app) {
    const p = f.appProperties || {};
    if (p.role === 'state' && p.of) states.set(p.of, f);
    else if (p.role === 'blob' && p.bid) blobMap[p.bid] = f.id;
    else if (p.role === 'settings') settingsFile = f;
  }
  // blobs locaux pas encore envoyés : on garde leur trace
  const prevMap = await S.kvGet('sync:blobs', {});
  for (const id of await S.kvGet('sync:upBlobs', [])) if (prevMap[id] && !blobMap[id]) blobMap[id] = prevMap[id];
  await S.kvSet('sync:blobs', blobMap);

  // annotations connues, y compris celles de fichiers Drive pas encore ouverts sur cet appareil
  const stateMap = {};
  for (const [of, f] of states) stateMap[of] = { id: f.id, v: f.version };
  await S.kvSet('sync:stateMap', stateMap);

  for (const l of local.values()) {
    const f = states.get(l.id);
    if (f) {
      if (f.version === l.stRv && l.stId === f.id) continue;
      l.stId = f.id;
      if (!l.dState) { l.stRv = f.version; await S.db.del('docs', l.id); changed = true; }
      await raw.put(l);
    } else if (l.stId && !l.dState) {
      delete l.stId; delete l.stRv; await raw.put(l);
      await S.db.del('docs', l.id); changed = true;
    }
  }

  if (settingsFile && settingsFile.version !== await S.kvGet('sync:setRv')) {
    const remoteSet = JSON.parse(await (await D.download(settingsFile.id)).text());
    const ts = await S.kvGet('sync:setTs', {});
    for (const [k, v] of Object.entries(remoteSet)) {
      if (!S.SYNCED_SETTINGS.has(k)) continue;
      if (!ts[k] || v.ts > ts[k]) { await S.kvSet(k, v.v); ts[k] = v.ts; changed = true; }
    }
    await S.kvSet('sync:setTs', ts);
    await S.kvSet('sync:setRv', settingsFile.version);
    await S.kvSet('sync:setId', settingsFile.id);
    if (changed) window.dispatchEvent(new CustomEvent('pdfipad:settings'));
  } else if (settingsFile) await S.kvSet('sync:setId', settingsFile.id);

  return { changed, appFiles: app, remoteMain };
}

// ---------- Envoi ----------
async function push(rootId, ctx) {
  let sent = 0;
  // 1. Suppressions définitives
  const dels = await S.kvGet('sync:del', []);
  for (const d of [...dels]) {
    setStatus({ progress: 'Suppression…' });
    if (d.app) await D.remove(d.id); else await D.trashFile(d.id);
    dels.shift(); await S.kvSet('sync:del', dels); sent++;
  }

  // 2. Dossiers et fichiers (parents d'abord)
  let items = await S.allItems();
  const depth = depthMap(items);
  const todo = items.filter(i => !i.ext && (!i.driveId || i.dm || i.dBlob)).sort((a, b) => depth.get(a.id) - depth.get(b.id));
  setStatus({ pending: todo.length });
  for (const [n, it0] of todo.entries()) {
    const it = await S.getItem(it0.id); // relu : peut avoir changé pendant la synchro
    if (!it) continue;
    const parent = it.parentId === S.ROOT ? null : await S.getItem(it.parentId);
    const parentDrive = parent ? parent.driveId : rootId;
    if (!parentDrive) continue; // parent pas encore créé : au prochain passage
    setStatus({ progress: `Envoi ${n + 1}/${todo.length} : ${it.name}` });
    const meta = { name: it.name, appProperties: toProps(it) };
    const moveOpts = it.driveId && it.dpar && it.dpar !== parentDrive ? { addParents: parentDrive, removeParents: it.dpar } : {};
    let r;
    if (it.kind === 'folder') {
      r = it.driveId ? await D.patch(it.driveId, meta, moveOpts) : await D.createFolder(it.name, [parentDrive], meta.appProperties);
    } else {
      const blob = (!it.driveId || it.dBlob) ? await S.getLocalBlob(it.id) : null;
      if (!it.driveId) {
        if (!blob) continue;
        r = await D.upload({ meta: { ...meta, parents: [parentDrive], mimeType: it.mime }, blob: blob.type ? blob : new Blob([blob], { type: it.mime }) });
      } else if (blob) {
        r = await D.upload({ id: it.driveId, meta, blob: blob.type ? blob : new Blob([blob], { type: it.mime }), ...moveOpts });
      } else {
        r = await D.patch(it.driveId, meta, moveOpts);
      }
    }
    const cur = await S.getItem(it.id) || it;
    cur.driveId = r.id; cur.rv = r.version; cur.md5 = r.md5Checksum || cur.md5; cur.dpar = (r.parents || [])[0] || parentDrive;
    if (cur.ver === it.ver) { delete cur.dm; delete cur.dBlob; }
    await raw.put(cur); sent++;
  }

  // 2 bis. Fichiers ouverts depuis Google Drive : le PDF annoté remplace le contenu du fichier d'origine
  for (const it0 of (await S.allItems()).filter(i => i.ext && (i.dBlob || i.dm))) {
    const it = await S.getItem(it0.id);
    if (!it) continue;
    if (!it.driveId || it.ro) { await S.patchItem(it.id, x => { delete x.dm; delete x.dBlob; }); continue; }
    setStatus({ progress: 'Enregistrement dans Google Drive : ' + it.name });
    try {
      const blob = it.dBlob ? await S.getLocalBlob(it.id) : null;
      if (!blob && it.name === it.gname) { await S.patchItem(it.id, x => { if (x.ver === it.ver) delete x.dm; }); continue; }
      const mine = await S.kvGet('sync:mine', {});
      if (blob) {
        // Le fichier a-t-il été changé dans Drive par quelqu'un d'autre depuis notre dernier envoi ?
        // Dans ce cas on n'écrase pas sa version : la vérification des fichiers liés s'en charge (copie « (conflit) »),
        // à la fermeture du plan s'il est ouvert.
        const remote = await D.get(it.driveId, 'version,md5Checksum,appProperties,lastModifyingUser(me)');
        const byUs = isOurs(remote, mine[it.id]) || remote.lastModifyingUser?.me === true;
        if (remote.md5Checksum && remote.md5Checksum !== it.md5 && !byUs) {
          lastLinkedCheck = 0;
          if (!warnedConflict.has(it.id)) { warnedConflict.add(it.id); notice(`« ${it.name} » a été modifié dans Google Drive par ailleurs : vos annotations ne l'écraseront pas. Fermez le plan pour les garder en copie « (conflit) » et récupérer la nouvelle version.`); }
          continue;
        }
      }
      let r = blob ? await D.upload({ id: it.driveId, meta: { name: it.name }, blob: blob.type ? blob : new Blob([blob], { type: it.mime }) })
        : await D.patch(it.driveId, { name: it.name });
      // version et empreinte indispensables : sans elles, notre propre envoi serait pris pour une modification
      // faite ailleurs (et le plan partirait en copie « (conflit) ») à la vérification suivante
      if (!r || !r.version || (blob && !r.md5Checksum)) r = { ...r, ...(await D.get(it.driveId, 'id,name,version,md5Checksum')) };
      // on retient les empreintes de nos propres envois : ici, et dans le fichier Drive lui-même (reconnu sur tous les appareils)
      if (r.md5Checksum) {
        const m = await S.kvGet('sync:mine', {}); m[it.id] = [...(m[it.id] || []).filter(x => x !== r.md5Checksum), r.md5Checksum].slice(-20); await S.kvSet('sync:mine', m);
        if (blob) { try { const p = await D.patch(it.driveId, { appProperties: { pdfipadMd5: r.md5Checksum } }); if (p?.version) r.version = p.version; } catch (e) { if (e.auth || e.offline) throw e; } }
      }
      await S.patchItem(it.id, cur => {
        cur.rv = r.version; cur.md5 = r.md5Checksum || cur.md5; cur.gname = r.name || it.name;
        if (cur.ver === it.ver) { delete cur.dm; delete cur.dBlob; }
      });
      sent++;
    } catch (e) {
      if (e.status !== 403 && e.status !== 404) throw e;
      // lecture seule ou fichier supprimé : les annotations restent dans PDFipad
      const cur = await S.patchItem(it.id, x => { x.ro = true; delete x.dm; delete x.dBlob; }) || it;
      S.notify({ type: 'update', item: cur });
      notice(`« ${it.name} » est en lecture seule dans Google Drive : les annotations restent dans PDFipad. Utilisez « Dupliquer » pour en garder une copie modifiable.`);
    }
  }

  // 3. Annotations (état d'édition)
  items = await S.allItems();
  for (const it of items.filter(i => i.dState && (i.driveId || i.ext))) {
    const doc = await S.db.get('docs', it.id);
    if (!doc) { delete it.dState; await raw.put(it); continue; }
    setStatus({ progress: 'Annotations : ' + it.name });
    const blob = new Blob([JSON.stringify(doc)], { type: 'application/json' });
    const meta = { name: `annotations-${it.id}.json`, appProperties: { role: 'state', of: it.id } };
    const r = it.stId ? await D.upload({ id: it.stId, meta, blob }).catch(e => { if (e.status === 404) return null; throw e; }) : null;
    const res = r || await D.upload({ meta: { ...meta, parents: ['appDataFolder'] }, blob });
    const cur = await S.getItem(it.id);
    if (!cur) continue;
    cur.stId = res.id; cur.stRv = res.version;
    if (cur.sver === it.sver) delete cur.dState;
    await raw.put(cur); sent++;
  }

  // 4. PDF d'origine et PDF insérés
  const up = await S.kvGet('sync:upBlobs', []);
  const map = await S.kvGet('sync:blobs', {});
  for (const bid of [...up]) {
    const blob = await S.getLocalBlob(bid);
    if (blob && !map[bid]) {
      setStatus({ progress: 'Données d’édition…' });
      const r = await D.upload({ meta: { name: 'blob-' + bid.replace(/[^\w-]/g, '_'), parents: ['appDataFolder'], appProperties: { role: 'blob', bid } }, blob: blob.type ? blob : new Blob([blob], { type: 'application/pdf' }) });
      map[bid] = r.id; await S.kvSet('sync:blobs', map); sent++;
    }
    const cur = await S.kvGet('sync:upBlobs', []);
    cur.splice(cur.indexOf(bid), 1); await S.kvSet('sync:upBlobs', cur);
  }

  // 5. Réglages partagés (tampons, signatures, styles…)
  if (await S.kvGet('sync:setDirty', false)) {
    const ts = await S.kvGet('sync:setTs', {});
    const out = {};
    for (const k of S.SYNCED_SETTINGS) { const v = await S.kvGet(k); if (v !== undefined) out[k] = { v, ts: ts[k] || 0 }; }
    const blob = new Blob([JSON.stringify(out)], { type: 'application/json' });
    const id = await S.kvGet('sync:setId');
    const meta = { name: 'reglages.json', appProperties: { role: 'settings' } };
    const r = id ? await D.upload({ id, meta, blob }).catch(e => { if (e.status === 404) return null; throw e; }) : null;
    const res = r || await D.upload({ meta: { ...meta, parents: ['appDataFolder'] }, blob });
    await S.kvSet('sync:setId', res.id); await S.kvSet('sync:setRv', res.version);
    await S.kvSet('sync:setDirty', false); sent++;
  }

  // 6. Ménage : données cachées dont le fichier n'existe plus nulle part
  const liveIds = new Set((await S.allItems()).map(i => i.id));
  for (const f of ctx.appFiles) {
    const p = f.appProperties || {};
    if (p.role === 'state' && !liveIds.has(p.of) && !ctx.remoteMain.some(r => r.appProperties.iid === p.of)) await D.remove(f.id);
  }
  return sent;
}

// ---------- Préchargement pour le travail hors ligne ----------
async function prefetch() {
  if (!(await S.kvGet('sync:prefetch', true))) return;
  const items = (await S.allItems()).filter(i => i.kind === 'file' && i.nb && !i.trashed && i.driveId);
  // Une erreur sur un fichier (supprimé entre-temps, etc.) n'arrête pas les autres ; seule la perte de connexion arrête tout.
  const tryIt = async (fn) => { try { await fn(); } catch (e) { if (e.auth || e.offline) throw e; console.warn('Préchargement', e); } };
  for (const [n, it] of items.entries()) {
    if (!isSignedIn()) return;
    setStatus({ progress: `Téléchargement ${n + 1}/${items.length} : ${it.name}` });
    await tryIt(async () => { await fetchBlob(it.id); S.notify({ type: 'update', item: it }); });
  }
  for (const it of (await S.allItems()).filter(i => i.stId && !i.trashed)) {
    if (!(await S.db.get('docs', it.id))) {
      await tryIt(async () => {
        const st = await fetchDocState(it.id);
        for (const bid of [st?.mainBlob, ...Object.values(st?.extDocs || {})]) {
          if (bid && bid !== it.id && !(await S.getLocalBlob(bid))) await tryIt(() => fetchBlob(bid));
        }
      });
    }
  }
}

// ---------- Orchestration ----------
let running = null, again = false, forceLinked = false;
// Plan lié refermé : on vérifie tout de suite s'il a changé dans Drive pendant qu'il était ouvert
export function checkLinkedSoon() { lastLinkedCheck = 0; return syncNow(); }
export function syncNow({ full = false } = {}) {
  if (full) forceLinked = true;
  if (running) { again = true; return running; }
  running = (async () => {
    do {
      again = false;
      await runOnce();
    } while (again);
  })().finally(() => { running = null; });
  return running;
}

async function runOnce() {
  if (!isSignedIn()) { setStatus({ state: 'auth', msg: 'Connexion nécessaire pour synchroniser', progress: '' }); return; }
  if (!navigator.onLine) { setStatus({ state: 'offline', msg: 'Hors ligne : les modifications seront envoyées plus tard', progress: '' }); return; }
  setStatus({ state: 'syncing', msg: 'Synchronisation…', progress: '' });
  try {
    const [mine, app] = await Promise.all([D.listAll('drive'), D.listAll('appDataFolder')]);
    const rootId = await ensureRoot(mine);
    const ctx = await pull(mine, app);
    if (await checkLinked(forceLinked)) ctx.changed = true;
    forceLinked = false;
    if (ctx.changed) S.notify({ type: 'sync' });
    const sent = await push(rootId, ctx);
    if (sent) S.notify({ type: 'sync' });
    await firstRunFolders();
    await prefetch();
    setStatus({ state: 'ok', msg: 'À jour', last: Date.now(), progress: '', pending: 0 });
  } catch (e) {
    console.warn('Synchro', e);
    if (e.auth) setStatus({ state: 'auth', msg: 'Reconnectez-vous pour synchroniser', progress: '' });
    else if (e.offline) setStatus({ state: 'offline', msg: 'Hors ligne : les modifications seront envoyées plus tard', progress: '' });
    else setStatus({ state: 'error', msg: e.message, progress: '' });
  }
}

// Dossiers de départ, créés une seule fois par compte (pas par appareil)
async function firstRunFolders() {
  if (await S.kvGet('welcomed', false)) return;
  if (!(await S.allItems()).length) {
    await S.createFolder(S.ROOT, 'Documents');
    await S.createFolder(S.ROOT, 'Plans');
  }
  await S.kvSet('welcomed', true);
}

export async function pendingCount() {
  const items = await S.allItems();
  return items.filter(i => !i.driveId || i.dm || i.dBlob || i.dState).length
    + (await S.kvGet('sync:del', [])).length + (await S.kvGet('sync:upBlobs', [])).length
    + ((await S.kvGet('sync:setDirty', false)) ? 1 : 0);
}

let timer = null;
const soon = () => { clearTimeout(timer); timer = setTimeout(syncNow, 3000); };
export function start() {
  S.onDirty(soon);
  onAuthChange((ok) => { if (ok) syncNow(); else setStatus({ state: 'auth', msg: 'Reconnectez-vous pour synchroniser' }); });
  window.addEventListener('online', () => syncNow());
  window.addEventListener('offline', () => setStatus({ state: 'offline', msg: 'Hors ligne : les modifications seront envoyées plus tard' }));
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') syncNow(); });
  setInterval(() => { if (document.visibilityState === 'visible') syncNow(); }, 60_000);
  syncNow();
}
