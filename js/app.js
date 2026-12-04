// Application : barre latérale + gestionnaire de fichiers.
import { icon } from './icons.js';
import * as S from './store.js';
import { $, $$, h, esc, toast, busy, modal, confirmDlg, promptDlg, menu, pickFolder, pickDeviceFiles, shareFiles, downloadBlob, debounce, segmented, localStorageGet, localStorageSet } from './ui.js';
import { pdfThumb } from './pdfcore.js';

const TAGS = [
  { c: '#e53935', n: 'Rouge' }, { c: '#fb8c00', n: 'Orange' }, { c: '#fdd835', n: 'Jaune' }, { c: '#43a047', n: 'Vert' },
  { c: '#1e88e5', n: 'Bleu' }, { c: '#8e24aa', n: 'Violet' }, { c: '#8e8e93', n: 'Gris' },
];
const TYPE_LABEL = { pdf: 'PDF', word: 'DOC', excel: 'XLS', zip: 'ZIP', video: 'VIDÉO', audio: 'AUDIO', text: 'TXT', image: '' };

const state = {
  view: 'folder',          // folder | recents | favorites | tag | trash
  folderId: S.ROOT,
  tag: null,
  query: '',
  layout: localStorageGet('layout') || 'grid',
  sort: JSON.parse(localStorageGet('sort') || '{"by":"name","dir":1}'),
  selecting: false,
  selected: new Set(),
  items: [],
  gpath: [],               // connexion Google Drive : chemin parcouru [{ name, place }]
  gstate: '',              // '' | 'need' (autorisation à donner) | 'error'
  gerror: '',
};
let G = null; // module gdrive.js, chargé à la demande
const gdrive = async () => (G ||= await import('./gdrive.js'));

// ---------- Squelette ----------
const app = $('#app');
app.innerHTML = `
  <aside class="sidebar" id="sidebar">
    <div class="sb-head"><div class="sb-logo">${icon('pdf', 22)}</div><div class="sb-title">PDFipad</div></div>
    <div class="sb-scroll" id="sbScroll"></div>
    <div class="sb-foot" id="sbFoot"></div>
  </aside>
  <section class="main" id="main" style="position:relative">
    <div class="topbar">
      <button class="icon-btn" id="btnSidebar" title="Barre latérale">${icon('sidebar')}</button>
      <button class="icon-btn" id="btnBack" title="Retour">${icon('back')}</button>
      <div class="crumbs" id="crumbs"></div>
      <div class="spacer"></div>
      <button class="text-btn" id="btnSelect">Sélectionner</button>
      <button class="icon-btn" id="btnAdd" title="Ajouter">${icon('plus')}</button>
    </div>
    <div class="page-title" id="title"></div>
    <div class="toolrow">
      <label class="searchbox">${icon('search', 18)}<input id="search" type="search" placeholder="Rechercher dans tous les fichiers" autocomplete="off"></label>
      <button class="icon-btn" id="btnSort" title="Trier">${icon('sort')}</button>
      <span id="layoutSeg"></span>
    </div>
    <div id="syncBanner"></div>
    <div class="content" id="content"></div>
    <div id="selbarHost"></div>
  </section>`;

const content = $('#content');

// ---------- Barre latérale ----------
async function renderSidebar() {
  const all = await S.allItems();
  const live = all.filter(i => !i.trashed);
  const dl = live.find(i => i.parentId === S.ROOT && i.kind === 'folder' && i.name === 'Téléchargements');
  const count = (f) => live.filter(f).length;
  const it = (key, ic, label, n, extra = '') => `<button class="sb-item ${isActive(key) ? 'on' : ''}" data-nav="${key}" ${extra}>${ic}<span>${esc(label)}</span>${n != null ? `<span class="count">${n || ''}</span>` : ''}</button>`;
  $('#sbScroll').innerHTML = `
    ${it('folder:root', icon('home'), 'Mes fichiers')}
    ${it('recents', icon('clock'), 'Récents')}
    ${it('favorites', icon('star'), 'Favoris', count(i => i.favorite))}
    ${dl ? it('folder:' + dl.id, icon('download'), 'Téléchargements') : ''}
    ${it('trash', icon('trash'), 'Corbeille', all.filter(i => i.trashed).length)}
    <div class="sb-section">Connexions</div>
    <button class="sb-item ${state.view === 'gdrive' ? 'on' : ''}" data-nav="gdrive"><span class="gd-logo">${GD_LOGO}</span><span class="sb-two"><b>Google Drive</b><small>${esc(ACCT.email || '')}</small></span></button>
    <div class="sb-section">Outils</div>
    <button class="sb-item" data-act="browser">${icon('globe')}<span>Navigateur</span></button>
    <button class="sb-item" data-act="scan">${icon('scan')}<span>Scanner un document</span></button>
    <button class="sb-item" data-act="img2pdf">${icon('convert')}<span>Images → PDF</span></button>
    <button class="sb-item" data-act="merge">${icon('merge')}<span>Fusionner des PDF</span></button>
    <button class="sb-item" data-act="blank">${icon('insertPage')}<span>Nouveau PDF vierge</span></button>
    <div class="sb-section">Tags</div>
    ${TAGS.map(t => it('tag:' + t.c, `<span class="tag-dot" style="--c:${t.c}"></span>`, t.n, count(i => (i.tags || []).includes(t.c)))).join('')}
    <div class="sb-section">Application</div>
    <button class="sb-item" data-act="backup">${icon('download')}<span>Sauvegarde complète</span></button>
    <button class="sb-item" data-act="settings">${icon('settings')}<span>Réglages</span></button>`;
  const est = await S.storageEstimate();
  $('#sbFoot').innerHTML = est ? `Sur cet appareil : ${S.formatSize(est.usage)}<div class="bar"><i style="width:${Math.min(100, est.usage / est.quota * 100).toFixed(1)}%"></i></div>` : '';
  renderAccount();
}

// ---------- Compte Google et synchronisation ----------
const ACCT = window.PDFIPAD_ACCOUNT || {};
const GD_LOGO = '<svg viewBox="0 0 87.3 78" width="20" height="18" aria-hidden="true"><path d="m6.6 66.85 3.85 6.65c.8 1.4 1.95 2.5 3.3 3.3l13.75-23.8h-27.5c0 1.55.4 3.1 1.2 4.5z" fill="#0066da"/><path d="m43.65 25-13.75-23.8c-1.35.8-2.5 1.9-3.3 3.3l-25.4 44a9.06 9.06 0 0 0 -1.2 4.5h27.5z" fill="#00ac47"/><path d="m73.55 76.8c1.35-.8 2.5-1.9 3.3-3.3l1.6-2.75 7.65-13.25c.8-1.4 1.2-2.95 1.2-4.5h-27.502l5.852 11.5z" fill="#ea4335"/><path d="m43.65 25 13.75-23.8c-1.35-.8-2.9-1.2-4.5-1.2h-18.5c-1.6 0-3.15.45-4.5 1.2z" fill="#00832d"/><path d="m59.8 53h-32.3l-13.75 23.8c1.35.8 2.9 1.2 4.5 1.2h50.8c1.6 0 3.15-.45 4.5-1.2z" fill="#2684fc"/><path d="m73.4 26.5-12.7-22c-.8-1.4-1.95-2.5-3.3-3.3l-13.75 23.8 16.15 28h27.45c0-1.55-.4-3.1-1.2-4.5z" fill="#ffba00"/></svg>';
window.addEventListener('pdfipad:notice', (e) => toast(e.detail, 6000));
let syncStatus = { state: 'idle', msg: '' };
function renderAccount() {
  let el = $('#sbAcct');
  if (!el) {
    el = h(`<div class="sb-acct" id="sbAcct" role="button" tabindex="0"></div>`);
    $('#sidebar').insertBefore(el, $('#sbFoot'));
    el.onclick = () => accountMenu(el);
  }
  const initial = (ACCT.name || ACCT.email || '?').trim()[0].toUpperCase();
  const st = syncStatus;
  const when = st.state === 'ok' && st.last ? 'À jour · ' + new Date(st.last).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) : (st.progress || st.msg || '');
  el.innerHTML = `<div class="av">${esc(initial)}</div><div class="who"><b>${esc(ACCT.name || ACCT.email || '')}</b><span><i class="sync-dot ${st.state}"></i>${esc(when)}</span></div>`;
  const banner = $('#syncBanner');
  if (st.state === 'auth') {
    banner.innerHTML = `<div class="sync-banner">${icon('refresh', 18)}<span>Synchronisation en pause : reconnectez-vous à Google.</span><span class="spacer"></span><button class="btn small primary" id="btnReco">Se reconnecter</button></div>`;
    $('#btnReco').onclick = reconnect;
  } else if (st.state === 'error') {
    banner.innerHTML = `<div class="sync-banner"><span>Erreur de synchronisation : ${esc(st.msg)}</span><span class="spacer"></span><button class="btn small" id="btnRetry">Réessayer</button></div>`;
    $('#btnRetry').onclick = () => import('./sync.js').then(Y => Y.syncNow());
  } else banner.innerHTML = '';
}
async function reconnect() {
  const A = await import('./auth.js');
  try {
    await A.signIn();
    const D = await import('./drive.js');
    const u = await D.about();
    if (u.permissionId !== ACCT.key) {
      await A.signOut();
      toast(`Ce n’est pas le bon compte. Reconnectez-vous avec ${ACCT.email}.`, 5000);
      return;
    }
    (await import('./sync.js')).syncNow();
  } catch (e) { toast(e.message, 4000); }
}
async function accountMenu(anchor) {
  const Y = await import('./sync.js');
  const A = await import('./auth.js');
  menu(anchor, [
    { html: `<div style="padding:4px 2px;font-size:13px;color:var(--fg2)">${esc(ACCT.email || '')}<br>Fichiers dans Google Drive › ${esc('PDFipad')}</div>` },
    A.isSignedIn() ? { label: 'Synchroniser maintenant', icon: 'refresh', onClick: () => Y.syncNow() } : { label: 'Se reconnecter à Google', icon: 'refresh', onClick: reconnect },
    { label: 'Se déconnecter de cet appareil', icon: 'logout', danger: true, onClick: signOutDevice },
  ]);
}
async function signOutDevice() {
  const Y = await import('./sync.js');
  const pending = await Y.pendingCount();
  const msg = (pending ? `Attention : ${pending} modification${pending > 1 ? 's' : ''} n’${pending > 1 ? 'ont' : 'a'} pas encore été envoyée${pending > 1 ? 's' : ''} vers Google Drive et ${pending > 1 ? 'seront perdues' : 'sera perdue'}. ` : '')
    + 'Vos documents seront effacés de cet appareil (ils restent dans votre Google Drive). Se déconnecter ?';
  if (!(await confirmDlg(msg, { title: 'Se déconnecter', ok: 'Se déconnecter', danger: true }))) return;
  const A = await import('./auth.js');
  await A.signOut();
  await S.deleteDatabase();
  A.forgetAccount();
  try { localStorage.clear(); sessionStorage.clear(); } catch { }
  location.reload();
}
import('./sync.js').then(Y => Y.onStatus(debounce((st) => { syncStatus = { ...st }; renderAccount(); }, 150)));
window.addEventListener('pdfipad:settings', async () => { applyTheme((await S.getSetting('prefs', {})).theme); });
function isActive(key) {
  if (key === 'recents' || key === 'favorites' || key === 'trash') return state.view === key;
  if (key.startsWith('tag:')) return state.view === 'tag' && state.tag === key.slice(4);
  if (key.startsWith('folder:')) return state.view === 'folder' && !state.query && (key.slice(7) === 'root' ? state.folderId === S.ROOT : state.folderId === key.slice(7));
  return false;
}
$('#sbScroll').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.nav) {
    const [k, v] = b.dataset.nav.split(':');
    if (k === 'folder') navigate({ view: 'folder', folderId: v === 'root' ? S.ROOT : v });
    else if (k === 'tag') navigate({ view: 'tag', tag: b.dataset.nav.slice(4) });
    else if (k === 'gdrive') navigate({ view: 'gdrive', gpath: [] });
    else navigate({ view: k });
    if (window.innerWidth < 900) $('#sidebar').classList.add('collapsed');
  } else if (b.dataset.act) tools[b.dataset.act]();
});
$('#btnSidebar').onclick = () => $('#sidebar').classList.toggle('collapsed');
if (window.innerWidth < 900) $('#sidebar').classList.add('collapsed');

// ---------- Navigation ----------
function navigate(patch) {
  Object.assign(state, { query: '', selecting: false }, patch);
  state.selected.clear();
  $('#search').value = '';
  refresh();
}
$('#btnBack').onclick = async () => {
  if (state.view === 'gdrive') { if (state.gpath.length) navigate({ gpath: state.gpath.slice(0, -1) }); return; }
  if (state.view === 'folder' && state.folderId !== S.ROOT) {
    const it = await S.getItem(state.folderId);
    navigate({ folderId: it.parentId || S.ROOT });
  }
};
$('#search').addEventListener('input', debounce(e => { state.query = e.target.value.trim(); refresh(); }, 200));

$('#layoutSeg').append(segmented([{ value: 'grid', icon: 'grid', title: 'Grille' }, { value: 'list', icon: 'list', title: 'Liste' }], state.layout, v => {
  state.layout = v; localStorageSet('layout', v); renderItems();
}));

$('#btnSort').onclick = (e) => {
  const opt = (by, label) => ({ label, checked: state.sort.by === by, onClick: () => { state.sort = { by, dir: state.sort.by === by ? -state.sort.dir : (by === 'name' || by === 'type' ? 1 : -1) }; localStorageSet('sort', JSON.stringify(state.sort)); renderItems(); } });
  menu(e.currentTarget, [opt('name', 'Nom'), opt('modified', 'Date de modification'), opt('created', 'Date de création'), opt('size', 'Taille'), opt('type', 'Type'),
  { sep: true }, { label: state.sort.dir > 0 ? 'Ordre croissant' : 'Ordre décroissant', icon: 'sort', onClick: () => { state.sort.dir *= -1; localStorageSet('sort', JSON.stringify(state.sort)); renderItems(); } }], { align: 'end', title: 'Trier par' });
};

$('#btnSelect').onclick = () => { state.selecting = !state.selecting; state.selected.clear(); renderItems(); };

const gdUploadable = () => state.view === 'gdrive' && state.gpath.length > 0 && state.gpath.at(-1).place.type !== 'shared' && !state.query && !state.gstate;
$('#btnAdd').onclick = (e) => {
  if (state.view === 'gdrive') { if (gdUploadable()) uploadToDrive(); return; }
  menu(e.currentTarget, [
    { label: 'Importer depuis Fichiers', icon: 'upload', onClick: () => importFromDevice('') },
    { label: 'Importer des photos', icon: 'image', onClick: () => importFromDevice('image/*,video/*') },
    { label: 'Prendre une photo', icon: 'camera', onClick: () => importFromDevice('image/*', 'environment') },
    { label: 'Scanner un document', icon: 'scan', onClick: () => tools.scan() },
    { sep: true },
    { label: 'Nouveau dossier', icon: 'folderPlus', onClick: newFolder },
    { label: 'Nouveau PDF vierge', icon: 'insertPage', onClick: () => tools.blank() },
    { label: 'Nouveau fichier texte', icon: 'text', onClick: newTextFile },
    { sep: true },
    { label: 'Télécharger depuis le web', icon: 'globe', onClick: () => tools.browser() },
  ], { align: 'end', title: 'Ajouter' });
};

// ---------- Données ----------
async function currentFolderTarget() { return state.view === 'folder' ? state.folderId : S.ROOT; }

async function loadItems() {
  if (state.view === 'gdrive') return loadDrive();
  const all = await S.allItems();
  let items;
  if (state.query) {
    const q = norm(state.query);
    items = all.filter(i => !i.trashed && norm(i.name).includes(q));
  } else if (state.view === 'folder') items = all.filter(i => !i.trashed && i.parentId === state.folderId);
  else if (state.view === 'recents') items = all.filter(i => !i.trashed && i.kind === 'file' && i.opened).sort((a, b) => b.opened - a.opened).slice(0, 60);
  else if (state.view === 'favorites') items = all.filter(i => !i.trashed && i.favorite);
  else if (state.view === 'tag') items = all.filter(i => !i.trashed && (i.tags || []).includes(state.tag));
  else if (state.view === 'trash') items = all.filter(i => i.trashed && !all.some(p => p.id === i.parentId && p.trashed));
  state.items = items;
}
// Connexion Google Drive : contenu du dossier parcouru
async function loadDrive() {
  const g = await gdrive();
  state.items = []; state.gstate = ''; state.gerror = '';
  if (!g.hasAccess()) { state.gstate = 'need'; return; }
  const b = setTimeout(() => { content.innerHTML = `<div class="empty">${icon('cloudDl')}<h3>Chargement…</h3></div>`; }, 250);
  try {
    if (state.query) state.items = await g.search(state.query);
    else if (!state.gpath.length) state.items = await g.places();
    else state.items = await g.list(state.gpath.at(-1).place);
  } catch (e) {
    state.gstate = 'error';
    state.gerror = e.auth ? 'La connexion Google a expiré.' : e.offline ? 'Pas de connexion Internet.' : e.message;
  } finally { clearTimeout(b); }
}
const norm = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

function sortItems(items) {
  if ((state.view === 'recents' || (state.view === 'gdrive' && !state.gpath.length)) && !state.query) return items;
  const { by, dir } = state.sort;
  return [...items].sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === 'folder' ? -1 : 1;
    let r = 0;
    if (by === 'name') r = a.name.localeCompare(b.name, 'fr', { numeric: true, sensitivity: 'base' });
    else if (by === 'type') r = S.extOf(a.name).localeCompare(S.extOf(b.name)) || a.name.localeCompare(b.name, 'fr', { numeric: true });
    else r = (a[by] || 0) - (b[by] || 0);
    return r * dir;
  });
}

async function refresh() {
  await loadItems();
  await renderHeader();
  renderItems();
  renderSidebar();
}

async function renderHeader() {
  const crumbs = $('#crumbs');
  crumbs.innerHTML = '';
  let title = '';
  $('#btnBack').style.visibility = (state.view === 'folder' && state.folderId !== S.ROOT && !state.query) || (state.view === 'gdrive' && state.gpath.length && !state.query) ? 'visible' : 'hidden';
  $('#btnSelect').style.display = state.view === 'gdrive' ? 'none' : '';
  $('#search').placeholder = state.view === 'gdrive' ? 'Rechercher dans Google Drive' : 'Rechercher dans tous les fichiers';
  if (state.query) title = `Résultats pour « ${state.query} »`;
  else if (state.view === 'gdrive') {
    title = state.gpath.length ? state.gpath.at(-1).name : 'Google Drive';
    const trail = [{ name: 'Google Drive', i: 0 }, ...state.gpath.slice(0, -1).map((p, i) => ({ name: p.name, i: i + 1 }))];
    if (state.gpath.length) trail.forEach(p => {
      const b = h(`<button>${esc(p.name)}</button>`);
      b.onclick = () => navigate({ gpath: state.gpath.slice(0, p.i) });
      crumbs.append(b, h(`<span>${icon('chevronRight', 14)}</span>`));
    });
  }
  else if (state.view === 'folder') {
    const path = await S.pathOf(state.folderId);
    title = path[path.length - 1].name;
    path.slice(0, -1).forEach(p => {
      const b = h(`<button>${esc(p.name)}</button>`);
      b.onclick = () => navigate({ folderId: p.id });
      crumbs.append(b, h(`<span>${icon('chevronRight', 14)}</span>`));
    });
  } else title = { recents: 'Récents', favorites: 'Favoris', trash: 'Corbeille', tag: (TAGS.find(t => t.c === state.tag) || {}).n }[state.view];
  $('#title').textContent = title;
  $('#btnAdd').style.display = state.view === 'trash' || (state.view === 'gdrive' && !gdUploadable()) ? 'none' : '';
  $('#btnAdd').title = state.view === 'gdrive' ? 'Envoyer dans ce dossier Google Drive' : 'Ajouter';
}

// ---------- Rendu des éléments ----------
function typeBadge(kind) { const l = TYPE_LABEL[kind]; return l ? `<span class="ftype ${kind}">${l}</span>` : ''; }
function bigIcon(item) {
  const k = S.kindOf(item);
  if (k === 'folder') return `<div class="big-ic folder">${icon('folder')}</div>`;
  return `<div class="big-ic doc">${icon({ pdf: 'pdf', image: 'image', video: 'video', audio: 'audio', text: 'text', word: 'word', excel: 'excel', zip: 'zip' }[k] || 'file')}</div>`;
}
// Pastille Google Drive : fichier ouvert depuis le Drive (lié), ou déjà annoté dans PDFipad
function linkBadge(item) {
  if (item.ext) return `<span class="gd-badge" title="${item.ro ? 'Fichier Google Drive en lecture seule' : 'Enregistré dans le fichier Google Drive d’origine'}">${GD_LOGO}</span>`;
  if (item.remote && item.linkedId) return `<span class="gd-badge annotated" title="Déjà ouvert dans PDFipad">${icon('pen', 12)}</span>`;
  return '';
}
function metaLine(item) {
  const tags = (item.tags || []).map(c => `<span class="tag-dot" style="--c:${c}"></span>`).join('');
  const fav = item.favorite ? `<span style="color:#f5b400">${icon('starFill', 12)}</span>` : '';
  const info = item.kind === 'folder' ? S.formatDate(item.modified) : `${S.formatDate(item.modified)} · ${S.formatSize(item.size)}`;
  return `${fav}${tags}<span>${info}</span>`;
}

function renderItems() {
  const items = sortItems(state.items);
  content.innerHTML = '';
  content.classList.toggle('selecting', state.selecting);
  $('#btnSelect').textContent = state.selecting ? 'OK' : 'Sélectionner';
  renderSelbar();
  renderFab();
  if (state.view === 'gdrive' && state.gstate === 'need') {
    content.innerHTML = `<div class="empty gd-need"><span class="gd-big">${GD_LOGO}</span><h3>Accéder à votre Google Drive</h3>
      <div>Pour parcourir vos dossiers Google Drive et annoter vos plans comme dans « Documents », PDFipad a besoin de l’accès à votre Drive.
      Les fichiers ne circulent qu’entre cet appareil et Google : rien n’est envoyé ailleurs.</div>
      <button class="btn primary" id="gdAllow">Autoriser l’accès</button></div>`;
    $('#gdAllow').onclick = async () => {
      try { await (await gdrive()).requestAccess(); refresh(); }
      catch (e) { toast(e.message, 5000); }
    };
    return;
  }
  if (state.view === 'gdrive' && state.gstate === 'error') {
    content.innerHTML = `<div class="empty">${icon('cloudDl')}<h3>Google Drive indisponible</h3><div>${esc(state.gerror)}</div><button class="btn primary" id="gdRetry">Réessayer</button></div>`;
    $('#gdRetry').onclick = async () => { const A = await import('./auth.js'); if (!A.isSignedIn()) { try { await A.signIn(); } catch (e) { toast(e.message); return; } } refresh(); };
    return;
  }
  if (!items.length) {
    const msg = state.view === 'trash' ? ['trash', 'La corbeille est vide', 'Les éléments supprimés apparaissent ici.']
      : state.query ? ['search', 'Aucun résultat', 'Essayez un autre nom.']
        : state.view === 'folder' ? ['folder', 'Ce dossier est vide', 'Touchez + pour importer des fichiers depuis l’app Fichiers, vos photos ou le web. Vous pouvez aussi glisser des fichiers ici.']
          : ['file', 'Rien à afficher', ''];
    content.innerHTML = `<div class="empty">${icon(msg[0])}<h3>${msg[1]}</h3><div>${msg[2]}</div></div>`;
    return;
  }
  const wrap = h(`<div class="${state.layout === 'grid' ? 'fgrid' : 'flist'}"></div>`);
  for (const item of items) wrap.append(state.layout === 'grid' ? tile(item) : row(item));
  content.append(wrap);
  loadThumbs(items);
}

function tile(item) {
  const el = h(`<div class="ftile ${state.selected.has(item.id) ? 'sel' : ''}" data-id="${item.id}" draggable="${state.view === 'folder'}">
    <span class="selmark">${icon('check', 16)}</span>
    <div class="fthumb">${bigIcon(item)}${item.kind === 'file' ? typeBadge(S.kindOf(item)) : ''}${item.nb ? `<span class="cloud-badge" title="Pas encore téléchargé sur cet appareil">${icon('cloudDl', 14)}</span>` : ''}${linkBadge(item)}</div>
    <div class="fname">${esc(item.name)}</div>
    <div class="fmeta">${metaLine(item)}</div>
    <button class="fmore" aria-label="Actions">${icon('more', 18)}</button></div>`);
  bindItem(el, item);
  return el;
}
function row(item) {
  const el = h(`<div class="frow ${state.selected.has(item.id) ? 'sel' : ''}" data-id="${item.id}" draggable="${state.view === 'folder'}">
    <span class="selmark">${icon('check', 16)}</span>
    <div class="ficon ${item.kind === 'folder' ? 'folder' : ''}">${icon(item.kind === 'folder' ? 'folder' : ({ pdf: 'pdf', image: 'image', video: 'video', audio: 'audio', text: 'text', word: 'word', excel: 'excel', zip: 'zip' }[S.kindOf(item)] || 'file'))}</div>
    <div class="finfo"><div class="fname">${esc(item.name)}</div><div class="fmeta">${metaLine(item)}</div></div>${linkBadge(item)}
    <button class="icon-btn fmore" aria-label="Actions" style="position:static">${icon('more', 18)}</button></div>`);
  bindItem(el, item);
  return el;
}

async function loadThumbs(items) {
  for (const item of items) {
    if (item.kind !== 'file') continue;
    const k = S.kindOf(item);
    if (!['pdf', 'image', 'video'].includes(k)) continue;
    const lid = item.remote ? (item.linkedId || item.iid) : item.id; // fichier Drive : miniature seulement s'il est déjà sur l'appareil
    if (!lid) continue;
    let url = await S.getThumb(lid);
    if (!url) {
      const blob = await S.getLocalBlob(lid);
      if (!blob) continue;
      if (k === 'pdf') url = await pdfThumb(blob);
      else {
        try { const v = await import('./viewers.js'); url = await v.makeMediaThumb(blob, k); } catch { url = null; }
      }
      if (url) await S.setThumb(lid, url);
    }
    if (!url) continue;
    const el = content.querySelector(`[data-id="${item.id}"]`);
    if (!el) continue;
    const host = el.querySelector('.fthumb .big-ic, .ficon');
    if (!host) continue;
    if (el.classList.contains('ftile')) host.outerHTML = `<img src="${url}" alt="">`;
    else host.innerHTML = `<img src="${url}" alt="">`;
  }
}

// Interaction : toucher, appui long, glisser-déposer
function bindItem(el, item) {
  let timer = null, long = false, sx = 0, sy = 0;
  el.addEventListener('pointerdown', (e) => {
    if (e.target.closest('.fmore')) return;
    long = false; sx = e.clientX; sy = e.clientY;
    timer = setTimeout(() => { long = true; itemMenu(item, { x: sx, y: sy }); }, 550);
  });
  const cancel = (e) => { if (timer && (!e || e.type !== 'pointermove' || Math.hypot(e.clientX - sx, e.clientY - sy) > 10)) { clearTimeout(timer); timer = null; } };
  el.addEventListener('pointermove', cancel);
  el.addEventListener('pointerup', () => cancel());
  el.addEventListener('pointercancel', () => cancel());
  el.addEventListener('contextmenu', e => e.preventDefault());
  el.addEventListener('click', (e) => {
    if (long) { long = false; return; }
    if (e.target.closest('.fmore')) { itemMenu(item, e.target.closest('.fmore')); return; }
    if (state.selecting) {
      state.selected.has(item.id) ? state.selected.delete(item.id) : state.selected.add(item.id);
      el.classList.toggle('sel', state.selected.has(item.id));
      renderSelbar();
      return;
    }
    openItem(item);
  });
  // Glisser-déposer vers un dossier
  el.addEventListener('dragstart', (e) => {
    clearTimeout(timer);
    const ids = state.selecting && state.selected.has(item.id) ? [...state.selected] : [item.id];
    e.dataTransfer.setData('application/x-pdfipad', JSON.stringify(ids));
    e.dataTransfer.effectAllowed = 'move';
  });
  if (item.kind === 'folder' && !item.remote) {
    el.addEventListener('dragover', (e) => { e.preventDefault(); el.classList.add('drop-target'); });
    el.addEventListener('dragleave', () => el.classList.remove('drop-target'));
    el.addEventListener('drop', async (e) => {
      e.preventDefault(); e.stopPropagation(); el.classList.remove('drop-target');
      const raw = e.dataTransfer.getData('application/x-pdfipad');
      if (raw) { await S.move(JSON.parse(raw).filter(id => id !== item.id), item.id); toast('Déplacé dans « ' + item.name + ' »'); }
      else if (e.dataTransfer.files.length) await importFiles([...e.dataTransfer.files], item.id);
    });
  }
}

// Dépôt de fichiers externes dans la zone principale
content.addEventListener('dragover', (e) => { if ([...e.dataTransfer.types].includes('Files')) { e.preventDefault(); content.classList.add('drop'); } });
content.addEventListener('dragleave', (e) => { if (e.target === content) content.classList.remove('drop'); });
content.addEventListener('drop', async (e) => {
  content.classList.remove('drop');
  if (!e.dataTransfer.files.length) return;
  e.preventDefault();
  await importFiles([...e.dataTransfer.files], await currentFolderTarget());
});

// ---------- Ouverture ----------
export async function openItem(item) {
  if (item.remote) {
    if (item.kind === 'folder') {
      const place = item.place || { type: 'folder', id: item.gid };
      navigate({ gpath: state.query ? [{ name: item.name, place }] : [...state.gpath, { name: item.name, place }] });
      return;
    }
    const b = busy('Téléchargement depuis Google Drive…');
    let local;
    try { local = await (await gdrive()).open(item); }
    catch (e) { toast('Téléchargement impossible : ' + e.message, 5000); return; }
    finally { b.close(); }
    return openItem(local);
  }
  if (item.trashed) { itemMenu(item); return; }
  if (item.kind === 'folder') { navigate({ view: 'folder', folderId: item.id }); return; }
  const k = S.kindOf(item);
  if (!(await S.getLocalBlob(item.id))) {
    const b = busy('Téléchargement depuis Google Drive…');
    let blob = null;
    try { blob = await S.getBlob(item.id); } finally { b.close(); }
    if (!blob) { toast(navigator.onLine ? 'Fichier indisponible : reconnectez-vous à Google pour le télécharger.' : 'Ce fichier n’est pas encore sur cet appareil. Connectez-vous à Internet pour l’ouvrir.', 5000); return; }
  }
  await S.updateItem(item.id, { opened: Date.now() });
  try {
    if (k === 'pdf') { const m = await import('./pdf/editor.js'); await m.openEditor(item); }
    else if (k === 'zip') {
      const ok = await confirmDlg(`Extraire « ${item.name} » dans le dossier actuel ?`, { title: 'Archive ZIP', ok: 'Extraire' });
      if (ok) { const z = await import('./zip.js'); const f = await z.extractZip(item.id, item.parentId); toast('Archive extraite'); navigate({ view: 'folder', folderId: f.id }); }
    } else {
      const v = await import('./viewers.js');
      const siblings = sortItems(state.items).filter(i => i.kind === 'file');
      await v.openViewer(item, { siblings });
    }
  } catch (e) { console.error(e); toast('Ouverture impossible : ' + e.message, 4000); }
  refresh();
}

// ---------- Menu d'un élément ----------
async function itemMenu(item, anchor) {
  if (item.remote) {
    menu(anchor, [
      { label: 'Ouvrir', icon: 'external', onClick: () => openItem(item) },
      item.kind === 'file' && { label: 'Importer une copie dans Mes fichiers', icon: 'download', onClick: () => importDriveCopy(item) },
    ], { title: item.name });
    return;
  }
  if (item.trashed) {
    menu(anchor, [
      { label: 'Restaurer', icon: 'refresh', onClick: async () => { await S.restore([item.id]); toast('Restauré'); } },
      { label: 'Supprimer définitivement', icon: 'trash', danger: true, onClick: async () => { if (await confirmDlg(`« ${item.name} » sera supprimé définitivement. Cette action est irréversible.`, { title: 'Supprimer définitivement', ok: 'Supprimer', danger: true })) await S.purge([item.id]); } },
    ], { title: item.name });
    return;
  }
  const k = S.kindOf(item);
  const isFile = item.kind === 'file';
  menu(anchor, [
    { label: 'Ouvrir', icon: 'external', onClick: () => openItem(item) },
    isFile && { label: 'Partager / Exporter', icon: 'share', onClick: () => shareItems([item.id]) },
    { sep: true },
    { label: 'Renommer', icon: 'edit', onClick: () => renameItem(item) },
    { label: 'Dupliquer', icon: 'dup', onClick: async () => { await S.copy([item.id], item.parentId); toast('Dupliqué'); } },
    { label: 'Déplacer…', icon: 'move', onClick: () => moveItems([item.id]) },
    { label: 'Copier vers…', icon: 'copy', onClick: () => copyItems([item.id]) },
    { label: 'Compresser en ZIP', icon: 'zip', onClick: () => compress([item.id]) },
    k === 'zip' && { label: 'Extraire', icon: 'folder', onClick: () => openItem(item) },
    ['image', 'text', 'word', 'excel'].includes(k) && { label: 'Convertir en PDF', icon: 'convert', onClick: () => convertToPdf([item]) },
    { sep: true },
    { label: item.favorite ? 'Retirer des favoris' : 'Ajouter aux favoris', icon: item.favorite ? 'starFill' : 'star', onClick: async () => { await S.updateItem(item.id, { favorite: !item.favorite }); } },
    { label: 'Tags', icon: 'tag', sub: TAGS.map(t => ({ label: t.n, checked: (item.tags || []).includes(t.c), onClick: () => toggleTag([item.id], t.c) })) },
    { label: 'Infos', icon: 'info', onClick: () => showInfo(item) },
    { sep: true },
    { label: 'Supprimer', icon: 'trash', danger: true, onClick: () => trashItems([item.id]) },
  ], { title: item.name });
}

// ---------- Mode sélection ----------
function renderSelbar() {
  const host = $('#selbarHost');
  host.innerHTML = '';
  if (!state.selecting) return;
  const n = state.selected.size;
  const ids = [...state.selected];
  const items = state.items.filter(i => state.selected.has(i.id));
  const bar = h('<div class="selbar"></div>');
  const add = (ic, label, fn, { danger, disabled } = {}) => {
    const b = h(`<button class="${danger ? 'danger' : ''}" ${disabled ? 'disabled' : ''}>${icon(ic)}<span>${label}</span></button>`);
    b.onclick = fn; bar.append(b);
  };
  add('checkCircle', n === state.items.length ? 'Aucun' : 'Tout', () => {
    if (n === state.items.length) state.selected.clear(); else state.items.forEach(i => state.selected.add(i.id));
    renderItems();
  });
  if (state.view === 'trash') {
    add('refresh', 'Restaurer', async () => { await S.restore(ids); exitSelect(); }, { disabled: !n });
    add('trash', 'Supprimer', async () => { if (await confirmDlg(`${n} élément(s) seront supprimés définitivement. Cette action est irréversible.`, { title: 'Supprimer définitivement', ok: 'Supprimer', danger: true })) { await S.purge(ids); exitSelect(); } }, { danger: true, disabled: !n });
  } else {
    const files = items.filter(i => i.kind === 'file');
    add('share', 'Partager', () => shareItems(files.map(i => i.id)), { disabled: !files.length || files.length !== n });
    add('move', 'Déplacer', () => moveItems(ids), { disabled: !n });
    add('copy', 'Copier', () => copyItems(ids), { disabled: !n });
    add('zip', 'Compresser', () => compress(ids), { disabled: !n });
    const allPdf = n > 1 && files.length === n && files.every(i => S.kindOf(i) === 'pdf');
    const convertible = n && files.length === n && files.every(i => ['image', 'text', 'word', 'excel'].includes(S.kindOf(i)));
    if (allPdf) add('merge', 'Fusionner', () => mergeItems(files));
    else add('convert', 'En PDF', () => convertToPdf(files), { disabled: !convertible });
    add('tag', 'Tags', (e) => menu(e.currentTarget, TAGS.map(t => ({ label: t.n, onClick: () => toggleTag(ids, t.c) })), { title: 'Basculer le tag' }), { disabled: !n });
    add('trash', 'Supprimer', () => trashItems(ids), { danger: true, disabled: !n });
  }
  host.append(bar);
}
function exitSelect() { state.selecting = false; state.selected.clear(); refresh(); }
function renderFab() {
  const old = $('.fab'); if (old) old.remove();
  if (state.view === 'trash') {
    if (state.items.length && !state.selecting) {
      const b = h(`<button class="btn danger fab fab-wide">${icon('trash', 18)} Vider la corbeille</button>`);
      b.onclick = async () => { if (await confirmDlg('Tous les éléments de la corbeille seront supprimés définitivement. Cette action est irréversible.', { title: 'Vider la corbeille', ok: 'Vider', danger: true })) await S.purge((await S.listTrash()).map(i => i.id)); };
      $('#main').append(b);
    }
    return;
  }
  if (gdUploadable()) {
    const fab = h(`<button class="fab" aria-label="Envoyer dans ce dossier Google Drive">${icon('upload')}</button>`);
    fab.onclick = () => uploadToDrive();
    $('#main').append(fab);
    return;
  }
  if (state.selecting || state.view !== 'folder') return;
  const fab = h(`<button class="fab" aria-label="Importer">${icon('plus')}</button>`);
  fab.onclick = (e) => $('#btnAdd').onclick({ currentTarget: fab });
  $('#main').append(fab);
}

// ---------- Google Drive : copie locale, envoi ----------
async function importDriveCopy(item) {
  const b = busy('Téléchargement depuis Google Drive…');
  try {
    const D = await import('./drive.js');
    const blob = item.gdoc ? await D.exportPdf(item.gid) : await D.download(item.gid);
    const it = await S.addFile(S.ROOT, new File([blob], item.name, { type: item.mime }), item.name);
    toast(`« ${it.name} » copié dans Mes fichiers`);
  } catch (e) { toast('Copie impossible : ' + e.message, 5000); }
  finally { b.close(); }
}
async function uploadToDrive() {
  const files = await pickDeviceFiles({});
  if (!files || !files.length) return;
  const place = state.gpath.at(-1).place;
  const b = busy('Envoi vers Google Drive…');
  try {
    await (await gdrive()).uploadTo(place, files, (i, n, name) => b.set(`Envoi ${i}/${n} : ${name}`));
    toast(files.length > 1 ? `${files.length} fichiers envoyés` : 'Fichier envoyé');
  } catch (e) { toast('Envoi impossible : ' + e.message, 5000); }
  finally { b.close(); }
  refresh();
}

// ---------- Actions ----------
async function importFromDevice(accept, capture) {
  const files = await pickDeviceFiles({ accept, multiple: !capture, capture });
  if (files.length) await importFiles(files, await currentFolderTarget());
}
export async function importFiles(files, parentId) {
  const b = busy('Import…');
  try {
    let i = 0;
    for (const f of files) { b.set(`Import ${++i}/${files.length} : ${f.name}`); await S.addFile(parentId, f, f.name, { modified: f.lastModified }); }
    toast(files.length > 1 ? `${files.length} fichiers importés` : `« ${files[0].name} » importé`);
  } catch (e) { toast('Erreur d’import : ' + e.message, 4000); }
  finally { b.close(); }
}
async function newFolder() {
  const name = await promptDlg('Nouveau dossier', 'Nouveau dossier', { ok: 'Créer' });
  if (name) await S.createFolder(await currentFolderTarget(), name);
}
async function newTextFile() {
  const name = await promptDlg('Nouveau fichier texte', 'Note.txt', { ok: 'Créer' });
  if (!name) return;
  const item = await S.addFile(await currentFolderTarget(), new Blob([''], { type: 'text/plain' }), /\.\w+$/.test(name) ? name : name + '.txt');
  openItem(item);
}
async function renameItem(item) {
  const name = await promptDlg('Renommer', item.name, { ok: 'Renommer' });
  if (name && name !== item.name) await S.rename(item.id, name);
}
async function moveItems(ids) {
  const target = await pickFolder('Déplacer vers…', { exclude: ids });
  if (target) { await S.move(ids, target); toast('Déplacé'); exitSelect(); }
}
async function copyItems(ids) {
  const target = await pickFolder('Copier vers…');
  if (target) { await S.copy(ids, target); toast('Copié'); exitSelect(); }
}
async function trashItems(ids) {
  await S.trash(ids);
  toast(ids.length > 1 ? `${ids.length} éléments placés dans la corbeille` : 'Placé dans la corbeille');
  exitSelect();
}
async function toggleTag(ids, c) {
  const items = await Promise.all(ids.map(S.getItem));
  const allHave = items.every(i => (i.tags || []).includes(c));
  for (const i of items) {
    const tags = new Set(i.tags || []);
    allHave ? tags.delete(c) : tags.add(c);
    await S.updateItem(i.id, { tags: [...tags] });
  }
}
async function compress(ids) {
  try {
    const z = await import('./zip.js');
    const first = await S.getItem(ids[0]);
    await z.compressItems(ids, first.parentId || S.ROOT);
    toast('Archive créée'); exitSelect();
  } catch (e) { toast('Compression impossible : ' + e.message, 4000); }
}
async function shareItems(ids) {
  const b = busy('Préparation…');
  try {
    const files = [];
    for (const id of ids) {
      const item = await S.getItem(id);
      if (S.kindOf(item) === 'pdf') {
        const st = await S.getDocState(id);
        if (st && st.dirty !== false && hasEdits(st)) {
          const ex = await import('./pdf/export.js');
          b.set('Intégration des annotations…');
          files.push(new File([await ex.exportFromState(id)], item.name, { type: 'application/pdf' }));
          continue;
        }
      }
      files.push(await S.getFile(id));
    }
    b.close();
    await shareFiles(files);
  } catch (e) { b.close(); toast('Partage impossible : ' + e.message, 4000); }
}
function hasEdits(st) {
  return (st.annots && Object.values(st.annots).some(a => a.length)) || (st.pages && st.pages.some((p, i) => p.src.t !== 'pdf' || p.src.doc !== 'main' || p.src.i !== i || p.rot !== p.baseRot));
}
async function mergeItems(items) {
  const name = await promptDlg('Nom du PDF fusionné', 'Fusion.pdf', { ok: 'Fusionner' });
  if (!name) return;
  const b = busy('Fusion…');
  try {
    const { mergePdfs } = await import('./convert.js');
    const ordered = sortItems(items);
    const blob = await mergePdfs(await Promise.all(ordered.map(i => S.getBlob(i.id))));
    await S.addFile(ordered[0].parentId, blob, /\.pdf$/i.test(name) ? name : name + '.pdf');
    toast('PDF fusionné créé'); exitSelect();
  } catch (e) { toast('Fusion impossible : ' + e.message, 4000); }
  finally { b.close(); }
}
async function convertToPdf(items) {
  const imgs = items.filter(i => S.kindOf(i) === 'image');
  const others = items.filter(i => S.kindOf(i) !== 'image');
  const conv = await import('./convert.js');
  let mode = 'A4';
  if (imgs.length) {
    mode = await askImageMode(imgs.length);
    if (!mode) return;
  }
  const b = busy('Conversion…');
  try {
    if (imgs.length) {
      const blob = await conv.imagesToPdf(await Promise.all(imgs.map(i => S.getBlob(i.id))), { mode: mode.size, onProgress: (i, n) => b.set(`Image ${i}/${n}…`) });
      const base = imgs.length === 1 ? imgs[0].name.replace(/\.[^.]+$/, '') : 'Images';
      await S.addFile(imgs[0].parentId, blob, base + '.pdf');
    }
    for (const it of others) {
      b.set('Conversion de ' + it.name);
      const blob = await S.getBlob(it.id), k = S.kindOf(it), e = S.extOf(it.name);
      let out;
      if (k === 'word') { if (e !== 'docx') throw new Error('seuls les .docx sont convertibles'); out = await conv.docxToPdf(blob); }
      else if (k === 'excel') out = await conv.sheetToPdf(blob);
      else out = await conv.textToPdf(await blob.text(), { mono: !['txt', 'md'].includes(e), title: it.name });
      await S.addFile(it.parentId, out, it.name.replace(/\.[^.]+$/, '') + '.pdf');
    }
    toast('Conversion terminée'); exitSelect();
  } catch (e) { toast('Conversion impossible : ' + e.message, 4000); }
  finally { b.close(); }
}
function askImageMode(n) {
  const body = h(`<div><p class="dlg-text">${n} image(s) → 1 PDF (une page par image).</p>
    <div class="form-grid"><label>Format de page</label><select class="field" id="mode">
    <option value="A4">A4 (image centrée)</option><option value="A3">A3 (image centrée)</option><option value="Lettre">Lettre US</option><option value="fit">Taille de l’image</option></select></div></div>`);
  return modal({ title: 'Convertir en PDF', body, actions: [{ label: 'Annuler', value: null }, { label: 'Convertir', primary: true, onClick: (close) => { close({ size: $('#mode', body).value }); return false; } }] });
}

async function showInfo(item) {
  const path = (await S.pathOf(item.id)).slice(0, -1).map(p => p.name).join(' / ');
  const size = item.kind === 'folder' ? await S.folderTreeSize(item.id) : item.size;
  const rows = [
    ['Nom', item.name], ['Type', item.kind === 'folder' ? 'Dossier' : (item.mime || S.extOf(item.name).toUpperCase())],
    ['Taille', S.formatSize(size)], ['Emplacement', path], ['Créé', S.formatDate(item.created)], ['Modifié', S.formatDate(item.modified)],
    ['Dernière ouverture', item.opened ? S.formatDate(item.opened) : '—'],
  ];
  if (S.kindOf(item) === 'pdf') {
    try {
      const { openPdf } = await import('./pdfcore.js');
      const d = await openPdf(await S.getBlob(item.id));
      const md = await d.getMetadata().catch(() => null);
      rows.push(['Pages', d.numPages]);
      if (md && md.info) { if (md.info.Title) rows.push(['Titre', md.info.Title]); if (md.info.Author) rows.push(['Auteur', md.info.Author]); if (md.info.Producer) rows.push(['Producteur', md.info.Producer]); }
      d.destroy();
    } catch { }
  }
  modal({ title: 'Infos', body: `<table class="info-table">${rows.map(r => `<tr><td>${esc(r[0])}</td><td>${esc(r[1])}</td></tr>`).join('')}</table>`, actions: [{ label: 'Fermer', primary: true }] });
}

// ---------- Outils ----------
const tools = {
  async browser() { const m = await import('./browser.js'); await m.openBrowser(); refresh(); },
  async scan() {
    const shots = [];
    for (; ;) {
      const f = await pickDeviceFiles({ accept: 'image/*', multiple: false, capture: 'environment' });
      if (!f.length) break;
      shots.push(f[0]);
      const more = await modal({ title: 'Scanner', body: `<p class="dlg-text">${shots.length} page(s) capturée(s).</p>`, actions: [{ label: 'Ajouter une page', value: 'more' }, { label: 'Terminer', primary: true, value: 'done' }] });
      if (more !== 'more') break;
    }
    if (!shots.length) return;
    const b = busy('Création du PDF…');
    try {
      const { imagesToPdf } = await import('./convert.js');
      const blob = await imagesToPdf(shots, { mode: 'A4', margin: 0 });
      const d = new Date();
      const name = `Scan ${d.toLocaleDateString('fr-FR').replace(/\//g, '-')} ${d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }).replace(':', 'h')}.pdf`;
      const item = await S.addFile(await currentFolderTarget(), blob, name);
      b.close(); toast('Document scanné'); openItem(item);
    } catch (e) { b.close(); toast('Échec : ' + e.message, 4000); }
  },
  async img2pdf() {
    const files = await pickDeviceFiles({ accept: 'image/*', multiple: true });
    if (!files.length) return;
    const mode = await askImageMode(files.length); if (!mode) return;
    const b = busy('Conversion…');
    try {
      const { imagesToPdf } = await import('./convert.js');
      const blob = await imagesToPdf(files, { mode: mode.size, onProgress: (i, n) => b.set(`Image ${i}/${n}…`) });
      await S.addFile(await currentFolderTarget(), blob, files.length === 1 ? files[0].name.replace(/\.[^.]+$/, '') + '.pdf' : 'Images.pdf');
      toast('PDF créé');
    } catch (e) { toast('Échec : ' + e.message, 4000); } finally { b.close(); }
  },
  async merge() {
    toast('Sélectionnez au moins deux PDF puis touchez « Fusionner »', 3500);
    navigate({ view: 'folder', folderId: state.view === 'folder' ? state.folderId : S.ROOT, selecting: true });
  },
  async blank() {
    const body = h(`<div class="form-grid">
      <label>Nom</label><input class="field" id="bn" value="Nouveau document.pdf">
      <label>Format</label><select class="field" id="bs"><option>A4</option><option>A3</option><option>A2</option><option>A1</option><option>A0</option><option>A5</option><option>Lettre</option></select>
      <label>Orientation</label><select class="field" id="bo"><option value="p">Portrait</option><option value="l">Paysage</option></select>
      <label>Pages</label><input class="field" id="bc" type="number" min="1" max="200" value="1"></div>`);
    const ok = await modal({ title: 'Nouveau PDF vierge', body, actions: [{ label: 'Annuler', value: false }, { label: 'Créer', primary: true, value: true }] });
    if (!ok) return;
    const { blankPdf } = await import('./convert.js');
    const blob = await blankPdf($('#bs', body).value, Math.max(1, Math.min(200, +$('#bc', body).value || 1)), $('#bo', body).value === 'l');
    let name = $('#bn', body).value.trim() || 'Nouveau document.pdf';
    if (!/\.pdf$/i.test(name)) name += '.pdf';
    const item = await S.addFile(await currentFolderTarget(), blob, name);
    openItem(item);
  },
  async backup() {
    const ok = await confirmDlg('Créer une archive ZIP de tous vos fichiers et dossiers (hors corbeille), avec les annotations intégrées aux PDF ? Vous pourrez l’enregistrer dans l’app Fichiers.', { title: 'Sauvegarde complète', ok: 'Créer' });
    if (!ok) return;
    try {
      const z = await import('./zip.js');
      const roots = (await S.listFolder(S.ROOT)).map(i => i.id);
      if (!roots.length) { toast('Aucun fichier à sauvegarder'); return; }
      const blob = await z.zipBlobOf(roots);
      const d = new Date().toISOString().slice(0, 10);
      await shareFiles([new File([blob], `PDFipad-sauvegarde-${d}.zip`, { type: 'application/zip' })]);
    } catch (e) { toast('Sauvegarde impossible : ' + e.message, 4000); }
  },
  async settings() {
    const prefs = await S.getSetting('prefs', {});
    const body = h(`<div class="form-grid">
      <label>Nom de l’auteur</label><input class="field" id="sa" value="${esc(prefs.author || '')}" placeholder="Utilisé pour les tampons et annotations">
      <label>Thème</label><select class="field" id="st"><option value="">Automatique</option><option value="light">Clair</option><option value="dark">Sombre</option></select>
      <label>Dessin au doigt</label><select class="field" id="sf"><option value="auto">Auto (doigt désactivé si Apple Pencil détecté)</option><option value="on">Toujours autorisé</option><option value="off">Apple Pencil uniquement</option></select>
      <label>Sensibilité à la pression</label><select class="field" id="sp"><option value="on">Activée</option><option value="off">Désactivée</option></select>
      <label>Unité de mesure</label><select class="field" id="su"><option value="m">mètres</option><option value="cm">centimètres</option><option value="mm">millimètres</option></select>
      <label>Hors ligne</label><select class="field" id="sd"><option value="1">Télécharger tous mes fichiers sur cet appareil</option><option value="0">Télécharger seulement les fichiers ouverts</option></select>
      </div><p class="dlg-text" style="margin-top:14px">Vos fichiers sont enregistrés dans votre Google Drive (dossier « PDFipad ») et synchronisés entre vos appareils. Une copie est gardée sur cet appareil pour travailler sans connexion.</p>`);
    $('#st', body).value = prefs.theme || ''; $('#sf', body).value = prefs.finger || 'auto'; $('#sp', body).value = prefs.pressure || 'on'; $('#su', body).value = prefs.unit || 'm';
    $('#sd', body).value = (await S.kvGet('sync:prefetch', true)) ? '1' : '0';
    const ok = await modal({ title: 'Réglages', body, actions: [{ label: 'Annuler', value: false }, { label: 'Enregistrer', primary: true, value: true }] });
    if (!ok) return;
    await S.kvSet('sync:prefetch', $('#sd', body).value === '1');
    const np = { ...prefs, author: $('#sa', body).value.trim(), theme: $('#st', body).value, finger: $('#sf', body).value, pressure: $('#sp', body).value, unit: $('#su', body).value };
    await S.setSetting('prefs', np);
    applyTheme(np.theme);
    toast('Réglages enregistrés');
  },
};
function applyTheme(t) { if (t) document.documentElement.dataset.theme = t; else delete document.documentElement.dataset.theme; }

// ---------- Démarrage ----------
S.onChange(debounce(() => { if (!document.querySelector('.screen')) refresh(); else renderSidebar(); }, 80));
document.addEventListener('gesturestart', e => e.preventDefault());
(async () => {
  const prefs = await S.getSetting('prefs', {});
  applyTheme(prefs.theme);
  await S.requestPersistence();
  await refresh();
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js').catch(e => console.warn('Service worker', e));
  }
  // Fichiers reçus via « Ouvrir avec » / partage (si pris en charge)
  if ('launchQueue' in window) window.launchQueue.setConsumer(async (p) => { for (const h of p.files || []) await importFiles([await h.getFile()], S.ROOT); });
})();

window.addEventListener('pdfipad:refresh', refresh);
