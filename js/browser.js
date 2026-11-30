// Navigateur intégré (iframe) avec signets, et téléchargement direct d'un fichier vers « Téléchargements ».
// Limites d'une web app : beaucoup de sites refusent l'affichage en iframe (X-Frame-Options / CSP)
// et beaucoup de serveurs refusent qu'une autre origine lise leurs fichiers (CORS). On le dit clairement.
import { ROOT, addFile, listFolder, createFolder, getSetting, setSetting, formatSize } from './store.js';
import { h, $, esc, toast, busy, promptDlg, popover, modal, confirmDlg, closeMenus } from './ui.js';
import { icon } from './icons.js';

const SEARCH = 'https://duckduckgo.com/?q=';
const DOWNLOADS = 'Téléchargements';
const LOAD_TIMEOUT = 15000;
const FETCH_TIMEOUT = 30000;

// Sites connus pour refuser l'affichage dans une autre application (hors URL « /embed »).
const FRAME_BLOCKERS = [
  'google.', 'youtube.com', 'facebook.com', 'instagram.com', 'twitter.com', 'x.com', 'linkedin.com', 'github.com',
  'apple.com', 'icloud.com', 'microsoft.com', 'live.com', 'office.com', 'sharepoint.com', 'amazon.', 'paypal.com',
  'whatsapp.com', 'tiktok.com', 'netflix.com', 'dropbox.com',
];

const MIME_EXT = {
  'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp',
  'image/heic': 'heic', 'image/svg+xml': 'svg', 'image/tiff': 'tif', 'video/mp4': 'mp4', 'video/quicktime': 'mov',
  'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/wav': 'wav', 'text/plain': 'txt', 'text/html': 'html', 'text/csv': 'csv',
  'text/markdown': 'md', 'application/json': 'json', 'application/xml': 'xml', 'text/xml': 'xml', 'application/zip': 'zip',
  'application/x-zip-compressed': 'zip', 'application/msword': 'doc', 'application/vnd.ms-excel': 'xls',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
  'application/rtf': 'rtf',
};

// ---------- Dossier « Téléchargements » ----------
export async function getDownloadsFolder() {
  const kids = await listFolder(ROOT);
  const found = kids.find(i => i.kind === 'folder' && i.name.toLowerCase() === DOWNLOADS.toLowerCase());
  return found || createFolder(ROOT, DOWNLOADS);
}

// ---------- Utilitaires ----------
function toUrl(input) {
  const t = String(input || '').trim();
  if (!t) return null;
  if (/^https?:\/\//i.test(t)) {
    try { return new URL(t).href; } catch { return SEARCH + encodeURIComponent(t); }
  }
  if (!/\s/.test(t) && /^(localhost|(\d{1,3}\.){3}\d{1,3}|([a-z0-9¡-￿-]+\.)+[a-z¡-￿]{2,})(:\d+)?([/?#]\S*)?$/i.test(t)) {
    try { return new URL('https://' + t).href; } catch { /* recherche */ }
  }
  return SEARCH + encodeURIComponent(t);
}
function hostOf(url) { try { return new URL(url).hostname; } catch { return ''; } }
function isKnownBlocker(url) {
  let u;
  try { u = new URL(url); } catch { return false; }
  if (/\/embed\b/i.test(u.pathname)) return false;
  const host = u.hostname.toLowerCase();
  return FRAME_BLOCKERS.some(d => d.endsWith('.')
    ? host.startsWith(d) || host.includes('.' + d)
    : host === d || host.endsWith('.' + d));
}
function openInSafari(url) {
  const w = window.open(url || 'https://duckduckgo.com/', '_blank');
  if (w) { try { w.opener = null; } catch { /* rien */ } }
}
async function loadBookmarks() {
  const b = await getSetting('bookmarks', []);
  return Array.isArray(b) ? b.filter(x => x && typeof x.url === 'string') : [];
}

function filenameFromDisposition(cd) {
  if (!cd) return '';
  let m = /filename\*\s*=\s*([^']*)'[^']*'([^;]+)/i.exec(cd);
  if (m) { try { return decodeURIComponent(m[2].trim().replace(/^"|"$/g, '')); } catch { /* suite */ } }
  m = /filename\s*=\s*"([^"]*)"/i.exec(cd) || /filename\s*=\s*([^;]+)/i.exec(cd);
  return m ? m[1].trim() : '';
}
function filenameFromUrl(url) {
  try {
    const u = new URL(url);
    const seg = u.pathname.split('/').filter(Boolean).pop() || '';
    try { return decodeURIComponent(seg); } catch { return seg; }
  } catch { return ''; }
}
function guessName(res, url) {
  const type = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  let name = filenameFromDisposition(res.headers.get('content-disposition')) || filenameFromUrl(res.url || url) || hostOf(url) || 'Téléchargement';
  name = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim().slice(0, 150) || 'Téléchargement';
  if (!/\.[a-z0-9]{1,6}$/i.test(name) && MIME_EXT[type]) name += '.' + MIME_EXT[type];
  return { name, type };
}

// ======================================================================
// Navigateur
// ======================================================================
export function openBrowser() {
  return new Promise(resolve => {
    const screen = h(`<div class="screen browser" role="dialog" aria-modal="true">
      <div class="screen-bar br-bar">
        <button class="icon-btn br-close" aria-label="Fermer">${icon('close')}</button>
        <button class="icon-btn br-back" aria-label="Précédent" disabled>${icon('back')}</button>
        <button class="icon-btn br-fwd" aria-label="Suivant" disabled>${icon('forward')}</button>
        <button class="icon-btn br-reload" aria-label="Recharger" disabled>${icon('refresh')}</button>
        <form class="br-url" autocomplete="off">
          ${icon('search', 18)}
          <input class="br-input" type="text" inputmode="url" enterkeyhint="go" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="Rechercher ou saisir une adresse">
        </form>
        <button class="icon-btn br-star" aria-label="Ajouter aux signets" disabled>${icon('star')}</button>
        <button class="icon-btn br-bms" aria-label="Signets">${icon('bookmark')}</button>
        <button class="icon-btn br-dl" aria-label="Télécharger un fichier">${icon('download')}</button>
        <button class="icon-btn br-safari" aria-label="Ouvrir dans Safari">${icon('external')}</button>
        <button class="icon-btn br-help-btn" aria-label="Aide">${icon('info')}</button>
      </div>
      <div class="br-help hidden">
        <div class="br-help-text">
          <strong>Navigateur intégré : à savoir</strong>
          <p>Beaucoup de sites (Google, réseaux sociaux, banques, messageries…) refusent de s’afficher à l’intérieur d’une autre application : la page reste blanche ou affiche une erreur. Touchez alors « Ouvrir dans Safari ».</p>
          <p>« Télécharger un fichier » ne fonctionne qu’avec une adresse directe vers le fichier, et seulement si le serveur l’autorise (beaucoup refusent). Sinon, téléchargez le fichier dans Safari, puis importez-le ici depuis l’app Fichiers.</p>
          <p>Précédent et Suivant parcourent les adresses ouvertes depuis cette barre ; l’adresse affichée n’est pas mise à jour quand vous suivez un lien dans la page.</p>
        </div>
        <button class="icon-btn br-help-x" aria-label="Masquer l’aide">${icon('close', 18)}</button>
      </div>
      <div class="screen-body br-body">
        <div class="br-progress"></div>
        <div class="br-start"></div>
        <iframe class="br-frame hidden" title="Page web"
          sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads"
          allow="fullscreen; clipboard-write" referrerpolicy="strict-origin-when-cross-origin"></iframe>
        <div class="br-msg hidden"></div>
        <div class="br-note hidden"></div>
      </div>
    </div>`);
    document.body.append(screen);

    const input = $('.br-input', screen), frame = $('.br-frame', screen), start = $('.br-start', screen);
    const msgEl = $('.br-msg', screen), noteEl = $('.br-note', screen), help = $('.br-help', screen);
    const backBtn = $('.br-back', screen), fwdBtn = $('.br-fwd', screen), reloadBtn = $('.br-reload', screen), starBtn = $('.br-star', screen);

    let hist = [], pos = -1, current = '';
    let expecting = false, loadTimer = 0, noteTimer = 0, closed = false;
    let bookmarks = [];

    // ---- État de la barre ----
    function updateBar() {
      backBtn.disabled = pos <= 0;
      fwdBtn.disabled = pos >= hist.length - 1;
      reloadBtn.disabled = !current;
      starBtn.disabled = !current;
      const marked = !!current && bookmarks.some(b => b.url === current);
      starBtn.innerHTML = icon(marked ? 'starFill' : 'star');
      starBtn.classList.toggle('on', marked);
      starBtn.setAttribute('aria-label', marked ? 'Retirer des signets' : 'Ajouter aux signets');
    }
    function setLoading(on) { screen.classList.toggle('br-loading', on); }

    function showMsg(kind) {
      const host = hostOf(current);
      const texts = {
        mixed: ['Page non sécurisée', 'Cette adresse commence par « http:// ». Une web app sécurisée ne peut pas afficher une page non chiffrée.'],
        known: ['Ce site refuse l’affichage intégré', `${host || 'Ce site'} interdit d’être affiché à l’intérieur d’une autre application. Ouvrez-le dans Safari.`],
        refused: ['Le site a refusé l’affichage', `${host || 'Ce site'} interdit son affichage dans une autre application (protection X-Frame-Options ou CSP). Ouvrez-le dans Safari.`],
      };
      const [title, text] = texts[kind] || texts.refused;
      msgEl.innerHTML = `<div class="br-msg-box">
        <div class="br-msg-ic">${icon('globe', 56)}</div>
        <h3>${esc(title)}</h3>
        <p>${esc(text)}</p>
        <div class="br-msg-actions">
          <button class="btn primary br-msg-safari">${icon('external', 20)}<span>Ouvrir dans Safari</span></button>
          ${kind !== 'mixed' ? '<button class="btn br-msg-try">Essayer quand même</button>' : ''}
        </div>
      </div>`;
      $('.br-msg-safari', msgEl).onclick = () => openInSafari(current);
      const tryBtn = $('.br-msg-try', msgEl);
      if (tryBtn) tryBtn.onclick = () => navigate(current, { push: false, force: true });
      msgEl.classList.remove('hidden');
      setLoading(false);
    }
    function hideMsg() { msgEl.classList.add('hidden'); msgEl.replaceChildren(); }

    function showNote(text, ms = 0) {
      clearTimeout(noteTimer);
      noteEl.innerHTML = `<span>${esc(text)}</span>
        <button class="btn small primary br-note-safari">Ouvrir dans Safari</button>
        <button class="icon-btn br-note-x" aria-label="Masquer">${icon('close', 18)}</button>`;
      $('.br-note-safari', noteEl).onclick = () => openInSafari(current);
      $('.br-note-x', noteEl).onclick = hideNote;
      noteEl.classList.remove('hidden');
      if (ms) noteTimer = setTimeout(hideNote, ms);
    }
    function hideNote() { clearTimeout(noteTimer); noteEl.classList.add('hidden'); noteEl.replaceChildren(); }

    // ---- Page d'accueil (signets) ----
    function renderStart() {
      start.innerHTML = `<div class="br-start-inner">
        <div class="br-start-ic">${icon('globe', 64)}</div>
        <h2>Navigateur</h2>
        <p class="br-start-hint">Saisissez une adresse ou des mots-clés dans la barre ci-dessus.</p>
        <div class="br-start-title">Signets</div>
        <div class="br-bm-list"></div>
      </div>`;
      fillBookmarkList($('.br-bm-list', start), false);
    }
    function showStart() {
      frame.classList.add('hidden');
      hideMsg(); hideNote();
      renderStart();
      start.classList.remove('hidden');
    }

    function fillBookmarkList(container, inPopover) {
      container.replaceChildren();
      if (!bookmarks.length) {
        container.append(h('<div class="br-bm-empty">Aucun signet. Ouvrez une page puis touchez l’étoile pour l’ajouter.</div>'));
        return;
      }
      bookmarks.forEach((b, i) => {
        const row = h(`<div class="br-bm-row">
          <button class="br-bm-open">${icon('globe', 20)}<span class="br-bm-txt"><span class="br-bm-name"></span><span class="br-bm-url"></span></span></button>
          <button class="icon-btn br-bm-del" aria-label="Supprimer le signet">${icon('trash', 20)}</button>
        </div>`);
        $('.br-bm-name', row).textContent = b.title || hostOf(b.url) || b.url;
        $('.br-bm-url', row).textContent = hostOf(b.url) || b.url;
        $('.br-bm-open', row).onclick = () => { if (inPopover) closeMenus(); navigate(b.url); };
        $('.br-bm-del', row).onclick = async () => {
          bookmarks.splice(i, 1);
          await setSetting('bookmarks', bookmarks);
          toast('Signet supprimé');
          fillBookmarkList(container, inPopover);
          if (!start.classList.contains('hidden')) renderStart();
          updateBar();
        };
        container.append(row);
      });
    }

    // ---- Navigation ----
    function navigate(url, { push = true, force = false } = {}) {
      if (!url || closed) return;
      start.classList.add('hidden');
      hideMsg(); hideNote();
      if (push) {
        hist = hist.slice(0, pos + 1);
        if (hist[hist.length - 1] !== url) hist.push(url);
        pos = hist.length - 1;
      }
      current = url;
      input.value = url;
      input.classList.remove('stale');
      input.blur();
      updateBar();
      clearTimeout(loadTimer);
      let u;
      try { u = new URL(url); } catch { showMsg('refused'); return; }
      if (location.protocol === 'https:' && u.protocol === 'http:') { frame.classList.add('hidden'); showMsg('mixed'); return; }
      if (!force && isKnownBlocker(url)) { frame.classList.add('hidden'); showMsg('known'); return; }
      frame.classList.remove('hidden');
      expecting = true;
      setLoading(true);
      loadTimer = setTimeout(() => {
        if (!expecting || closed) return;
        setLoading(false);
        showNote('La page ne répond pas, ou ce site refuse l’affichage intégré.');
      }, LOAD_TIMEOUT);
      // replace() évite d'ajouter des entrées à l'historique de l'application elle-même.
      try { frame.contentWindow.location.replace(url); } catch { frame.src = url; }
    }

    function looksBlocked() {
      try {
        const d = frame.contentDocument;   // null pour une page d'un autre site (cas normal)
        if (!d) return false;
        if (d.URL === 'about:blank') return true;
        return !d.body || (!d.body.children.length && !d.body.textContent.trim());
      } catch { return false; }
    }

    frame.addEventListener('load', () => {
      if (closed || !current) return;
      if (expecting) {
        expecting = false;
        clearTimeout(loadTimer);
        setLoading(false);
        if (looksBlocked()) showMsg('refused');
        else showNote('Page blanche ou message d’erreur ? Ce site refuse sans doute l’affichage intégré.', 7000);
      } else {
        // Lien suivi à l'intérieur de la page : son adresse n'est pas lisible depuis l'application.
        input.classList.add('stale');
      }
    });

    // ---- Barre ----
    $('.br-url', screen).addEventListener('submit', e => {
      e.preventDefault();
      const url = toUrl(input.value);
      if (url) navigate(url);
    });
    input.addEventListener('focus', () => setTimeout(() => input.select(), 0));
    backBtn.onclick = () => { if (pos > 0) { pos--; navigate(hist[pos], { push: false }); } };
    fwdBtn.onclick = () => { if (pos < hist.length - 1) { pos++; navigate(hist[pos], { push: false }); } };
    reloadBtn.onclick = () => { if (current) navigate(current, { push: false }); };
    $('.br-safari', screen).onclick = () => openInSafari(current || toUrl(input.value));

    starBtn.onclick = async () => {
      if (!current) return;
      const i = bookmarks.findIndex(b => b.url === current);
      if (i >= 0) {
        bookmarks.splice(i, 1);
        await setSetting('bookmarks', bookmarks);
        toast('Signet supprimé');
      } else {
        const title = await promptDlg('Ajouter un signet', hostOf(current) || current, { ok: 'Ajouter', selectBase: false });
        if (title == null) return;
        bookmarks.push({ title: title.trim() || hostOf(current) || current, url: current, added: Date.now() });
        await setSetting('bookmarks', bookmarks);
        toast('Signet ajouté');
      }
      updateBar();
    };
    $('.br-bms', screen).onclick = e => {
      const wrap = h('<div class="br-bm-pop"><div class="pop-title">Signets</div><div class="br-bm-list"></div></div>');
      fillBookmarkList($('.br-bm-list', wrap), true);
      popover(e.currentTarget, wrap, { align: 'end' });
    };

    async function setHelp(visible) {
      help.classList.toggle('hidden', !visible);
      try { await setSetting('browserHelpHidden', !visible); } catch { /* sans gravité */ }
    }
    $('.br-help-btn', screen).onclick = () => setHelp(help.classList.contains('hidden'));
    $('.br-help-x', screen).onclick = () => setHelp(false);

    $('.br-dl', screen).onclick = () => downloadFlow(current);

    // ---- Fermeture ----
    function close() {
      if (closed) return;
      closed = true;
      clearTimeout(loadTimer); clearTimeout(noteTimer);
      document.removeEventListener('keydown', onKey);
      try { frame.src = 'about:blank'; } catch { /* rien */ }
      screen.remove();
      resolve();
    }
    function onKey(e) {
      if (e.key !== 'Escape' || document.querySelector('.modal-back, .pop-back')) return;
      if (document.activeElement === input) { input.blur(); return; }
      close();
    }
    document.addEventListener('keydown', onKey);
    $('.br-close', screen).onclick = close;

    // ---- Démarrage ----
    showStart();
    updateBar();
    (async () => {
      try {
        bookmarks = await loadBookmarks();
        help.classList.toggle('hidden', !!(await getSetting('browserHelpHidden', false)));
      } catch (e) { console.warn(e); }
      if (closed) return;
      if (!current) renderStart();
      updateBar();
      if (!current) setTimeout(() => { if (!closed && !current) input.focus(); }, 300);
    })();
  });
}

// ======================================================================
// Téléchargement direct
// ======================================================================
function explainFailure(url, title, text) {
  return modal({
    title,
    body: `<p class="dlg-text">${esc(text)}</p>`,
    actions: [
      { label: 'Fermer', value: null },
      { label: 'Ouvrir dans Safari', primary: true, onClick: () => { openInSafari(url); } },
    ],
  });
}

async function downloadFlow(currentUrl) {
  const raw = await promptDlg('Télécharger un fichier', currentUrl || '', {
    ok: 'Télécharger', placeholder: 'https://exemple.fr/document.pdf', selectBase: false, type: 'url',
  });
  if (raw == null || !raw.trim()) return;
  let url;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(raw.trim()) ? raw.trim() : 'https://' + raw.trim()).href;
  } catch {
    toast('Adresse invalide');
    return;
  }
  if (!/^https?:$/.test(new URL(url).protocol)) { toast('Seules les adresses http(s) sont acceptées'); return; }
  if (location.protocol === 'https:' && url.startsWith('http:')) {
    await explainFailure(url, 'Adresse non sécurisée', 'Une web app sécurisée ne peut pas télécharger depuis une adresse « http:// ». Ouvrez-la dans Safari, enregistrez le fichier dans l’app Fichiers, puis importez-le ici.');
    return;
  }
  if (navigator.onLine === false) { toast('Pas de connexion Internet'); return; }

  const b = busy('Connexion…');
  let res;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT);
    try {
      res = await fetch(url, { mode: 'cors', credentials: 'omit', redirect: 'follow', signal: ctrl.signal });
    } finally { clearTimeout(timer); }
  } catch (e) {
    b.close();
    if (e && e.name === 'AbortError') {
      await explainFailure(url, 'Le serveur ne répond pas', 'Le serveur n’a pas répondu à temps. Réessayez plus tard ou ouvrez l’adresse dans Safari.');
    } else {
      await explainFailure(url, 'Téléchargement refusé',
        'Ce site n’autorise pas une web app à récupérer ses fichiers directement (restriction CORS), ou la connexion a échoué. '
        + 'Ouvrez l’adresse dans Safari, enregistrez le fichier dans l’app Fichiers, puis importez-le ici.');
    }
    return;
  }

  try {
    if (!res.ok) {
      b.close();
      await explainFailure(url, 'Téléchargement impossible', `Le serveur a répondu « ${res.status}${res.statusText ? ' ' + res.statusText : ''} ». Le fichier n’existe pas ou demande une connexion : essayez dans Safari.`);
      return;
    }
    const { name, type } = guessName(res, url);
    if (type === 'text/html') {
      b.close();
      const ok = await confirmDlg('Cette adresse renvoie une page web (HTML) et non un fichier. L’enregistrer quand même ?', { title: 'Page web', ok: 'Enregistrer' });
      if (!ok) { try { await res.body?.cancel(); } catch { /* rien */ } return; }
      return await saveResponse(res, name, type, busy('Téléchargement…'));
    }
    return await saveResponse(res, name, type, b);
  } catch (e) {
    console.error(e);
    toast('Téléchargement interrompu : ' + (e.message || e), 4000);
  } finally {
    b.close();
  }
}

async function saveResponse(res, name, type, b) {
  try {
    const total = Number(res.headers.get('content-length')) || 0;
    let blob;
    if (res.body && res.body.getReader) {
      const reader = res.body.getReader();
      const chunks = [];
      let got = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        got += value.byteLength;
        b.set(total ? `Téléchargement… ${Math.min(99, Math.round(got * 100 / total))} %` : `Téléchargement… ${formatSize(got)}`);
      }
      blob = new Blob(chunks, { type: type || '' });
    } else {
      b.set('Téléchargement…');
      blob = await res.blob();
    }
    b.set('Enregistrement…');
    const folder = await getDownloadsFolder();
    const item = await addFile(folder.id, blob, name);
    toast(`« ${item.name} » (${formatSize(item.size)}) enregistré dans ${DOWNLOADS}`, 3500);
    return item;
  } finally {
    b.close();
  }
}
