// Éditeur PDF : affichage, zoom, outils d'annotation, sélection, calques, mesures, recherche.
import { icon } from '../icons.js';
import * as S from '../store.js';
import { $, $$, h, esc, toast, busy, modal, confirmDlg, promptDlg, menu, popover, colorPicker, pickDeviceFiles, shareFiles, debounce, PALETTE, HIGHLIGHT, closeMenus } from '../ui.js';
import { pdfjs, openPdf, viewportTransform, normalizeImage, PAGE_SIZES } from '../pdfcore.js';
import * as M from './model.js';
import { pageSvg, objSvg } from './render.js';
import { exportDoc, bytesGetter } from './export.js';
import { SNAP_MODES, DEFAULT_SNAP, pdfGeometry, annotGeometry, findSnap, markerSvg } from './snap.js';
import * as Sync from '../sync.js';

// ---------- Outils ----------
export const TOOLS = {
  pan: { label: 'Main', icon: 'hand' },
  select: { label: 'Sélection rectangle', icon: 'marquee' },
  lasso: { label: 'Lasso', icon: 'lasso' },
  pen: { label: 'Stylo', icon: 'pen', draw: true },
  highlighter: { label: 'Surligneur', icon: 'highlighter', draw: true },
  eraser: { label: 'Gomme', icon: 'eraser', draw: true },
  text: { label: 'Texte', icon: 'textBox' },
  callout: { label: 'Bulle', icon: 'callout', draw: true },
  note: { label: 'Note', icon: 'note' },
  line: { label: 'Ligne', icon: 'line', draw: true, group: 'shape' },
  arrow: { label: 'Flèche', icon: 'arrow', draw: true, group: 'shape' },
  rect: { label: 'Rectangle', icon: 'rect', draw: true, group: 'shape' },
  ellipse: { label: 'Ellipse', icon: 'ellipse', draw: true, group: 'shape' },
  polygon: { label: 'Polygone', icon: 'polygon', draw: true, group: 'shape', multi: true },
  polyline: { label: 'Polyligne', icon: 'polyline', draw: true, group: 'shape', multi: true },
  cloud: { label: 'Nuage', icon: 'cloud', draw: true, group: 'shape' },
  hlText: { label: 'Surligner le texte', icon: 'aHighlight', draw: true, group: 'markup' },
  underline: { label: 'Souligner', icon: 'aUnderline', draw: true, group: 'markup' },
  strike: { label: 'Barrer', icon: 'aStrike', draw: true, group: 'markup' },
  squiggly: { label: 'Ondulé', icon: 'underline', draw: true, group: 'markup' },
  stamp: { label: 'Tampon', icon: 'stamp' },
  signature: { label: 'Signature', icon: 'signature' },
  image: { label: 'Image', icon: 'image' },
  distance: { label: 'Distance', icon: 'ruler', draw: true, group: 'measure' },
  perimeter: { label: 'Périmètre', icon: 'perimeter', draw: true, group: 'measure', multi: true },
  area: { label: 'Surface', icon: 'area', draw: true, group: 'measure', multi: true },
  calibrate: { label: 'Calibrage', icon: 'calibrate', draw: true, group: 'measure' },
  link: { label: 'Lien', icon: 'link', draw: true },
  sound: { label: 'Son', icon: 'mic' },
  date: { label: 'Date', icon: 'calendar' },
  check: { label: 'Coche', icon: 'checkBox' },
  cross: { label: 'Croix', icon: 'crossBox' },
  redact: { label: 'Biffer', icon: 'redact', draw: true },
};
// Onglets d'outils : [clé, libellé, outils, libellés visibles]
const TABS = [
  ['fav', 'Favoris', []],
  ['annot', 'Annoter', ['hlText', 'underline', 'strike', '|', 'text', 'pen', 'highlighter', 'eraser', '|', 'note', '@shape', 'stamp']],
  ['draw', 'Dessiner', ['pen', 'highlighter', 'eraser', '|', 'callout', 'polyline', 'polygon', 'rect', 'ellipse', 'line', 'arrow', 'cloud']],
  ['measure', 'Mesure', ['calibrate', 'distance', 'area', 'perimeter', '|', '!scale'], true],
  ['insert', 'Insérer', ['!page', 'link', 'image', 'stamp', 'signature', 'sound'], true],
  ['fill', 'Remplir et signer', ['text', 'signature', 'date', 'check', 'cross', 'stamp', 'image'], true],
  ['edit', 'Modifier le PDF', ['text', 'image', 'link', 'redact'], true],
];
const DEFAULT_FAVS = [
  { id: 'f1', tool: 'pen', style: { color: '#1e5ad8', width: 2, opacity: 1 } },
  { id: 'f2', tool: 'pen', style: { color: '#e53935', width: 2, opacity: 1 } },
  { id: 'f3', tool: 'highlighter', style: {} },
  { id: 'f4', tool: 'eraser', style: {} },
  { id: 'f5', tool: 'line', style: { color: '#000000', width: 2, opacity: 1 } },
];
const TOOL_HINTS = {
  hlText: 'Glissez sur le texte du document', underline: 'Glissez sur le texte du document', strike: 'Glissez sur le texte du document',
  select: 'Tracez un rectangle autour des objets, ou touchez un objet', lasso: 'Entourez les objets à sélectionner',
  calibrate: 'Tracez une ligne sur une cote connue du plan, puis saisissez sa longueur réelle',
  link: 'Tracez la zone du lien', redact: 'Tracez les zones à biffer : leur contenu sera supprimé du PDF exporté',
  sound: 'Touchez la page à l’endroit du commentaire audio', date: 'Touchez la page pour insérer la date du jour',
  check: 'Touchez la page pour poser une coche', cross: 'Touchez la page pour poser une croix',
};
// Onglets des documents ouverts (conservés d'une session à l'autre)
let OPEN_TABS = null;
const saveTabs = () => S.setSetting('openTabs', OPEN_TABS.map(t => ({ id: t.id, name: t.name })));
const DEFAULT_STYLES = {
  pen: { color: '#1e88e5', width: 2, opacity: 1 },
  highlighter: { color: '#fff176', width: 14, opacity: .45 },
  eraser: { width: 12 },
  text: { color: '#000000', font: 'sans', size: 14, bold: false, italic: false, underline: false, strike: false, align: 'left', fill: null, border: null, borderWidth: 1 },
  callout: { color: '#000000', font: 'sans', size: 12, bold: false, italic: false, underline: false, strike: false, align: 'left', fill: '#ffffff', border: '#e53935', borderWidth: 1.2 },
  note: { color: '#fdd835' },
  line: { color: '#e53935', width: 2, opacity: 1, dash: 'solid' },
  arrow: { color: '#e53935', width: 2, opacity: 1, dash: 'solid', endArrow: 'open' },
  rect: { color: '#e53935', width: 2, opacity: 1, dash: 'solid', fill: null, fillOpacity: .25 },
  ellipse: { color: '#e53935', width: 2, opacity: 1, dash: 'solid', fill: null, fillOpacity: .25 },
  polygon: { color: '#e53935', width: 2, opacity: 1, dash: 'solid', fill: null, fillOpacity: .25 },
  polyline: { color: '#e53935', width: 2, opacity: 1, dash: 'solid', endArrow: 'none' },
  cloud: { color: '#e53935', width: 1.6, opacity: 1, dash: 'solid', fill: null, fillOpacity: .2 },
  hlText: { color: '#fff176', opacity: .45 }, underline: { color: '#1e88e5', opacity: 1 }, strike: { color: '#e53935', opacity: 1 }, squiggly: { color: '#e53935', opacity: 1 },
  stamp: { opacity: .9 },
  image: { opacity: 1 },
  distance: { color: '#d81b60', width: 1.2, size: 10 }, perimeter: { color: '#00897b', width: 1.2, size: 10 }, area: { color: '#3949ab', width: 1.2, size: 10 },
  calibrate: { color: '#ff6d00', width: 1.2 },
  date: { color: '#000000', font: 'sans', size: 12, bold: false, italic: false, underline: false, strike: false, align: 'left', fill: null, border: null, borderWidth: 1, opacity: 1 },
  check: { color: '#1e5ad8', width: 2, opacity: 1 }, cross: { color: '#e53935', width: 2, opacity: 1 },
  link: {}, sound: {}, redact: {},
};

let ED = null; // éditeur actif (un seul à la fois)

export async function openEditor(item) {
  if (ED) await ED.close();
  if (!OPEN_TABS) OPEN_TABS = await S.getSetting('openTabs', []);
  if (!OPEN_TABS.some(t => t.id === item.id)) { OPEN_TABS.push({ id: item.id, name: item.name }); saveTabs(); }
  else OPEN_TABS.find(t => t.id === item.id).name = item.name;
  const ed = new Editor(item);
  ED = ed;
  await ed.init();
  return ed.closed;
}

class Editor {
  constructor(item) {
    this.item = item;
    this.zoom = 1;
    this.tool = 'pan';
    this.lastTool = { shape: 'rect', markup: 'hlText', measure: 'distance' };
    this.sel = null;            // { pageId, ids:Set }
    this.undoStack = []; this.redoStack = [];
    this.pdfDocs = {};          // clé -> document PDF.js
    this.pageEls = new Map();   // pageId -> { el, canvas, detail, svg, rendered, scale, task }
    this.textCache = new Map(); // pageId -> éléments de texte
    this.assetUrls = new Map();
    this.clipboard = null;
    this.penSeen = false;
    this.dirty = false;
    this.closed = new Promise(r => (this._resolveClosed = r));
  }

  // =====================================================================
  //  Initialisation
  // =====================================================================
  async init() {
    const b = busy('Ouverture…');
    try {
      this.prefs = await S.getSetting('prefs', {});
      this.styles = Object.assign(structuredClone(DEFAULT_STYLES), await S.getSetting('toolStyles', {}));
      for (const k of Object.keys(DEFAULT_STYLES)) this.styles[k] = { ...DEFAULT_STYLES[k], ...(this.styles[k] || {}) };
      // v7 : le nuage passe une fois en tracé continu (main levée), demandé par l'utilisateur
      if (!this.styles.cloud.v7) { this.styles.cloud.shape = 'free'; this.styles.cloud.v7 = 1; }
      this.curStamp = await S.getSetting('curStamp', null);
      this.curSignature = await S.getSetting('curSignature', null);
      this.tab = await S.getSetting('edTab', 'annot');
      this.favs = await S.getSetting('favTools', DEFAULT_FAVS);
      await this.loadState();
      this.buildUi();
      this.layout();
      this.fitWidth();
      const lastPage = this.st.lastPage ? this.st.pages.findIndex(p => p.id === this.st.lastPage) : 0;
      if (lastPage > 0) requestAnimationFrame(() => this.goToPage(lastPage, false));
      this.setTool('pan');
      S.openDocs.add(this.item.id);
      this.watchDriveSync();
    } catch (e) {
      console.error(e);
      b.close();
      toast('Impossible d’ouvrir ce PDF : ' + e.message, 5000);
      this.root && this.root.remove();
      this._resolveClosed(); ED = null;
      return;
    }
    b.close();
  }

  async loadState() {
    let st = await S.getDocState(this.item.id);
    const mainBlobId = st?.mainBlob || this.item.id;
    const mainBlob = await S.getBlob(mainBlobId);
    if (!mainBlob) throw new Error('fichier introuvable');
    this.pdfDocs.main = await openPdf(mainBlob);
    if (!st || !st.pages || !st.pages.length) {
      st = {
        id: this.item.id, v: 1, mainBlob: this.item.id, pages: [], annots: {}, layers: [{ id: 'L1', name: 'Annotations', visible: true, locked: false }],
        activeLayer: 'L1', assets: {}, extDocs: {}, bookmarks: [], scale: null, dirty: false,
      };
      const d = this.pdfDocs.main;
      for (let i = 0; i < d.numPages; i++) {
        const p = await d.getPage(i + 1);
        st.pages.push({ id: M.uid(), src: { t: 'pdf', doc: 'main', i }, view: [...p.view], baseRot: p.rotate, rot: p.rotate });
      }
    }
    st.extDocs ||= {}; st.assets ||= {}; st.bookmarks ||= []; st.annots ||= {};
    for (const [k, bid] of Object.entries(st.extDocs)) {
      const blob = await S.getBlob(bid);
      if (blob) this.pdfDocs[k] = await openPdf(blob);
    }
    this.st = st;
  }

  // =====================================================================
  //  Interface (onglets d'outils comme dans Documents)
  // =====================================================================
  buildUi() {
    const tabs = TABS.map(([k, l]) => `<button class="ed-tab" data-tab="${k}">${esc(l)}</button>`).join('');
    const root = this.root = h(`<div class="screen editor">
      <div class="ed-top">
        <button class="icon-btn" data-a="close" title="Retour aux fichiers">${icon('back')}</button>
        <button class="icon-btn" data-a="pages" title="Pages">${icon('grid')}</button>
        <div class="ed-tabs">${tabs}<button class="ed-tab-plus" data-a="favEdit" title="Personnaliser les Favoris">${icon('plus', 20)}</button></div>
        <button class="icon-btn" data-a="search" title="Rechercher">${icon('search')}</button>
        <button class="icon-btn" data-a="side" title="Signets, sommaire et miniatures">${icon('bookmark')}</button>
        <button class="icon-btn ed-aa" data-a="view" title="Affichage">aA</button>
        <button class="icon-btn" data-a="more" title="Plus">${icon('more')}</button>
      </div>
      <div class="ed-tools">
        <div class="ed-tools-l">
          <button class="tbtn icon-only" data-tool="select" title="Sélection (toucher à nouveau : lasso)">${icon('marquee')}</button>
          <button class="tbtn icon-only" data-tool="pan" title="Lecture / défilement">${icon('hand')}</button>
        </div>
        <div class="ed-tools-c"></div>
        <div class="ed-tools-r">
          <span class="ed-snapgrp"><button class="icon-btn ed-snap" data-a="snap" title="Accrochage aux objets">${icon('snap')}</button><button class="icon-btn ed-snap-opt" data-a="snapOpt" title="Choisir les accroches">${icon('chevronDown', 14)}</button></span>
          <button class="icon-btn" data-a="layers" title="Calques">${icon('layers')}</button>
          <button class="icon-btn" data-a="library" title="Bibliothèque d’outils">${icon('library')}</button>
          <button class="icon-btn ed-finger" data-a="finger" title="Dessin au doigt / Apple Pencil uniquement">${icon('fingerDraw')}</button>
          <button class="icon-btn" data-a="undo" title="Annuler">${icon('undo')}</button>
          <button class="icon-btn" data-a="redo" title="Rétablir">${icon('redo')}</button>
        </div>
      </div>
      <div class="ed-doctabs hidden"></div>
      <div class="ed-body">
        <aside class="ed-side hidden"></aside>
        <div class="ed-scroll"><div class="ed-pages"></div></div>
        <div class="ed-searchbar hidden"></div>
      </div>
      <div class="ed-status"><span class="st-page"></span><span class="ed-name"></span><span class="ed-sub"></span><span class="st-scale"></span><span class="st-zoom"></span>
        <button class="icon-btn small" data-a="zoomOut" title="Zoom arrière">${icon('zoomOut', 18)}</button>
        <button class="icon-btn small" data-a="fit" title="Ajuster à la largeur">${icon('fit', 18)}</button>
        <button class="icon-btn small" data-a="zoomIn" title="Zoom avant">${icon('zoomIn', 18)}</button></div>
    </div>`);
    document.body.append(root);
    this.scroller = $('.ed-scroll', root);
    this.pagesEl = $('.ed-pages', root);
    $('.ed-name', root).textContent = this.item.name;
    root.addEventListener('click', (e) => {
      const tb = e.target.closest('[data-tab]');
      if (tb) { this.tab = tb.dataset.tab; S.setSetting('edTab', this.tab); this.buildToolbar(); return; }
      const lt = e.target.closest('.ed-tools-l [data-tool]');
      if (lt) { this.toolClick(lt.dataset.tool, lt); return; }
      const b = e.target.closest('[data-a]'); if (!b) return;
      const a = b.dataset.a;
      const fn = {
        close: () => this.close(), undo: () => this.undo(), redo: () => this.redo(), side: () => this.toggleSide('bookmarks'),
        search: () => this.toggleSearch(), pages: () => this.openPageManager(), layers: () => this.layersPanel(b), library: () => this.libraryPanel(b),
        more: () => this.moreMenu(b), view: () => this.viewMenu(b), favEdit: () => this.editFavorites(),
        finger: () => this.toggleFinger(), snap: () => this.toggleSnap(), snapOpt: () => this.snapPanel(b),
        zoomIn: () => this.setZoom(this.zoom * 1.25), zoomOut: () => this.setZoom(this.zoom / 1.25), fit: () => this.fitWidth(),
      }[a];
      fn && fn();
    });
    this.buildToolbar();
    this.renderDocTabs();
    this.bindViewer();
    this.updateUndo();
    this.updateStatus();
    this.keyHandler = (e) => this.onKey(e);
    document.addEventListener('keydown', this.keyHandler);
  }

  buildToolbar() {
    for (const b of $$('.ed-tab', this.root)) b.classList.toggle('on', b.dataset.tab === this.tab);
    const bar = $('.ed-tools-c', this.root);
    bar.innerHTML = '';
    const def = TABS.find(t => t[0] === this.tab) || TABS[1];
    const withLabels = !!def[3];
    const items = this.tab === 'fav' ? this.favs.map(f => ({ fav: f })) : def[2].map(x => ({ key: x }));
    for (const it of items) {
      if (it.key === '|') { bar.append(h('<span class="tsep"></span>')); continue; }
      let b;
      if (it.fav) {
        const t = TOOLS[it.fav.tool]; if (!t) continue;
        const c = it.fav.style && it.fav.style.color;
        b = h(`<button class="tbtn" data-fav="${it.fav.id}" data-tool="${it.fav.tool}" title="${esc(t.label)}">${icon(t.icon)}${c ? `<span class="tchip" style="--c:${c}"></span>` : ''}</button>`);
        b.onclick = () => {
          if (this.tool === it.fav.tool && this.activeFav === it.fav.id) { this.openProps(b); return; }
          this.activeFav = it.fav.id;
          if (it.fav.style && Object.keys(it.fav.style).length) this.styles[it.fav.tool] = { ...this.styles[it.fav.tool], ...structuredClone(it.fav.style) };
          this.setTool(it.fav.tool);
        };
      } else if (it.key === '@shape') {
        const cur = this.lastTool.shape;
        b = h(`<button class="tbtn" data-group="shape" title="Formes">${icon('shapes')}<span class="tsub">${icon(TOOLS[cur].icon, 14)}</span></button>`);
        b.onclick = () => this.toolClick(this.lastTool.shape, b);
      } else if (it.key[0] === '!') {
        const act = it.key.slice(1);
        const [ic, lab] = { page: ['insertPage', 'Page'], scale: ['calibrate', 'Échelle'] }[act];
        b = h(`<button class="tbtn ${withLabels ? 'with-label' : ''}" title="${lab}">${icon(ic)}${withLabels ? `<span class="tlabel">${lab}</span>` : ''}</button>`);
        b.onclick = () => act === 'page' ? this.insertPageMenu(b) : this.scaleDialog();
      } else {
        const t = TOOLS[it.key];
        b = h(`<button class="tbtn ${withLabels ? 'with-label' : ''}" data-tool="${it.key}" title="${esc(t.label)}">${icon(t.icon)}${withLabels ? `<span class="tlabel">${esc(t.label)}</span>` : ''}</button>`);
        b.onclick = () => this.toolClick(it.key, b);
      }
      bar.append(b);
    }
    if (this.tab === 'fav') {
      const m = h(`<button class="tbtn" title="Gérer les Favoris">${icon('sliders')}</button>`);
      m.onclick = () => this.editFavorites();
      bar.append(m);
    }
    this.refreshToolbar();
  }
  // Toucher un outil : le sélectionner ; le toucher à nouveau : ouvrir ses réglages
  toolClick(t, btn) {
    if (t === 'select' && (this.tool === 'select' || this.tool === 'lasso')) {
      menu(btn, [
        { label: 'Sélection rectangle', icon: 'marquee', checked: this.tool === 'select', onClick: () => this.setTool('select') },
        { label: 'Sélection au lasso', icon: 'lasso', checked: this.tool === 'lasso', onClick: () => this.setTool('lasso') },
        { sep: true },
        { label: 'Objets entièrement dans la zone', checked: this.selMode() === 'full', onClick: () => this.setSelMode('full') },
        { label: 'Objets touchés par la zone', checked: this.selMode() === 'partial', onClick: () => this.setSelMode('partial') },
      ], { title: 'Sélection' });
      return;
    }
    if (this.tool === t && !['pan', 'image'].includes(t)) { this.openProps(btn); return; }
    this.activeFav = null;
    this.setTool(t);
  }
  refreshToolbar() {
    for (const b of $$('.tbtn[data-tool]', this.root)) {
      const on = b.dataset.tool === this.tool || (b.dataset.tool === 'select' && this.tool === 'lasso');
      b.classList.toggle('on', b.dataset.fav ? on && this.activeFav === b.dataset.fav : on);
    }
    const sl = $('.ed-tools-l [data-tool=select]', this.root);
    if (sl) sl.innerHTML = icon(this.tool === 'lasso' ? 'lasso' : 'marquee');
    for (const b of $$('.tbtn[data-group]', this.root)) {
      b.classList.toggle('on', TOOLS[this.tool].group === 'shape');
      const sub = $('.tsub', b); if (sub) sub.innerHTML = icon(TOOLS[this.lastTool.shape].icon, 14);
    }
    const f = $('.ed-finger', this.root);
    if (f) { f.classList.toggle('on', this.fingerAllowed()); f.innerHTML = icon(this.fingerAllowed() ? 'fingerDraw' : 'pencilOnly'); f.title = this.fingerAllowed() ? 'Dessin au doigt activé' : 'Apple Pencil uniquement (main posée ignorée, deux doigts pour déplacer)'; }
    const sn = $('.ed-snapgrp', this.root);
    if (sn) { const on = this.snapCfg().on; sn.classList.toggle('on', on); $('.ed-snap', sn).title = on ? 'Accrochage aux objets : activé' : 'Accrochage aux objets : désactivé'; }
  }

  // =====================================================================
  //  Accrochage aux objets (façon AutoCAD)
  // =====================================================================
  snapCfg() {
    const s = this.prefs.snap || {};
    return { ...DEFAULT_SNAP, ...s, modes: { ...DEFAULT_SNAP.modes, ...(s.modes || {}) } };
  }
  async saveSnap(cfg) {
    this.prefs.snap = cfg;
    this.refreshToolbar();
    if (!cfg.on) this.clearSnapMark();
    else this.preloadSnap();
    await S.setSetting('prefs', this.prefs);
  }
  async toggleSnap() {
    const cfg = this.snapCfg();
    cfg.on = !cfg.on;
    await this.saveSnap(cfg);
    const n = Object.values(cfg.modes).filter(Boolean).length;
    toast(cfg.on ? `Accrochage activé (${n} type${n > 1 ? 's' : ''} d’accroche) — la flèche à côté du bouton permet de les choisir` : 'Accrochage désactivé', cfg.on ? 3200 : 1800);
  }
  snapPanel(anchor) {
    const glyph = (mode) => `<svg class="snap-glyph" viewBox="0 0 24 24" width="22" height="22">${markerSvg({ mode, x: 12, y: 12 }, 1.1, false)}</svg>`;
    const wrap = h(`<div class="snap-pop"><div class="pop-title">Accrochage aux objets</div>
      <label class="row snap-main"><span><b>Activer l’accrochage</b></span><input type="checkbox" data-k="on"></label>
      <div class="pop-title">Types d’accroche</div>
      <div class="snap-modes">${SNAP_MODES.map(([k, l]) => `<label class="row">${glyph(k)}<span>${l}</span><input type="checkbox" data-m="${k}"></label>`).join('')}</div>
      <div class="snap-all"><button class="btn small" data-all="1">Tout cocher</button><button class="btn small" data-all="0">Tout décocher</button></div>
      <div class="pop-title">S’accrocher sur</div>
      <label class="row"><span>Le plan (dessin du PDF en sous-face)</span><input type="checkbox" data-k="pdf"></label>
      <label class="row"><span>Les annotations de tous les calques visibles</span><input type="checkbox" data-k="annots"></label>
      <p class="snap-help">Pendant le tracé d’une ligne, d’une forme, d’une polyligne, d’une mesure ou le déplacement d’un sommet, le point se colle au repère jaune affiché. Les accroches Perpendiculaire et Tangente partent du point précédent.</p></div>`);
    const cfg = this.snapCfg();
    const sync = () => {
      for (const c of $$('[data-k]', wrap)) c.checked = !!cfg[c.dataset.k];
      for (const c of $$('[data-m]', wrap)) c.checked = !!cfg.modes[c.dataset.m];
    };
    sync();
    wrap.addEventListener('change', (e) => {
      const c = e.target;
      if (c.dataset.k) cfg[c.dataset.k] = c.checked;
      if (c.dataset.m) { cfg.modes[c.dataset.m] = c.checked; if (c.checked) cfg.on = true; }
      sync(); this.saveSnap(cfg);
    });
    for (const b of $$('[data-all]', wrap)) b.onclick = () => { for (const [k] of SNAP_MODES) cfg.modes[k] = b.dataset.all === '1'; if (b.dataset.all === '1') cfg.on = true; sync(); this.saveSnap(cfg); };
    popover(anchor, wrap, { align: 'end' });
  }
  // L'accrochage s'applique aux outils qui posent des points précis
  snapTool(t = this.tool) {
    if (['line', 'arrow', 'distance', 'calibrate', 'rect', 'ellipse', 'polygon', 'polyline', 'perimeter', 'area'].includes(t)) return true;
    return t === 'cloud' && this.styles.cloud?.shape !== 'free' && this.styles.cloud?.shape !== undefined;
  }
  snapping(kind) {
    if (!this.snapCfg().on) return false;
    if (kind === 'handle') return true;
    return this.snapTool();
  }
  // Géométrie vectorielle du plan PDF (lue une fois par page, en arrière-plan)
  pdfGeo(pageId, pe) {
    const pg = this.st.pages.find(p => p.id === pageId);
    if (!pg || pg.src.t !== 'pdf' || !this.pdfDocs[pg.src.doc]) return null;
    const key = pe.key + ':' + pg.view.join(',');
    this.snapCache ||= new Map();
    const c = this.snapCache.get(key);
    if (c) { if (c.geo) { this.snapCache.delete(key); this.snapCache.set(key, c); } return c.geo || null; }
    const entry = { geo: null };
    this.snapCache.set(key, entry);
    const t0 = performance.now();
    const slow = setTimeout(() => toast('Accrochage : lecture du dessin du plan…', 2000), 700);
    (async () => {
      try {
        const page = await this.pdfDocs[pg.src.doc].getPage(pg.src.i + 1);
        entry.geo = await pdfGeometry(page, pg, pe.w, pe.h);
      } catch (e) { console.warn('Accrochage : lecture du plan impossible', e); entry.geo = annotGeometry([], pe.w, pe.h); }
      clearTimeout(slow);
      if (performance.now() - t0 > 700) toast('Accrochage prêt sur ce plan', 1500);
      // on garde la géométrie de quelques pages seulement (mémoire de l'iPad)
      while (this.snapCache.size > 4) this.snapCache.delete(this.snapCache.keys().next().value);
    })();
    return null;
  }
  preloadSnap() {
    if (!this.snapCfg().on || !this.snapCfg().pdf) return;
    const pg = this.st.pages[this.currentPageIndex()];
    const pe = pg && this.pageEls.get(pg.id);
    if (pe) this.pdfGeo(pg.id, pe);
  }
  snapGeos(pageId, pe, exclude) {
    const cfg = this.snapCfg(), out = [];
    if (cfg.pdf) out.push(this.pdfGeo(pageId, pe));
    if (cfg.annots) {
      const exKey = exclude ? [...exclude].join(',') : '';
      if (!pe.snapAnn || pe.snapAnnEx !== exKey) {
        const vis = new Set(this.st.layers.filter(L => L.visible).map(L => L.id)), first = this.st.layers[0].id;
        const objs = this.annots(pageId).filter(o => vis.has(o.layer || first) && !(exclude && exclude.has(o.id)));
        pe.snapAnn = annotGeometry(objs, pe.w, pe.h); pe.snapAnnEx = exKey;
      }
      out.push(pe.snapAnn);
    }
    return out;
  }
  // Point accroché (ou le point d'origine s'il n'y a rien à proximité) + repère jaune
  snapAt(pageId, pe, x, y, { base, exclude, touch } = {}) {
    const R = (touch ? 24 : 14) / this.zoom;
    const m = findSnap(this.snapGeos(pageId, pe, exclude), [x, y], R, this.snapCfg().modes, base);
    this.drawSnapMark(pe, m);
    return m ? [m.x, m.y] : [x, y];
  }
  drawSnapMark(pe, m) {
    if (this._snapPe && this._snapPe !== pe) this.clearSnapMark();
    let el = pe.ui.querySelector('.snap-layer');
    if (!el) { el = document.createElementNS('http://www.w3.org/2000/svg', 'g'); el.setAttribute('class', 'snap-layer'); }
    pe.ui.append(el); // toujours au premier plan
    el.innerHTML = m ? markerSvg(m, 1 / this.zoom) : '';
    this._snapPe = pe;
  }
  clearSnapMark() {
    if (this._snapPe) this._snapPe.ui.querySelectorAll('.snap-layer').forEach(e => e.remove());
    this._snapPe = null;
  }
  // Point de départ des accroches Perpendiculaire / Tangente pour une poignée déplacée
  handleBase(g) {
    const o = this.selObjs()[0]; if (!o || g.which[0] !== 'p') return null;
    const i = +g.which.slice(1);
    if (o.type === 'line') return i === 0 ? [o.x2, o.y2] : [o.x1, o.y1];
    const P = o.points; if (!P || P.length < 2) return null;
    return i > 0 ? P[i - 1] : (M.isClosedShape(o) ? P[P.length - 1] : P[1]);
  }
  // Survol (souris, ou Apple Pencil qui survole l'écran) : affiche l'accroche avant de poser le point
  hoverSnap(e) {
    if (e.pointerType === 'touch' || !this.snapping()) { if (this._snapPe) this.clearSnapMark(); return null; }
    const hit = this.multi ? { id: this.multi.pageId, pe: this.multi.pe } : this.pageAt(e.clientX, e.clientY);
    if (!hit) { this.clearSnapMark(); return null; }
    const [x, y] = this.toPage(hit.pe, e.clientX, e.clientY);
    const base = this.multi && this.multi.pts.length ? this.multi.pts[this.multi.pts.length - 1] : null;
    return this.snapAt(hit.id, hit.pe, x, y, { base });
  }
  // Sélection totale (objet entièrement inclus) ou partielle (objet touché par la zone)
  selMode() { return this.prefs.selMode === 'partial' ? 'partial' : 'full'; }
  async setSelMode(m) {
    this.prefs.selMode = m;
    await S.setSetting('prefs', this.prefs);
    this.renderProps();
    toast(m === 'partial' ? 'Sélection : tout objet touché par la zone' : 'Sélection : objets entièrement dans la zone');
  }
  fingerAllowed() {
    const m = this.prefs.finger || 'auto';
    // « auto » : dès qu'un Apple Pencil a servi sur cet appareil, le doigt ne dessine plus
    return m === 'on' || (m === 'auto' && !this.penSeen && !this.prefs.penSeen);
  }
  // Mode Apple Pencil hors outil Main : la main posée ne fait rien, deux doigts déplacent et zooment
  palmMode() { return !this.fingerAllowed() && this.tool !== 'pan'; }
  async toggleFinger() {
    const cur = this.fingerAllowed();
    this.prefs.finger = cur ? 'off' : 'on';
    await S.setSetting('prefs', this.prefs);
    this.refreshToolbar();
    toast(cur ? 'Apple Pencil uniquement : la main posée est ignorée — déplacez et zoomez à deux doigts' : 'Dessin au doigt activé : un doigt dessine, deux doigts déplacent et zooment', 3500);
  }

  setTool(t) {
    this.finishMulti();
    this.clearSnapMark();
    this.commitTextEdit();
    if (this.propsPop) { this.propsPop.close(); this.propsPop = null; }
    if (t !== 'select' && t !== 'lasso' && t !== 'pan') this.clearSelection();
    if (TOOLS[t].group) this.lastTool[TOOLS[t].group] = t;
    this.tool = t;
    this.refreshToolbar();
    this.renderProps();
    this.scroller.dataset.tool = t;
    if (this.snapCfg().on && this.snapTool(t)) this.preloadSnap();
    if (TOOLS[t].group === 'markup') { const i = this.currentPageIndex(); for (const pg of this.st.pages.slice(Math.max(0, i - 1), i + 2)) this.ensureText(pg.id); }
    const hint = TOOL_HINTS[t];
    if (hint && !this._hinted?.has(t)) { (this._hinted ||= new Set()).add(t); toast(hint, 3200); }
    if (t === 'image') { this.insertImage(); this.setTool('select'); return; }
    if (t === 'signature' && !this.curSignature) this.signaturePicker();
    if (t === 'stamp' && !this.curStamp) this.stampPicker();
  }

  // ---------- Favoris ----------
  async editFavorites() {
    const favs = await S.getSetting('favTools', DEFAULT_FAVS);
    const body = h(`<div><p class="dlg-text">Les Favoris regroupent vos outils préférés, avec leurs réglages. Ajoutez-en ici, ou avec l’étoile ☆ de la fenêtre de réglages d’un outil.</p><div class="fav-list"></div>
      <div class="lib-sec">Ajouter un outil</div><div class="fav-add"></div></div>`);
    const render = () => {
      const list = $('.fav-list', body); list.innerHTML = '';
      if (!favs.length) list.innerHTML = '<div class="side-empty">Aucun favori.</div>';
      favs.forEach((f, i) => {
        const t = TOOLS[f.tool]; if (!t) return;
        const c = f.style && f.style.color;
        const row = h(`<div class="lib-row"><span class="lib-ic" style="color:${c || 'inherit'}">${icon(t.icon, 22)}</span><span class="lib-name">${esc(t.label)}<em>${c ? c : ''}${f.style && f.style.width ? ' · ' + fmt(f.style.width) + ' pt' : ''}</em></span>
          <button class="icon-btn small" data-m="up">${icon('chevronDown', 16, 'style="transform:rotate(180deg)"')}</button><button class="icon-btn small" data-m="del">${icon('trash', 16)}</button></div>`);
        row.onclick = (e) => {
          const m = e.target.closest('[data-m]')?.dataset.m;
          if (m === 'del') favs.splice(i, 1);
          else if (m === 'up' && i > 0) [favs[i - 1], favs[i]] = [favs[i], favs[i - 1]];
          render();
        };
        list.append(row);
      });
    };
    const add = $('.fav-add', body);
    add.classList.add('fav-grid');
    for (const [k, t] of Object.entries(TOOLS)) {
      if (['pan', 'select', 'lasso'].includes(k)) continue;
      const b = h(`<button class="fav-cand" title="${esc(t.label)}">${icon(t.icon, 22)}<span>${esc(t.label)}</span></button>`);
      b.onclick = () => { favs.push({ id: M.uid(), tool: k, style: structuredClone(this.styles[k] || {}) }); render(); };
      add.append(b);
    }
    render();
    const ok = await modal({ title: 'Favoris', body, wide: true, actions: [{ label: 'Annuler', value: false }, { label: 'Enregistrer', primary: true, value: true }] });
    if (!ok) return;
    await S.setSetting('favTools', favs);
    this.favs = favs;
    this.tab = 'fav'; S.setSetting('edTab', 'fav');
    this.buildToolbar();
  }

  // ---------- Onglets des documents ouverts ----------
  renderDocTabs() {
    const bar = $('.ed-doctabs', this.root);
    bar.classList.toggle('hidden', OPEN_TABS.length < 2);
    bar.innerHTML = '';
    for (const it of OPEN_TABS) {
      const t = h(`<div class="dtab ${it.id === this.item.id ? 'on' : ''}"><span>${esc(it.name.replace(/\.pdf$/i, ''))}</span><button class="dtab-x" title="Fermer l’onglet">${icon('close', 16)}</button></div>`);
      t.onclick = async (e) => {
        if (e.target.closest('.dtab-x')) { await this.closeTab(it); return; }
        if (it.id !== this.item.id) this.switchTo(it);
      };
      bar.append(t);
    }
  }
  async switchTo(item) {
    const fresh = await S.getItem(item.id);
    if (!fresh || fresh.trashed) { OPEN_TABS.splice(OPEN_TABS.findIndex(x => x.id === item.id), 1); saveTabs(); this.renderDocTabs(); return; }
    this._switching = true;
    await this.close();
    openEditor(fresh);
  }
  async closeTab(it) {
    const i = OPEN_TABS.findIndex(x => x.id === it.id);
    if (i >= 0) OPEN_TABS.splice(i, 1);
    saveTabs();
    if (it.id !== this.item.id) { this.renderDocTabs(); return; }
    const next = OPEN_TABS[Math.max(0, i - 1)];
    if (next) await this.switchTo(next); else await this.close();
  }

  // ---------- Menus Insérer > Page et Affichage (aA) ----------
  insertPageMenu(anchor) {
    const at = this.currentPageIndex() + 1;
    menu(anchor, [
      { label: 'Page vierge après la page actuelle', icon: 'insertPage', onClick: () => { const p = this.insertBlank(at); this.goToPage(at); toast('Page ajoutée'); return p; } },
      { label: 'Depuis l’app Fichiers (PDF, images)', icon: 'upload', onClick: async () => { const f = await pickDeviceFiles({ accept: 'application/pdf,image/*', multiple: true }); if (f.length) { await this.insertFromFiles(at, f); this.goToPage(at); } } },
      { label: 'Prendre une photo', icon: 'camera', onClick: async () => { const f = await pickDeviceFiles({ accept: 'image/*', multiple: false, capture: 'environment' }); if (f.length) { await this.insertFromFiles(at, f); this.goToPage(at); } } },
      { sep: true },
      { label: 'Gérer les pages…', icon: 'pages', onClick: () => this.openPageManager() },
    ], { title: 'Insérer une page' });
  }
  viewMenu(anchor) {
    const night = this.pagesEl.classList.contains('night');
    menu(anchor, [
      { label: 'Ajuster à la largeur', icon: 'fit', onClick: () => this.fitWidth() },
      { label: 'Page entière', icon: 'fit', onClick: () => this.fitPage() },
      { label: 'Zoom 100 %', icon: 'zoomIn', onClick: () => this.setZoom(1) },
      { sep: true },
      { label: 'Mode nuit (pages inversées)', icon: 'eye', checked: night, onClick: () => this.pagesEl.classList.toggle('night') },
      { label: 'Masquer les annotations', icon: 'eyeOff', checked: this.pagesEl.classList.contains('hide-annots'), onClick: () => this.pagesEl.classList.toggle('hide-annots') },
      { label: 'Miniatures des pages', icon: 'sidebar', onClick: () => this.toggleSide('thumbs') },
      { sep: true },
      { label: 'Stylet et saisie…', icon: 'pen', onClick: () => this.penSettings() },
    ], { title: 'Affichage', align: 'end' });
  }

  // =====================================================================
  //  Mise en page et rendu des pages
  // =====================================================================
  pageSize(pg) { const v = viewportTransform(pg.view, pg.rot); return { w: v.width, h: v.height }; }

  layout(annots = true) {
    const keep = new Set(this.st.pages.map(p => p.id));
    for (const [id, pe] of this.pageEls) if (!keep.has(id)) { this.freePage(pe); pe.el.remove(); this.pageEls.delete(id); }
    this.st.pages.forEach((pg, i) => {
      let pe = this.pageEls.get(pg.id);
      let fresh = false;
      if (!pe) {
        fresh = true;
        const el = h(`<div class="pg" data-id="${pg.id}"><canvas class="pg-canvas"></canvas><canvas class="pg-detail"></canvas><svg class="pg-svg" xmlns="http://www.w3.org/2000/svg"></svg><svg class="pg-ui" xmlns="http://www.w3.org/2000/svg"></svg><div class="pg-num"></div></div>`);
        pe = { el, canvas: $('.pg-canvas', el), detail: $('.pg-detail', el), svg: $('.pg-svg', el), ui: $('.pg-ui', el), rendered: 0, key: '' };
        this.pageEls.set(pg.id, pe);
        this.io.observe(el);
      }
      const { w, h: hh } = this.pageSize(pg);
      pe.w = w; pe.h = hh;
      pe.el.style.width = w * this.zoom + 'px';
      pe.el.style.height = hh * this.zoom + 'px';
      for (const s of [pe.svg, pe.ui]) { s.setAttribute('viewBox', `0 0 ${w} ${hh}`); }
      $('.pg-num', pe.el).textContent = i + 1;
      if (this.pagesEl.children[i] !== pe.el) this.pagesEl.insertBefore(pe.el, this.pagesEl.children[i] || null);
      const key = `${pg.src.t}:${pg.src.doc || pg.src.asset}:${pg.src.i}:${pg.rot}`;
      if (pe.key !== key) { pe.key = key; pe.rendered = 0; pe.detail.style.display = 'none'; }
      if (annots || fresh) this.renderAnnots(pg.id);
    });
    this.scheduleRender();
  }

  bindViewer() {
    this.io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        const pe = this.pageEls.get(e.target.dataset.id);
        if (pe) pe.visible = e.isIntersecting;
      }
      this.scheduleRender();
    }, { root: this.scroller, rootMargin: '150% 0px' });

    this.scroller.addEventListener('scroll', () => {
      // le menu contextuel de la sélection suit la page : masqué pendant le défilement, replacé ensuite
      if (this.sel) { $$('.sel-menu', this.root).forEach(x => x.remove()); clearTimeout(this._selT); this._selT = setTimeout(() => this.renderAllSelection(), 160); }
      this.updateStatus(); this.scheduleDetail(); this.st.lastPage = this.st.pages[this.currentPageIndex()]?.id; }, { passive: true });
    window.addEventListener('resize', this.onResize = debounce(() => this.scheduleRender(), 200));

    // --- Pincement (tactile) : zoom + déplacement à deux doigts
    // Sur iPad, l'Apple Pencil est aussi un « toucher » (touchType 'stylus') : la main posée + le Pencil
    // ne doivent jamais être pris pour un pincement. Seuls deux vrais doigts déplacent / zooment.
    const sc = this.scroller;
    let pinch = null;
    const isPalm = t => (t.radiusX || 0) > 32; // grande surface de contact : paume, pas un doigt
    const fingers = tl => [...tl].filter(t => t.touchType !== 'stylus' && !isPalm(t));
    const hasStylus = tl => [...tl].some(t => t.touchType === 'stylus');
    const byId = (tl, id) => [...tl].find(t => t.identifier === id);
    const abortPinch = () => { pinch = null; this.pagesEl.style.transform = ''; this.pagesEl.style.transformOrigin = ''; };
    this.abortPinch = () => { if (pinch) abortPinch(); };
    sc.addEventListener('touchstart', (e) => {
      const t = e.touches;
      // le Pencil est posé (ou un trait au Pencil est en cours) : rien ne doit bouger
      if (hasStylus(t) || this.gesture?.type === 'pen') {
        if (pinch) abortPinch();
        if (t.length > 1 || this.palmMode() || this.wantsTouch(t[t.length - 1])) e.preventDefault();
        return;
      }
      const f = fingers(t);
      if (f.length >= 2) {
        e.preventDefault();
        if (pinch) return;
        if (this.gesture && this.gesture.type !== 'pen') this.cancelGesture();
        const [a, b] = f, r = sc.getBoundingClientRect();
        const cx = (a.clientX + b.clientX) / 2 - r.left, cy = (a.clientY + b.clientY) / 2 - r.top;
        pinch = { ids: [a.identifier, b.identifier], d0: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) || 1, cx0: cx, cy0: cy, cx, cy, s: 1, sl: sc.scrollLeft, stp: sc.scrollTop };
        this.pagesEl.style.transformOrigin = `${cx + sc.scrollLeft}px ${cy + sc.scrollTop}px`;
        return;
      }
      // mode Apple Pencil : la main (un doigt, la paume) ne fait pas défiler la page
      if (t.length >= 1 && (this.palmMode() || (t.length === 1 && this.wantsTouch(t[0])))) e.preventDefault();
      this._palm0 = t.length === 1 && this.palmMode() ? { x: t[0].clientX, y: t[0].clientY, t: performance.now() } : null;
    }, { passive: false });
    sc.addEventListener('touchmove', (e) => {
      if (!pinch) {
        if ((this.gesture && this.gesture.touchLock) || this.palmMode() || hasStylus(e.touches)) e.preventDefault();
        // un doigt qui glisse franchement sans Pencil : on explique comment déplacer la page (une fois)
        const p0 = this._palm0, t0 = e.touches[0];
        if (p0 && !this._palmHinted && e.touches.length === 1 && !hasStylus(e.touches) && !this.gesture && Math.hypot(t0.clientX - p0.x, t0.clientY - p0.y) > 80 && performance.now() - p0.t < 1200) {
          this._palmHinted = true;
          toast('Mode Apple Pencil : la main est ignorée. Déplacez et zoomez à deux doigts, ou prenez l’outil Main.', 4000);
        }
        return;
      }
      e.preventDefault();
      if (hasStylus(e.touches)) { abortPinch(); return; }
      const a = byId(e.touches, pinch.ids[0]), b = byId(e.touches, pinch.ids[1]);
      if (!a || !b) return;
      const r = sc.getBoundingClientRect();
      const d = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
      pinch.s = Math.max(0.1 / this.zoom, Math.min(16 / this.zoom, d / pinch.d0));
      pinch.cx = (a.clientX + b.clientX) / 2 - r.left; pinch.cy = (a.clientY + b.clientY) / 2 - r.top;
      this.pagesEl.style.transform = `translate(${pinch.cx - pinch.cx0}px, ${pinch.cy - pinch.cy0}px) scale(${pinch.s})`;
    }, { passive: false });
    const endPinch = (e) => {
      if (!pinch || (byId(e.touches, pinch.ids[0]) && byId(e.touches, pinch.ids[1]))) return;
      const p = pinch; pinch = null;
      this.pagesEl.style.transform = ''; this.pagesEl.style.transformOrigin = '';
      // point de contenu sous le centre initial → doit se retrouver sous le centre final
      const contentX = (p.cx0 + p.sl) / this.zoom, contentY = (p.cy0 + p.stp) / this.zoom;
      this.setZoom(this.zoom * p.s, { contentX, contentY, screenX: p.cx, screenY: p.cy, rawOffset: true });
    };
    sc.addEventListener('touchend', endPinch);
    sc.addEventListener('touchcancel', endPinch);
    // Trackpad / molette + Ctrl (ordinateur)
    sc.addEventListener('wheel', (e) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      const r = sc.getBoundingClientRect();
      const sx = e.clientX - r.left, sy = e.clientY - r.top;
      this.setZoom(this.zoom * Math.exp(-e.deltaY * 0.01), { screenX: sx, screenY: sy });
    }, { passive: false });

    // --- Stylet / doigt / souris
    sc.addEventListener('pointerdown', (e) => this.onDown(e));
    sc.addEventListener('pointermove', (e) => this.onMove(e));
    sc.addEventListener('pointerup', (e) => this.onUp(e));
    sc.addEventListener('pointercancel', (e) => this.onCancel(e));
    // lever reçu hors de la zone du document (barre d'outils, message…) : le geste se termine quand même
    this._winUp = (e) => { if (this.gesture && this.gesture.id === e.pointerId) (e.type === 'pointerup' ? this.onUp(e) : this.onCancel(e)); };
    window.addEventListener('pointerup', this._winUp);
    window.addEventListener('pointercancel', this._winUp);
    sc.addEventListener('dblclick', (e) => this.onDouble(e));
    sc.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  // Le toucher (doigt ou stylet) doit-il être capturé par l'outil plutôt que faire défiler ?
  wantsTouch(touch) {
    const stylus = touch.touchType === 'stylus';
    if (stylus) this.penSeen = true;
    const t = TOOLS[this.tool];
    const onSel = this.sel && this.hitSelection(touch.clientX, touch.clientY);
    if (onSel) return true;
    if (this.tool === 'pan') return false;
    if (this.tool === 'select' || this.tool === 'lasso') return stylus || this.fingerAllowed() || this.tool === 'lasso';
    if (t.draw) return stylus || this.fingerAllowed();
    return false;
  }

  scheduleRender() {
    if (this._rq) return;
    this._rq = requestAnimationFrame(() => { this._rq = null; this.renderVisible(); });
  }
  async renderVisible() {
    const dpr = window.devicePixelRatio || 1;
    const MAX_PIX = 10e6;
    for (const pg of this.st.pages) {
      const pe = this.pageEls.get(pg.id);
      if (!pe) continue;
      if (!pe.visible) { if (pe.rendered) this.freePage(pe); continue; }
      let scale = this.zoom * dpr;
      const area = pe.w * pe.h * scale * scale;
      if (area > MAX_PIX) scale = Math.sqrt(MAX_PIX / (pe.w * pe.h));
      if (pe.rendered && Math.abs(pe.rendered - scale) / scale < 0.15) continue;
      this.renderPage(pg, pe, scale);
    }
    this.scheduleDetail();
  }
  freePage(pe) {
    if (pe.task) { pe.task.cancel(); pe.task = null; }
    pe.canvas.width = pe.canvas.height = 0; pe.rendered = 0;
    pe.detail.width = pe.detail.height = 0; pe.detail.style.display = 'none'; pe.dkey = '';
  }
  async renderPage(pg, pe, scale) {
    if (pe.task) { pe.task.cancel(); pe.task = null; }
    const token = (pe.token = (pe.token || 0) + 1);
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(pe.w * scale)); c.height = Math.max(1, Math.round(pe.h * scale));
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
    try {
      if (pg.src.t === 'pdf') {
        const doc = this.pdfDocs[pg.src.doc];
        const page = await doc.getPage(pg.src.i + 1);
        if (token !== pe.token) return;
        const vp = page.getViewport({ scale, rotation: pg.rot });
        pe.task = page.render({ canvasContext: ctx, viewport: vp, annotationMode: 1 });
        await pe.task.promise;
      } else if (pg.src.t === 'img') {
        const img = await this.assetImage(pg.src.asset);
        this.drawRotatedImage(ctx, img, pg, scale);
      }
      if (token !== pe.token) return;
      pe.canvas.width = c.width; pe.canvas.height = c.height;
      pe.canvas.getContext('2d').drawImage(c, 0, 0);
      pe.rendered = scale;
      pe.task = null;
    } catch (e) {
      if (e && e.name === 'RenderingCancelledException') return;
      console.warn('Rendu page', e);
    } finally {
      freeCanvas(c); // Safari (iPad) ne libère la mémoire d'un canvas que si on le vide explicitement
    }
  }
  drawRotatedImage(ctx, img, pg, scale) {
    const W = (pg.view[2] - pg.view[0]) * scale, H = (pg.view[3] - pg.view[1]) * scale;
    ctx.save();
    const r = ((pg.rot % 360) + 360) % 360;
    if (r === 90) { ctx.translate(H, 0); ctx.rotate(Math.PI / 2); }
    else if (r === 180) { ctx.translate(W, H); ctx.rotate(Math.PI); }
    else if (r === 270) { ctx.translate(0, W); ctx.rotate(-Math.PI / 2); }
    ctx.drawImage(img, 0, 0, W, H);
    ctx.restore();
  }
  async assetImage(id) {
    if (!this._imgCache) this._imgCache = {};
    if (this._imgCache[id]) return this._imgCache[id];
    const img = new Image(); img.src = this.st.assets[id]; await img.decode();
    return (this._imgCache[id] = img);
  }
  assetUrl(id) {
    if (!this.assetUrls.has(id)) {
      const url = this.st.assets[id];
      if (!url) return '';
      try {
        const bin = atob(url.slice(url.indexOf(',') + 1)), u8 = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
        this.assetUrls.set(id, URL.createObjectURL(new Blob([u8], { type: url.slice(5, url.indexOf(';')) })));
      } catch { this.assetUrls.set(id, url); }
    }
    return this.assetUrls.get(id);
  }

  // Rendu haute définition de la zone visible quand le zoom dépasse la résolution de base
  scheduleDetail() {
    clearTimeout(this._dt);
    this._dt = setTimeout(() => this.renderDetail(), 180);
  }
  async renderDetail() {
    const dpr = window.devicePixelRatio || 1;
    const want = this.zoom * dpr;
    const sr = this.scroller.getBoundingClientRect();
    for (const pg of this.st.pages) {
      const pe = this.pageEls.get(pg.id);
      if (!pe || !pe.visible || !pe.rendered || pg.src.t !== 'pdf') { if (pe) pe.detail.style.display = 'none'; continue; }
      if (pe.rendered >= want * 0.95) { pe.detail.style.display = 'none'; continue; }
      const r = pe.el.getBoundingClientRect();
      const x1 = Math.max(r.left, sr.left), y1 = Math.max(r.top, sr.top), x2 = Math.min(r.right, sr.right), y2 = Math.min(r.bottom, sr.bottom);
      if (x2 <= x1 || y2 <= y1) { pe.detail.style.display = 'none'; continue; }
      const rx = x1 - r.left, ry = y1 - r.top, rw = x2 - x1, rh = y2 - y1;
      // zone déjà rendue au même zoom : rien à refaire
      const dkey = [want, pg.rot, pe.key, Math.round(rx), Math.round(ry), Math.round(rw), Math.round(rh)].join(':');
      if (pe.dkey === dkey && pe.detail.style.display === 'block') continue;
      const token = (pe.dtoken = (pe.dtoken || 0) + 1);
      const page = await this.pdfDocs[pg.src.doc].getPage(pg.src.i + 1);
      if (token !== pe.dtoken) continue;
      const vp = page.getViewport({ scale: want, rotation: pg.rot });
      const c = document.createElement('canvas');
      c.width = Math.round(rw * dpr); c.height = Math.round(rh * dpr);
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
      try {
        if (pe.dtask) pe.dtask.cancel();
        pe.dtask = page.render({ canvasContext: ctx, viewport: vp, transform: [1, 0, 0, 1, -rx * dpr, -ry * dpr], annotationMode: 1 });
        await pe.dtask.promise;
        if (token !== pe.dtoken) continue;
        const d = pe.detail;
        d.width = c.width; d.height = c.height;
        d.getContext('2d').drawImage(c, 0, 0);
        Object.assign(d.style, { display: 'block', left: rx + 'px', top: ry + 'px', width: rw + 'px', height: rh + 'px' });
        pe.dkey = dkey;
      } catch (e) { continue; }
      finally { freeCanvas(c); }
    }
  }

  renderAnnots(pageId) {
    const pe = this.pageEls.get(pageId);
    if (!pe) return;
    pe.snapAnn = null; // géométrie d'accrochage des annotations à recalculer
    const pg = this.st.pages.find(p => p.id === pageId);
    const ctx = { assetUrl: id => this.assetUrl(id), scaleFor: () => pg.scale || this.st.scale };
    const skip = this.editing && this.editing.pageId === pageId ? this.editing.obj.id : null;
    pe.svg.innerHTML = pageSvg(this.st.annots[pageId] || [], this.st.layers, ctx, { skip });
    if (skip && this.editing.obj.type === 'callout') {
      // pendant l'édition : on garde la flèche de la bulle visible
      pe.svg.insertAdjacentHTML('beforeend', objSvg({ ...this.editing.obj, text: '' }, ctx));
    }
    this.renderSelectionUi(pageId);
  }

  // =====================================================================
  //  Zoom et navigation
  // =====================================================================
  setZoom(z, { contentX, contentY, screenX, screenY, rawOffset } = {}) {
    z = Math.max(0.1, Math.min(16, z));
    const sc = this.scroller;
    if (screenX == null) { screenX = sc.clientWidth / 2; screenY = sc.clientHeight / 2; }
    if (contentX == null) { contentX = (sc.scrollLeft + screenX) / this.zoom; contentY = (sc.scrollTop + screenY) / this.zoom; }
    this.zoom = z;
    this.commitTextEdit();
    this.layout(false);
    sc.scrollLeft = contentX * z - screenX;
    sc.scrollTop = contentY * z - screenY;
    this.updateStatus();
    this.renderAllSelection();
  }
  fitWidth() {
    const pg = this.st.pages[this.currentPageIndex()] || this.st.pages[0];
    if (!pg) return;
    const { w } = this.pageSize(pg);
    const avail = this.scroller.clientWidth - 48;
    const idx = this.currentPageIndex();
    this.zoom = Math.max(0.1, avail / w);
    this.layout();
    this.goToPage(idx, false);
    this.updateStatus();
  }
  fitPage() {
    const pg = this.st.pages[this.currentPageIndex()];
    const { w, h: hh } = this.pageSize(pg);
    this.zoom = Math.min((this.scroller.clientWidth - 48) / w, (this.scroller.clientHeight - 32) / hh);
    const idx = this.currentPageIndex();
    this.layout(); this.goToPage(idx, false); this.updateStatus();
  }
  currentPageIndex() {
    const mid = this.scroller.scrollTop + this.scroller.clientHeight * 0.35;
    let best = 0;
    this.st.pages.forEach((pg, i) => { const pe = this.pageEls.get(pg.id); if (pe && pe.el.offsetTop <= mid) best = i; });
    return best;
  }
  goToPage(i, smooth = true) {
    const pg = this.st.pages[Math.max(0, Math.min(this.st.pages.length - 1, i))];
    const pe = pg && this.pageEls.get(pg.id);
    if (pe) this.scroller.scrollTo({ top: pe.el.offsetTop - 12, left: Math.max(0, pe.el.offsetLeft - (this.scroller.clientWidth - pe.el.offsetWidth) / 2), behavior: smooth ? 'smooth' : 'auto' });
  }
  scrollToRect(pageId, r) {
    const pe = this.pageEls.get(pageId); if (!pe) return;
    const sc = this.scroller;
    sc.scrollTo({ top: pe.el.offsetTop + r.y * this.zoom - sc.clientHeight / 3, left: pe.el.offsetLeft + r.x * this.zoom - sc.clientWidth / 3, behavior: 'smooth' });
  }
  updateStatus() {
    const i = this.currentPageIndex(), pg = this.st.pages[i];
    $('.st-page', this.root).textContent = `Page ${i + 1} / ${this.st.pages.length}`;
    $('.st-zoom', this.root).textContent = Math.round(this.zoom * 100) + ' %';
    $('.st-scale', this.root).textContent = pg ? '📏 ' + M.scaleLabel(pg.scale || this.st.scale) : '';
    const sub = $('.ed-sub', this.root);
    sub.textContent = `${this.st.pages.length} page${this.st.pages.length > 1 ? 's' : ''}${this.dirty && !this.driveLinked() ? ' · modifié' : ''}${this.driveLabel()}`;
    sub.classList.toggle('drive-err', this.driveState === 'error');
    sub.title = this.driveState === 'error' ? this.driveDetail : '';
  }

  // =====================================================================
  //  Annuler / rétablir et sauvegarde
  // =====================================================================
  snapshot() { return JSON.stringify({ pages: this.st.pages, annots: this.st.annots, layers: this.st.layers, scale: this.st.scale, bookmarks: this.st.bookmarks }); }
  checkpoint() {
    this.undoStack.push(this.snapshot());
    if (this.undoStack.length > 150) this.undoStack.shift();
    this.redoStack = [];
    this.markDirty();
  }
  markDirty() { this.dirty = true; this.st.dirty = true; this.editSeq = (this.editSeq || 0) + 1; this.updateUndo(); this.updateStatus(); this.save(); this.scheduleDriveSync(); }
  restore(snap) {
    const s = JSON.parse(snap);
    // Pages inchangées (cas courant : annuler un trait, une forme…) : on ne redessine que les annotations,
    // sans toucher au rendu du PDF. Sur iPad, redessiner le plan à chaque annulation saturait la mémoire (écran blanc).
    const samePages = JSON.stringify(s.pages) === JSON.stringify(this.st.pages);
    Object.assign(this.st, s);
    this.clearSelection(false);
    if (samePages) { for (const pg of this.st.pages) if (this.pageEls.has(pg.id)) this.renderAnnots(pg.id); }
    else this.layout();
    this.markDirty();
  }
  undo() { this.commitTextEdit(); this.finishMulti(true); if (!this.undoStack.length) return; this.redoStack.push(this.snapshot()); this.restore(this.undoStack.pop()); }
  redo() { if (!this.redoStack.length) return; this.undoStack.push(this.snapshot()); this.restore(this.redoStack.pop()); }
  updateUndo() {
    $('[data-a=undo]', this.root).disabled = !this.undoStack.length;
    $('[data-a=redo]', this.root).disabled = !this.redoStack.length;
  }
  save = debounce(() => S.setDocState(this.st).then(() => { this._saveErrAt = 0; }).catch(e => {
    // un seul message toutes les 15 s, pas un par trait
    if (Date.now() - (this._saveErrAt || 0) < 15000) return;
    this._saveErrAt = Date.now();
    toast('Sauvegarde impossible : ' + e.message, 5000);
  }), 400);

  // Intègre les annotations dans le fichier (l'original est conservé pour pouvoir continuer à éditer)
  async bake({ silent, auto } = {}) {
    if (this._bakeP) await this._bakeP.catch(() => { }); // un enregistrement automatique est en cours : on l'attend
    if (!this.dirty && !silent) return;
    const b = silent ? null : busy('Enregistrement…');
    const seq = this.editSeq || 0;
    const run = (async () => {
      if (this.st.mainBlob === this.item.id) {
        const orig = await S.getBlob(this.item.id);
        await S.putBlob('orig:' + this.item.id, orig);
        this.st.mainBlob = 'orig:' + this.item.id;
      }
      const bytes = await exportDoc(this.st, bytesGetter(this.st), { onProgress: (i, n) => b && b.set(`Enregistrement… page ${i}/${n}`) });
      // des traits ajoutés pendant l'intégration restent « à envoyer »
      const unchanged = (this.editSeq || 0) === seq;
      this.st.dirty = !unchanged;
      await S.setDocState(this.st);
      await S.replaceBlob(this.item.id, new Blob([bytes], { type: 'application/pdf' }));
      if (unchanged) this.dirty = false;
      if (this.driveLinked()) this.setDriveState('sending');
      this.updateStatus();
      if (!unchanged) this.scheduleDriveSync();
    })();
    this._bakeP = run;
    try {
      await run;
    } catch (e) {
      console.error(e);
      if (auto) this.setDriveState('error', e.message);
      else toast('Erreur à l’enregistrement : ' + e.message, 5000);
      throw e;
    } finally { b && b.close(); if (this._bakeP === run) this._bakeP = null; }
  }

  // ---------- Synchronisation automatique des plans ouverts depuis Google Drive ----------
  // Pendant l'annotation, le PDF annoté est intégré et renvoyé dans Google Drive sans attendre la fermeture :
  // 20 s après le dernier changement, au plus toutes les 2 min si l'on annote sans pause, et dès que l'app passe en arrière-plan.
  driveLinked() { return !!(this.item.ext && this.item.driveId && !this.item.ro); }
  scheduleDriveSync(delay) {
    if (!this.driveLinked() || this.isClosing) return;
    const IDLE = 20_000, MAX = 120_000, now = Date.now();
    this._dsFirst ||= now;
    const wait = delay ?? Math.max(1000, Math.min(IDLE, this._dsFirst + MAX - now));
    clearTimeout(this._dsT);
    this._dsT = setTimeout(() => this.driveSyncNow(), wait);
    if (this.driveState !== 'baking') this.setDriveState('pending');
  }
  async driveSyncNow() {
    clearTimeout(this._dsT);
    if (!this.driveLinked() || !this.dirty || this.isClosing) return;
    // ne pas interrompre un trait, une saisie de texte ou un tracé multi-points
    if (this.gesture || this.editing || this.multi) { this._dsT = setTimeout(() => this.driveSyncNow(), 3000); return; }
    if (this._bakeP) return;
    this._dsFirst = 0;
    this.setDriveState('baking');
    try { await this.bake({ silent: true, auto: true }); } catch { this._dsT = setTimeout(() => this.driveSyncNow(), 30_000); }
  }
  setDriveState(state, detail = '') {
    this.driveState = state; this.driveDetail = detail;
    if (state === 'ok') this.driveOkAt = Date.now();
    this.updateStatus();
  }
  driveLabel() {
    if (!this.driveLinked()) return '';
    const t = d => new Date(d).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
    switch (this.driveState) {
      case 'pending': return ' · Google Drive : envoi automatique dans un instant';
      case 'baking': case 'sending': return ' · Google Drive : envoi…';
      case 'ok': return ` · Google Drive : à jour (${t(this.driveOkAt)})`;
      case 'offline': return ' · Google Drive : hors ligne, envoi au retour du réseau';
      case 'error': return ' · Google Drive : envoi en échec, nouvel essai bientôt';
      default: return '';
    }
  }
  // Suit la synchronisation générale pour savoir quand le fichier est réellement arrivé dans Google Drive
  watchDriveSync() {
    if (!this.driveLinked()) return;
    this._unSync = Sync.onStatus(async (st) => {
      if (!['sending', 'error', 'offline'].includes(this.driveState)) return;
      if (st.state === 'ok') {
        const it = await S.getItem(this.item.id);
        if (it && !it.dBlob) this.setDriveState(this.dirty ? 'pending' : 'ok');
      } else if (st.state === 'offline') this.setDriveState('offline');
      else if (st.state === 'error' || st.state === 'auth') this.setDriveState('error', st.msg);
    });
    this._onHide = () => { if (document.visibilityState === 'hidden' && this.dirty) this.driveSyncNow(); };
    document.addEventListener('visibilitychange', this._onHide);
    // l'app a été fermée avant l'envoi : on reprend à l'ouverture
    if (this.st.dirty) { this.dirty = true; this.scheduleDriveSync(4000); }
  }

  async close() {
    this.isClosing = true;
    clearTimeout(this._dsT);
    if (this._onHide) document.removeEventListener('visibilitychange', this._onHide);
    if (this._unSync) this._unSync();
    this.commitTextEdit();
    this.finishMulti();
    await S.setDocState(this.st);
    if (this.dirty) { try { await this.bake(); } catch { if (!(await confirmDlg('L’enregistrement dans le fichier a échoué. Vos annotations restent conservées dans l’application. Fermer quand même ?', { ok: 'Fermer' }))) return; } }
    document.removeEventListener('keydown', this.keyHandler);
    window.removeEventListener('resize', this.onResize);
    window.removeEventListener('pointerup', this._winUp);
    window.removeEventListener('pointercancel', this._winUp);
    this.io.disconnect();
    for (const pe of this.pageEls.values()) this.freePage(pe);
    for (const u of this.assetUrls.values()) if (u.startsWith('blob:')) URL.revokeObjectURL(u);
    for (const d of Object.values(this.pdfDocs)) d.destroy();
    this.root.remove();
    closeMenus();
    ED = null;
    S.openDocs.delete(this.item.id);
    if (this.item.ext && this.item.driveId) Promise.resolve(Sync.checkLinkedSoon()).catch(() => { });
    this._resolveClosed();
  }

  // =====================================================================
  //  Coordonnées et accès aux objets
  // =====================================================================
  capture(id) { try { this.scroller.setPointerCapture(id); } catch { } }
  pageAt(clientX, clientY) {
    for (const [id, pe] of this.pageEls) {
      const r = pe.el.getBoundingClientRect();
      if (clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom) return { id, pe, r };
    }
    return null;
  }
  toPage(pe, clientX, clientY) {
    const r = pe.el.getBoundingClientRect();
    return [(clientX - r.left) / r.width * pe.w, (clientY - r.top) / r.height * pe.h];
  }
  annots(pageId) { return (this.st.annots[pageId] ||= []); }
  layerOf(o) { return this.st.layers.find(l => l.id === (o.layer || this.st.layers[0].id)) || this.st.layers[0]; }
  editable(o) { const L = this.layerOf(o); return L.visible && !L.locked && !o.locked; }
  activeLayer() {
    let L = this.st.layers.find(l => l.id === this.st.activeLayer);
    if (!L || L.locked || !L.visible) L = this.st.layers.find(l => !l.locked && l.visible);
    return L ? L.id : this.st.layers[0].id;
  }
  topHit(pageId, x, y) {
    // au doigt, un trait fin est difficile à viser : tolérance plus large qu'à la souris
    const px = this.ptrType === 'touch' ? 16 : this.ptrType === 'pen' ? 10 : 6;
    const tol = px / this.zoom;
    const list = this.annots(pageId);
    let locked = null;
    // du calque le plus haut au plus bas, et du dernier objet dessiné au premier ;
    // un dessin modifiable passe avant un dessin d'un calque verrouillé posé au-dessus
    for (const L of [...this.st.layers].reverse()) {
      if (!L.visible) continue;
      for (let i = list.length - 1; i >= 0; i--) {
        const o = list[i];
        if (this.layerOf(o) !== L) continue;
        if (!M.hitTest(o, x, y, tol)) continue;
        if (this.editable(o)) return o;
        locked ||= o;
      }
    }
    return locked;
  }
  // Dessin touché mais non modifiable : on dit pourquoi
  lockedHint(o) {
    if (!o || this.editable(o)) return;
    const L = this.layerOf(o);
    toast(L.locked ? `Ce dessin est sur le calque verrouillé « ${L.name} » (Calques → cadenas)` : 'Ce dessin est verrouillé (menu Plus → Déverrouiller les objets)', 3200);
  }
  newObj(type, props) {
    return { id: M.uid(), type, layer: this.activeLayer(), author: this.prefs.author || '', created: Date.now(), modified: Date.now(), ...props };
  }
  addObj(pageId, o) {
    this.checkpoint();
    this.annots(pageId).push(o);
    this.renderAnnots(pageId);
    return o;
  }

  // =====================================================================
  //  Gestes : stylet, doigt, souris
  // =====================================================================
  onDown(e) {
    if (e.pointerType === 'pen') {
      if (!this.penSeen) { this.penSeen = true; this.refreshToolbar(); }
      if (!this.prefs.penSeen) { this.prefs.penSeen = true; S.setSetting('prefs', this.prefs); }
      // le Pencil passe avant la main : un toucher de la main en cours est abandonné, un pincement aussi
      // un geste resté en suspens (lever du doigt ou du stylet jamais reçu) ne doit jamais bloquer le Pencil
      if (this.gesture && (this.gesture.type === 'touch' || this.gesture.id !== e.pointerId)) this.cancelGesture();
      this.abortPinch && this.abortPinch();
    }
    // mode Apple Pencil : la main posée sur l'écran est ignorée (deux doigts pour déplacer / zoomer)
    if (e.pointerType === 'touch' && this.palmMode()) return;
    this.ptrType = e.pointerType; // tolérance de sélection adaptée au doigt / stylet / souris
    if (e.button && e.button !== 0) return;
    if (e.target.closest('.ed-textedit, .sel-menu')) return;
    if (this.gesture) return;
    const hit = this.pageAt(e.clientX, e.clientY);
    const touchScroll = e.pointerType === 'touch' && !this.wantsTouchPointer(e);
    // poignées de sélection
    const handle = e.target.closest('[data-h]');
    if (handle && this.sel) { this.startHandle(e, handle.dataset.h); return; }
    if (!hit) { if (!touchScroll) this.clearSelection(); return; }
    let [x, y] = this.toPage(hit.pe, e.clientX, e.clientY);
    const p = e.pressure && e.pointerType === 'pen' ? e.pressure : 0.5;
    const g = { id: e.pointerId, pageId: hit.id, pe: hit.pe, x0: x, y0: y, x, y, t0: performance.now(), type: e.pointerType, moved: false };

    // Toucher la sélection existante → déplacement
    if (this.sel && this.sel.pageId === hit.id && this.inSelBox(x, y) && this.tool !== 'eraser') { this.startMove(e, g); return; }
    if (this.multi && this.multi.pageId !== hit.id) this.finishMulti();

    const t = this.tool;
    if (t === 'pan' || touchScroll) {
      // en mode Main : un toucher bref sélectionne l'objet touché ; appui long → menu
      g.kind = 'tap'; this.gesture = g;
      g.longTimer = setTimeout(() => { if (this.gesture === g && !g.moved) { g.kind = 'done'; this.longPress(hit.id, x, y, e.clientX, e.clientY); } }, 550);
      return;
    }
    e.preventDefault();
    this.capture(e.pointerId);
    this.gesture = g;
    g.touchLock = true;
    if (this.snapping()) {
      // accrochage du premier point (et départ des accroches perpendiculaire / tangente pour les polylignes)
      const base = this.multi && this.multi.pageId === hit.id && this.multi.pts.length ? this.multi.pts[this.multi.pts.length - 1] : null;
      [x, y] = this.snapAt(hit.id, hit.pe, x, y, { base, touch: e.pointerType === 'touch' });
      g.x0 = g.x = x; g.y0 = g.y = y;
    }
    const st = this.styles[t] || {};
    switch (t) {
      case 'select': case 'lasso': {
        const o = this.topHit(hit.id, x, y);
        if (o && this.editable(o)) { this.select(hit.id, [o.id]); this.startMove(e, g); return; }
        g.kind = t; g.pts = [[x, y]];
        break;
      }
      case 'pen': case 'highlighter': {
        g.kind = 'ink'; g.pts = [[x, y, p]];
        // Trait sensible à la pression : l'aperçu est déjà le contour final, pour que rien ne « saute » au lever du stylet
        g.pressure = t === 'pen' && e.pointerType === 'pen' && this.penTrace() === 'pressure';
        g.live = g.pressure
          ? this.liveEl(hit.pe, 'path', { fill: st.color, stroke: 'none', opacity: st.opacity })
          : this.liveEl(hit.pe, 'path', { fill: 'none', stroke: st.color, 'stroke-width': st.width, 'stroke-linecap': t === 'highlighter' ? 'butt' : 'round', 'stroke-linejoin': 'round', opacity: st.opacity });
        if (t === 'highlighter') g.live.style.mixBlendMode = 'multiply';
        break;
      }
      case 'eraser': g.kind = 'erase'; g.erased = false; this.eraseAt(g, x, y); break;
      case 'text': g.kind = 'textbox'; g.live = this.liveEl(hit.pe, 'rect', { fill: 'none', stroke: '#2f6fdf', 'stroke-dasharray': '4 3', 'stroke-width': 1 / this.zoom }); break;
      case 'note': g.kind = 'note'; break;
      case 'stamp': case 'signature': g.kind = 'place'; break;
      case 'callout': g.kind = 'callout'; g.live = this.liveEl(hit.pe, 'path', { fill: 'none', stroke: st.border || '#e53935', 'stroke-width': 1.2 }); break;
      case 'line': case 'arrow': case 'distance': case 'calibrate':
        g.kind = 'line'; g.live = this.liveEl(hit.pe, 'path', { fill: 'none', stroke: st.color, 'stroke-width': st.width, 'stroke-linecap': 'round' }); break;
      case 'cloud':
        if (st.shape === 'poly') { g.kind = 'multi'; break; }
        if (st.shape !== 'rect') { /* main levée par défaut : tracé continu au Pencil */ g.kind = 'cloudfree'; g.pts = [[x, y]]; g.live = this.liveEl(hit.pe, 'path', { fill: st.fill || 'none', 'fill-opacity': st.fillOpacity ?? 1, stroke: st.color, 'stroke-width': st.width, 'stroke-linejoin': 'round' }); break; }
      // falls through
      case 'rect': case 'ellipse':
        g.kind = 'box'; g.live = this.liveEl(hit.pe, 'path', { fill: st.fill || 'none', 'fill-opacity': st.fillOpacity ?? 1, stroke: st.color, 'stroke-width': st.width }); break;
      case 'polygon': case 'polyline': case 'perimeter': case 'area': g.kind = 'multi'; break;
      case 'link': case 'redact':
        g.kind = 'zone'; g.live = this.liveEl(hit.pe, 'path', t === 'redact' ? { fill: '#000', 'fill-opacity': .55, stroke: 'none' } : { fill: 'rgba(30,90,216,.12)', stroke: '#1e5ad8', 'stroke-width': 1.2 / this.zoom, 'stroke-dasharray': `${4 / this.zoom} ${3 / this.zoom}` }); break;
      case 'sound': case 'date': case 'check': case 'cross': g.kind = 'tapPlace'; break;
      case 'hlText': case 'underline': case 'strike': case 'squiggly': g.kind = 'markup'; this.ensureText(hit.id); g.live = this.liveEl(hit.pe, 'g', { fill: st.color, opacity: .45 }); break;
    }
  }
  // Stylo : épaisseur constante ou sensible à la pression (réglage de l'outil, sinon réglage général)
  penTrace() { return this.styles.pen?.trace || ((this.prefs.pressure || 'on') === 'on' ? 'pressure' : 'fixed'); }
  // Nuage à main levée : contour simplifié en polygone (sommets modifiables ensuite)
  freeCloudPts(pts, width) {
    if (pts.length < 3) return pts.map(p => [p[0], p[1]]);
    const arc = Math.max(6, width * 4);
    let poly = M.simplify(pts.map(p => [p[0], p[1]]), Math.max(2, arc * 0.6));
    if (poly.length > 3 && Math.hypot(poly[0][0] - poly.at(-1)[0], poly[0][1] - poly.at(-1)[1]) < arc * 1.5) poly = poly.slice(0, -1);
    return poly.map(p => [round2(p[0]), round2(p[1])]);
  }
  wantsTouchPointer(e) {
    const onSel = this.sel && this.hitSelection(e.clientX, e.clientY);
    if (onSel) return true;
    if (this.tool === 'pan') return false;
    if (this.tool === 'lasso') return true;
    if (TOOLS[this.tool].draw || this.tool === 'select') return this.fingerAllowed();
    return true; // outils « toucher pour placer » (texte, note, tampon…)
  }

  onMove(e) {
    const g = this.gesture;
    if (!g || g.id !== e.pointerId) { this.hoverMulti(e); return; }
    let events = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
    if (!events.length) events = [e];
    let [x, y] = this.toPage(g.pe, e.clientX, e.clientY);
    if (Math.hypot((x - g.x0) * this.zoom, (y - g.y0) * this.zoom) > 6) g.moved = true;
    if ((g.kind === 'line' || g.kind === 'box' || g.kind === 'multi' || (g.kind === 'handle' && g.which[0] !== 'k')) && this.snapping(g.kind)) {
      const base = g.kind === 'line' ? [g.x0, g.y0] : g.kind === 'multi' ? (this.multi && this.multi.pts.length ? this.multi.pts[this.multi.pts.length - 1] : null) : g.kind === 'handle' ? this.handleBase(g) : null;
      [x, y] = this.snapAt(g.pageId, g.pe, x, y, { base, exclude: g.kind === 'handle' && this.sel ? this.sel.ids : null, touch: e.pointerType === 'touch' });
    }
    g.x = x; g.y = y;
    const st = this.styles[this.tool] || {};
    switch (g.kind) {
      case 'tap': if (g.moved) { clearTimeout(g.longTimer); this.gesture = null; } break;
      case 'ink': {
        for (const ev of events) {
          const [px, py] = this.toPage(g.pe, ev.clientX, ev.clientY);
          const last = g.pts[g.pts.length - 1];
          if (Math.hypot(px - last[0], py - last[1]) * this.zoom < 0.8) continue;
          g.pts.push([px, py, ev.pointerType === 'pen' && ev.pressure ? ev.pressure : 0.5]);
        }
        if (!g.raf) g.raf = requestAnimationFrame(() => {
          g.raf = 0;
          if (g.live.isConnected) g.live.setAttribute('d', g.pressure ? M.pressureOutline(g.pts, st.width) : M.inkPath(g.pts, st.width));
        });
        break;
      }
      case 'erase': for (const ev of events) { const [px, py] = this.toPage(g.pe, ev.clientX, ev.clientY); this.eraseAt(g, px, py); } break;
      case 'cloudfree': {
        for (const ev of events) {
          const [px, py] = this.toPage(g.pe, ev.clientX, ev.clientY);
          const last = g.pts[g.pts.length - 1];
          if (Math.hypot(px - last[0], py - last[1]) * this.zoom >= 2) g.pts.push([px, py]);
        }
        if (!g.raf) g.raf = requestAnimationFrame(() => {
          g.raf = 0;
          if (!g.live.isConnected) return;
          const poly = this.freeCloudPts(g.pts, st.width);
          g.live.setAttribute('d', poly.length > 2 ? M.cloudPath(poly, Math.max(6, st.width * 4)) : M.polyPath(g.pts, false));
        });
        break;
      }
      case 'select': g.pts = [[g.x0, g.y0], [x, y]]; this.drawMarquee(g); break;
      case 'lasso': g.pts.push([x, y]); this.drawMarquee(g); break;
      case 'textbox': { const r = norm(g.x0, g.y0, x, y); setAttrs(g.live, { x: r.x, y: r.y, width: r.w, height: r.h }); break; }
      case 'line': {
        let d = `M${g.x0} ${g.y0}L${x} ${y}`;
        if (this.tool === 'arrow') d += M.arrowHead(g.x0, g.y0, x, y, st.width, st.endArrow || 'open').d;
        g.live.setAttribute('d', d);
        break;
      }
      case 'callout': g.live.setAttribute('d', `M${g.x0} ${g.y0}L${x} ${y}` + M.arrowHead(x, y, g.x0, g.y0, 1.2, 'closed').d + `M${x} ${y - 14}h120v28h-120Z`); break;
      case 'zone': { const r = norm(g.x0, g.y0, x, y); g.live.setAttribute('d', `M${r.x} ${r.y}h${r.w}v${r.h}h${-r.w}Z`); break; }
      case 'box': {
        const r = norm(g.x0, g.y0, x, y);
        const d = this.tool === 'ellipse' ? M.ellipsePath(r.x, r.y, r.w, r.h) : this.tool === 'cloud' ? M.cloudPath(M.rectPts(r), Math.max(6, st.width * 4)) : `M${r.x} ${r.y}h${r.w}v${r.h}h${-r.w}Z`;
        g.live.setAttribute('d', d);
        break;
      }
      case 'markup': {
        const rects = this.textRange(g.pageId, g.x0, g.y0, x, y);
        g.rects = rects;
        g.live.innerHTML = rects.map(r => `<rect x="${r[0]}" y="${r[1]}" width="${r[2]}" height="${r[3]}"/>`).join('');
        break;
      }
      case 'multi': if (this.multi && this.multi.pageId === g.pageId) { this.multi.hover = [x, y]; this.drawMulti(); } break;
      case 'move': this.dragMove(g, x, y); break;
      case 'handle': this.dragHandle(g, x, y); break;
    }
  }

  onUp(e) {
    const g = this.gesture;
    if (!g || g.id !== e.pointerId) return;
    this.gesture = null;
    if (this._snapPe) this.clearSnapMark();
    clearTimeout(g.longTimer);
    if (g.live && g.kind !== 'markup') g.live.remove();
    if (g.live && g.kind === 'markup') g.live.remove();
    const { pageId, x0, y0, x, y } = g;
    const st = this.styles[this.tool] || {};
    const now = performance.now();
    switch (g.kind) {
      case 'tap': {
        if (g.moved) break;
        const o = this.topHit(pageId, x, y);
        if (o && o.type === 'link' && this.tool === 'pan') { this.followLink(o); break; }
        if (o && o.type === 'sound') { this.playSound(o); if (this.editable(o)) this.select(pageId, [o.id]); break; }
        if (o && this.editable(o)) {
          if (o.type === 'note') { this.select(pageId, [o.id]); this.editNote(pageId, o); }
          else this.select(pageId, [o.id]);
        } else if (o && o.type === 'note') this.editNote(pageId, o, true);
        else this.clearSelection();
        break;
      }
      case 'ink': {
        if (g.pts.length === 1) g.pts.push([g.pts[0][0] + 0.3, g.pts[0][1] + 0.3, g.pts[0][2]]);
        // simplification légère : la forme reste fidèle au geste, sans points superflus
        const pts = M.simplify(g.pts, 0.12 / Math.max(this.zoom, 0.5)).map(p => [round2(p[0]), round2(p[1]), Math.round((p[2] ?? .5) * 100) / 100]);
        const hl = this.tool === 'highlighter';
        const pressure = !!g.pressure;
        this.addObj(pageId, this.newObj('ink', { points: pts, color: st.color, width: st.width, opacity: st.opacity, hl, pressure }));
        break;
      }
      case 'erase': break;
      case 'select': case 'lasso': {
        this.clearMarquee(g.pe);
        if (!g.moved) { const o = this.topHit(pageId, x, y); if (o && this.editable(o)) this.select(pageId, [o.id]); else { this.clearSelection(); this.lockedHint(o); } break; }
        const list = this.annots(pageId).filter(o => this.editable(o));
        const partial = this.selMode() === 'partial';
        const ids = g.kind === 'select' ? list.filter(o => M.inRect(o, norm(x0, y0, x, y), partial)).map(o => o.id)
          : list.filter(o => M.inLasso(o, g.pts, partial)).map(o => o.id);
        if (ids.length) this.select(pageId, ids); else this.clearSelection();
        break;
      }
      case 'textbox': {
        const r = g.moved ? norm(x0, y0, x, y) : { x: x0, y: y0 - st.size * 0.8, w: 220, h: 0 };
        const o = this.newObj('text', { ...pick(st, ['color', 'font', 'size', 'bold', 'italic', 'underline', 'strike', 'align', 'fill', 'border', 'borderWidth']), x: r.x, y: r.y, w: Math.max(60, r.w), h: Math.max(r.h, st.size * M.LINE_H + 2 * M.TEXT_PAD), text: '' });
        this.addObj(pageId, o);
        this.select(pageId, [o.id]);
        this.editText(pageId, o, true);
        break;
      }
      case 'callout': {
        const tip = [x0, y0];
        const bx = g.moved ? x : x0 + 40, by = g.moved ? y : y0 - 40;
        const o = this.newObj('callout', { ...pick(st, ['color', 'font', 'size', 'bold', 'italic', 'underline', 'strike', 'align', 'fill', 'border', 'borderWidth']), ax: tip[0], ay: tip[1], x: bx, y: by - 12, w: 160, h: st.size * M.LINE_H + 2 * M.TEXT_PAD, text: '' });
        this.addObj(pageId, o);
        this.select(pageId, [o.id]);
        this.editText(pageId, o, true);
        break;
      }
      case 'note': {
        const o = this.newObj('note', { x: x - 11, y: y - 11, w: 22, h: 22, color: st.color, text: '' });
        this.addObj(pageId, o);
        this.editNote(pageId, o);
        break;
      }
      case 'place': this.placeStampOrSignature(pageId, x, y); break;
      case 'line': {
        if (!g.moved) break;
        if (this.tool === 'calibrate') { this.calibrate(pageId, Math.hypot(x - x0, y - y0)); break; }
        if (this.tool === 'distance') { this.addObj(pageId, this.newObj('measure', { kind: 'distance', points: [[x0, y0], [x, y]], color: st.color, width: st.width, size: st.size })); break; }
        this.addObj(pageId, this.newObj('line', { x1: x0, y1: y0, x2: x, y2: y, ...pick(st, ['color', 'width', 'opacity', 'dash']), endArrow: this.tool === 'arrow' ? (st.endArrow || 'open') : 'none', startArrow: this.tool === 'arrow' ? (st.startArrow || 'none') : 'none' }));
        break;
      }
      case 'cloudfree': {
        cancelAnimationFrame(g.raf);
        const poly = this.freeCloudPts(g.pts, st.width);
        const b = M.bbox({ type: 'polygon', points: poly });
        if (poly.length < 3 || Math.max(b.w, b.h) * this.zoom < 12) break;
        this.addObj(pageId, this.newObj('polygon', { points: poly, ...pick(st, ['color', 'width', 'opacity', 'dash', 'fill', 'fillOpacity']), cloud: true }));
        break;
      }
      case 'box': {
        if (!g.moved) break;
        const r = norm(x0, y0, x, y);
        const type = this.tool === 'ellipse' ? 'ellipse' : 'rect';
        this.addObj(pageId, this.newObj(type, { ...r, ...pick(st, ['color', 'width', 'opacity', 'dash', 'fill', 'fillOpacity']), cloud: this.tool === 'cloud' || !!st.cloud }));
        break;
      }
      case 'markup': {
        if (!g.rects || !g.rects.length) { if (!g.moved) toast('Glissez sur le texte du document', 1800); break; }
        const kind = { hlText: 'highlight', underline: 'underline', strike: 'strike', squiggly: 'squiggly' }[this.tool];
        this.addObj(pageId, this.newObj('markup', { kind, rects: g.rects, color: st.color, opacity: st.opacity }));
        break;
      }
      case 'multi': this.multiTap(pageId, g.pe, x, y, now); break;
      case 'zone': {
        if (!g.moved) break;
        const r = norm(x0, y0, x, y);
        if (this.tool === 'redact') this.addObj(pageId, this.newObj('redact', r));
        else this.createLink(pageId, r);
        break;
      }
      case 'tapPlace': {
        if (g.moved) break;
        if (this.tool === 'sound') { this.recordSound(pageId, x, y); break; }
        if (this.tool === 'date') {
          const st = this.styles.date;
          const text = new Date().toLocaleDateString('fr-FR');
          const o = this.newObj('text', { ...pick(st, ['color', 'font', 'size', 'bold', 'italic', 'underline', 'strike', 'align', 'fill', 'border', 'borderWidth', 'opacity']), x, y: y - st.size * 0.7, w: M.measureWidth(text, st) + 2 * M.TEXT_PAD + 4, h: 0, text });
          this.fitTextHeight(o);
          this.addObj(pageId, o);
          break;
        }
        const st = this.styles[this.tool], s = 16;
        this.addObj(pageId, this.newObj('mark', { kind: this.tool, x: x - s / 2, y: y - s / 2, w: s, h: s, color: st.color, width: st.width, opacity: st.opacity }));
        break;
      }
      case 'move': this.endMove(g); break;
      case 'handle': this.endHandle(g); break;
    }
  }
  onCancel(e) {
    const g = this.gesture;
    if (!g || g.id !== e.pointerId) return;
    if (this._snapPe) this.clearSnapMark();
    clearTimeout(g.longTimer);
    if (g.live) g.live.remove();
    if (g.pe) this.clearMarquee(g.pe);
    if (g.kind === 'move' || g.kind === 'handle') { this.restore(g.snap); this.undoStack.pop(); }
    this.gesture = null;
  }
  cancelGesture() { if (this.gesture) this.onCancel({ pointerId: this.gesture.id }); }
  onDouble(e) {
    const hit = this.pageAt(e.clientX, e.clientY); if (!hit) return;
    const [x, y] = this.toPage(hit.pe, e.clientX, e.clientY);
    if (this.multi) { this.finishMulti(); return; }
    const o = this.topHit(hit.id, x, y);
    if (o && this.editable(o) && (o.type === 'text' || o.type === 'callout')) { this.select(hit.id, [o.id]); this.editText(hit.id, o); }
    else if (this.tool === 'pan' && !o) this.setZoom(this.zoom < 2 ? this.zoom * 2 : this.zoom / 2, { screenX: e.clientX - this.scroller.getBoundingClientRect().left, screenY: e.clientY - this.scroller.getBoundingClientRect().top });
  }
  onKey(e) {
    if (e.target.closest('input, textarea, [contenteditable]')) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? this.redo() : this.undo(); }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c') this.copySel();
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v') this.paste();
    else if ((e.key === 'Delete' || e.key === 'Backspace') && this.sel) this.deleteSel();
    else if (e.key === 'Escape') { this.finishMulti(true); this.clearSelection(); }
    else if (e.key === 'Enter' && this.multi) this.finishMulti();
  }

  liveEl(pe, tag, attrs) {
    const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
    setAttrs(el, attrs);
    pe.ui.append(el);
    return el;
  }
  drawMarquee(g) {
    let el = g.pe.ui.querySelector('.marquee');
    if (!el) { el = document.createElementNS('http://www.w3.org/2000/svg', 'path'); el.setAttribute('class', 'marquee'); g.pe.ui.append(el); }
    el.setAttribute('stroke-width', 1.2 / this.zoom);
    el.setAttribute('stroke-dasharray', `${5 / this.zoom} ${4 / this.zoom}`);
    el.setAttribute('d', g.kind === 'select' ? (() => { const r = norm(g.pts[0][0], g.pts[0][1], g.pts[1][0], g.pts[1][1]); return `M${r.x} ${r.y}h${r.w}v${r.h}h${-r.w}Z`; })() : M.polyPath(g.pts, true));
  }
  clearMarquee(pe) { pe.ui.querySelectorAll('.marquee').forEach(e => e.remove()); }

  eraseAt(g, x, y) {
    const r = (this.styles.eraser.width || 12) / 2 / this.zoom * 1.5;
    const list = this.annots(g.pageId);
    const hits = list.filter(o => this.editable(o) && M.hitTest(o, x, y, r));
    if (!hits.length) return;
    if (!g.erased) { this.checkpoint(); g.erased = true; }
    this.st.annots[g.pageId] = list.filter(o => !hits.includes(o));
    this.renderAnnots(g.pageId);
    this.markDirty();
  }

  // ---------- Outils multi-points (polygone, polyligne, périmètre, surface) ----------
  multiTap(pageId, pe, x, y, now) {
    const m = this.multi;
    if (m && m.pageId === pageId) {
      const first = m.pts[0], last = m.pts[m.pts.length - 1];
      const closeTol = 10 / this.zoom;
      if (m.pts.length > 2 && Math.hypot(x - first[0], y - first[1]) < closeTol) { this.finishMulti(); return; }
      if (now - m.lastTap < 350 && Math.hypot(x - last[0], y - last[1]) < closeTol) { this.finishMulti(); return; }
      m.pts.push([x, y]); m.lastTap = now;
    } else {
      this.multi = { pageId, pe, tool: this.tool, pts: [[x, y]], lastTap: now };
      this.renderProps();
    }
    this.drawMulti();
  }
  hoverMulti(e) {
    const s = this.hoverSnap(e);
    const m = this.multi; if (!m) return;
    if (e.pointerType === 'touch') return;
    const [x, y] = s || this.toPage(m.pe, e.clientX, e.clientY);
    m.hover = [x, y]; this.drawMulti();
  }
  drawMulti() {
    const m = this.multi; if (!m) return;
    let el = m.pe.ui.querySelector('.multi-live');
    if (!el) { el = document.createElementNS('http://www.w3.org/2000/svg', 'g'); el.setAttribute('class', 'multi-live'); m.pe.ui.append(el); }
    const st = this.styles[m.tool];
    const pts = m.hover ? [...m.pts, m.hover] : m.pts;
    const closed = ['polygon', 'area', 'perimeter', 'cloud'].includes(m.tool);
    const cloudy = (m.tool === 'cloud' || (m.tool === 'polygon' && st.cloud)) && pts.length > 2;
    let s = `<path d="${cloudy ? M.cloudPath(pts, Math.max(6, st.width * 4)) : M.polyPath(pts, closed && pts.length > 2)}" fill="${closed && (st.fill || m.tool === 'area') ? (st.fill || st.color) : 'none'}" fill-opacity=".15" stroke="${st.color}" stroke-width="${st.width}" stroke-linejoin="round"/>`;
    for (const p of m.pts) s += `<circle cx="${p[0]}" cy="${p[1]}" r="${4 / this.zoom}" fill="#fff" stroke="${st.color}" stroke-width="${1.5 / this.zoom}"/>`;
    if (['perimeter', 'area'].includes(m.tool) && pts.length > 1) {
      const pg = this.st.pages.find(p => p.id === m.pageId);
      const label = M.measureText({ kind: m.tool, points: pts }, pg.scale || this.st.scale);
      const [lx, ly] = M.centroid(pts);
      s += `<text x="${lx}" y="${ly}" font-size="${12 / this.zoom}" text-anchor="middle" fill="${st.color}" font-weight="bold" paint-order="stroke" stroke="#fff" stroke-width="${3 / this.zoom}">${esc(label)}</text>`;
    }
    el.innerHTML = s;
  }
  finishMulti(cancel) {
    const m = this.multi; if (!m) return;
    this.multi = null;
    m.pe.ui.querySelectorAll('.multi-live').forEach(e => e.remove());
    this.renderProps();
    if (cancel) return;
    const st = this.styles[m.tool];
    const need = ['polygon', 'area', 'perimeter', 'cloud'].includes(m.tool) ? 3 : 2;
    if (m.pts.length < need) return;
    if (m.tool === 'polygon' || m.tool === 'cloud') this.addObj(m.pageId, this.newObj('polygon', { points: m.pts, ...pick(st, ['color', 'width', 'opacity', 'dash', 'fill', 'fillOpacity']), cloud: m.tool === 'cloud' || !!st.cloud }));
    else if (m.tool === 'polyline') this.addObj(m.pageId, this.newObj('polyline', { points: m.pts, ...pick(st, ['color', 'width', 'opacity', 'dash', 'endArrow', 'startArrow']) }));
    else this.addObj(m.pageId, this.newObj('measure', { kind: m.tool, points: m.pts, color: st.color, width: st.width, size: st.size }));
  }

  // =====================================================================
  //  Sélection, déplacement, redimensionnement
  // =====================================================================
  select(pageId, ids) {
    if (this.sel && this.sel.pageId !== pageId) this.clearSelection(false);
    this.sel = { pageId, ids: new Set(ids) };
    this.renderSelectionUi(pageId);
    this.renderProps();
  }
  clearSelection(render = true) {
    if (!this.sel) return;
    const pid = this.sel.pageId;
    this.sel = null;
    if (render) { this.renderSelectionUi(pid); this.renderProps(); }
    $$('.sel-menu', this.root).forEach(e => e.remove());
  }
  selObjs() { return this.sel ? this.annots(this.sel.pageId).filter(o => this.sel.ids.has(o.id)) : []; }
  selBox() { const objs = this.selObjs(); return M.unionBox(objs.map(M.bbox)); }
  inSelBox(x, y) {
    const b = this.selBox(); if (!b) return false;
    const pad = 16 / this.zoom;
    return x >= b.x - pad && x <= b.x + b.w + pad && y >= b.y - pad && y <= b.y + b.h + pad;
  }
  hitSelection(cx, cy) {
    if (!this.sel) return false;
    const pe = this.pageEls.get(this.sel.pageId); if (!pe) return false;
    const [x, y] = this.toPage(pe, cx, cy);
    return this.inSelBox(x, y);
  }
  renderAllSelection() { if (this.sel) this.renderSelectionUi(this.sel.pageId); }
  renderSelectionUi(pageId) {
    const pe = this.pageEls.get(pageId); if (!pe) return;
    pe.ui.querySelectorAll('.selui').forEach(e => e.remove());
    $$('.sel-menu', this.root).forEach(e => e.remove());
    if (!this.sel || this.sel.pageId !== pageId) return;
    const objs = this.selObjs();
    if (!objs.length) { this.sel = null; return; }
    const b = M.unionBox(objs.map(M.bbox));
    const z = this.zoom, pad = 4 / z, hs = 7 / z;
    const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    g.setAttribute('class', 'selui');
    let s = `<rect x="${b.x - pad}" y="${b.y - pad}" width="${b.w + 2 * pad}" height="${b.h + 2 * pad}" fill="rgba(47,111,223,.05)" stroke="#2f6fdf" stroke-width="${1.2 / z}" stroke-dasharray="${5 / z} ${4 / z}"/>`;
    const single = objs.length === 1 ? objs[0] : null;
    const vtx = (k, p) => `<circle data-h="${k}" cx="${p[0]}" cy="${p[1]}" r="${hs}" fill="#fff" stroke="#2f6fdf" stroke-width="${1.5 / z}"/>`;
    // « + » au milieu d'un segment : le faire glisser ajoute un sommet
    const mid = (k, a, c) => `<circle data-h="${k}" cx="${(a[0] + c[0]) / 2}" cy="${(a[1] + c[1]) / 2}" r="${hs * 0.75}" fill="#2f6fdf" fill-opacity=".28" stroke="#2f6fdf" stroke-width="${1 / z}"/>`;
    const vpts = single && M.vertexPts(single);
    if (vpts) {
      // sommets : lignes, flèches, polygones, nuages, polylignes, mesures
      const closed = M.isClosedShape(single);
      if (single.type !== 'measure' || single.kind !== 'distance') {
        for (let i = 0; i < vpts.length - (closed ? 0 : 1); i++) s += mid(`m${i}`, vpts[i], vpts[(i + 1) % vpts.length]);
      }
      vpts.forEach((p, i) => { s += vtx(`p${i}`, p); });
      // aide affichée aux premières sélections
      const seen = +(localStorage.getItem('pdfipad-vtx-hint') || 0);
      if (!this.gesture && seen < 3 && this._vtxHintFor !== single.id) {
        this._vtxHintFor = single.id; localStorage.setItem('pdfipad-vtx-hint', seen + 1);
        toast('Sommets : glissez un point blanc pour le déplacer · glissez un point bleu pour ajouter un sommet · touchez deux fois un sommet pour le supprimer', 4500);
      }
    } else if (single && single.type === 'ink') {
      // trait à main levée : points de contrôle répartis le long du trait, la courbe se déforme en douceur
      for (const [i, p] of this.inkControls(single)) s += vtx(`k${i}`, p);
    } else if (!(single && single.type === 'note')) {
      const X = [b.x - pad, b.x + b.w / 2, b.x + b.w + pad], Y = [b.y - pad, b.y + b.h / 2, b.y + b.h + pad];
      const rectShape = single && single.type === 'rect';
      // rectangle (et nuage rectangulaire) : côtés pour redimensionner, coins pour déformer
      const hs2 = rectShape ? [['n', 1, 0], ['e', 2, 1], ['s', 1, 2], ['w', 0, 1]]
        : [['nw', 0, 0], ['n', 1, 0], ['ne', 2, 0], ['e', 2, 1], ['se', 2, 2], ['s', 1, 2], ['sw', 0, 2], ['w', 0, 1]];
      if (rectShape) M.rectPts(single).forEach((p, i) => { s += vtx(`c${i}`, p); });
      for (const [k, i, j] of hs2) s += `<rect data-h="${k}" x="${X[i] - hs}" y="${Y[j] - hs}" width="${2 * hs}" height="${2 * hs}" rx="${2 / z}" fill="#fff" stroke="#2f6fdf" stroke-width="${1.5 / z}"/>`;
      if (single && single.type === 'callout') s += `<circle data-h="tip" cx="${single.ax}" cy="${single.ay}" r="${hs}" fill="#fff" stroke="#e53935" stroke-width="${1.5 / z}"/>`;
    }
    g.innerHTML = s;
    pe.ui.append(g);
    if (!this.gesture) this.showSelMenu(pe, b);
  }
  showSelMenu(pe, b) {
    const objs = this.selObjs();
    const r = pe.el.getBoundingClientRect(), sr = this.scroller.getBoundingClientRect();
    const single = objs.length === 1 ? objs[0] : null;
    const bar = h(`<div class="sel-menu"></div>`);
    const add = (label, fn, cls = '') => { const btn = h(`<button class="${cls}">${esc(label)}</button>`); btn.onclick = (e) => { e.stopPropagation(); fn(btn); }; bar.append(btn); };
    if (single && (single.type === 'text' || single.type === 'callout')) add('Modifier', () => this.editText(this.sel.pageId, single));
    if (single && single.type === 'note') add('Ouvrir', () => this.editNote(this.sel.pageId, single));
    if (single && single.type === 'link') { add('Ouvrir', () => this.followLink(single)); add('Modifier', () => this.editLink(single)); }
    if (single && single.type === 'sound') add('Écouter', () => this.playSound(single));
    add('Style', (btn) => this.stylePopover(btn));
    add('Copier', () => { this.copySel(); toast('Copié'); });
    add('Dupliquer', () => this.duplicateSel());
    add('Supprimer', () => this.deleteSel(), 'danger');
    add('…', (btn) => this.selMoreMenu(btn));
    this.root.append(bar);
    const top = r.top + (b.y) * this.zoom - 52, left = r.left + (b.x + b.w / 2) * this.zoom;
    bar.style.left = Math.max(sr.left + 8, Math.min(left - bar.offsetWidth / 2, sr.right - bar.offsetWidth - 8)) + 'px';
    bar.style.top = (top < sr.top + 6 ? r.top + (b.y + b.h) * this.zoom + 14 : top) + 'px';
  }
  selMoreMenu(btn) {
    const objs = this.selObjs();
    menu(btn, [
      { label: 'Premier plan', icon: 'front', onClick: () => this.reorderSel(1) },
      { label: 'Arrière-plan', icon: 'backward', onClick: () => this.reorderSel(-1) },
      { label: 'Déplacer vers le calque', icon: 'layers', sub: this.st.layers.map(L => ({ label: L.name, checked: objs.every(o => (o.layer || this.st.layers[0].id) === L.id), onClick: () => { this.checkpoint(); objs.forEach(o => o.layer = L.id); this.renderAnnots(this.sel.pageId); } })) },
      { label: 'Ajouter à la bibliothèque', icon: 'library', onClick: () => this.saveSelToLibrary() },
      objs.length === 1 && ['image', 'stamp', 'text', 'callout'].includes(objs[0].type) && { label: 'Pivoter de 90°', icon: 'rotateR', onClick: () => { this.checkpoint(); objs[0].rot = ((objs[0].rot || 0) + 90) % 360; this.renderAnnots(this.sel.pageId); } },
      { label: 'Verrouiller', icon: 'lock', onClick: () => { this.checkpoint(); objs.forEach(o => o.locked = true); this.clearSelection(); toast('Objets verrouillés (déverrouillage : menu Plus)'); } },
      { label: 'Couper', icon: 'copy', onClick: () => { this.copySel(); this.deleteSel(); } },
    ]);
  }
  startMove(e, g) {
    e.preventDefault?.();
    this.capture(e.pointerId);
    g.kind = 'move'; g.snap = this.snapshot(); g.orig = this.selObjs().map(o => structuredClone(o)); g.touchLock = true;
    this.gesture = g;
    $$('.sel-menu', this.root).forEach(x => x.remove());
  }
  dragMove(g, x, y) {
    if (!g.moved) return;
    const dx = x - g.x0, dy = y - g.y0;
    const objs = this.selObjs();
    objs.forEach((o, i) => { Object.assign(o, structuredClone(g.orig[i])); M.translate(o, dx, dy); });
    this.renderAnnots(g.pageId);
  }
  endMove(g) {
    if (g.moved) { this.undoStack.push(g.snap); this.redoStack = []; this.selObjs().forEach(o => o.modified = Date.now()); this.markDirty(); }
    else {
      // toucher sans déplacer sur un objet sélectionné
      const o = this.topHit(g.pageId, g.x, g.y);
      if (o && this.editable(o) && !this.sel.ids.has(o.id)) this.select(g.pageId, [o.id]);
      else if (o && o.type === 'note') this.editNote(g.pageId, o);
    }
    this.renderSelectionUi(g.pageId);
  }
  // Points de contrôle d'un trait à main levée : [indice du point, position]
  inkControls(o) {
    const pts = o.points;
    if (pts.length < 2) return [[0, pts[0]]];
    const acc = [0];
    for (let i = 1; i < pts.length; i++) acc.push(acc[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    const L = acc.at(-1);
    const n = Math.max(2, Math.min(12, Math.round(L * this.zoom / 70) + 1));
    const out = [];
    for (let k = 0; k < n; k++) {
      const s = L * k / (n - 1);
      let j = 0; while (j < pts.length - 1 && acc[j] < s) j++;
      out.push([j, pts[j]]);
    }
    return out.filter((c, i, a) => i === 0 || c[0] !== a[i - 1][0]);
  }
  startHandle(e, which) {
    e.preventDefault(); e.stopPropagation();
    // double-toucher un sommet le supprime (polygones, nuages, polylignes, mesures)
    const now = performance.now(), last = this._vtxTap;
    this._vtxTap = { which, t: now };
    if (which[0] === 'p' && last && last.which === which && now - last.t < 380) {
      const o = this.selObjs()[0], i = +which.slice(1);
      const min = M.isClosedShape(o) ? 3 : 2;
      if (o && o.points && o.points.length > min && !(o.type === 'measure' && o.kind === 'distance')) {
        this.checkpoint(); o.points.splice(i, 1); o.modified = Date.now();
        this._vtxTap = null; this.markDirty(); this.renderAnnots(this.sel.pageId);
        return;
      }
    }
    const pe = this.pageEls.get(this.sel.pageId);
    const [x, y] = this.toPage(pe, e.clientX, e.clientY);
    this.capture(e.pointerId);
    this.gesture = { id: e.pointerId, kind: 'handle', which, pageId: this.sel.pageId, pe, x0: x, y0: y, x, y, moved: false, snap: this.snapshot(), orig: this.selObjs().map(o => structuredClone(o)), box: this.selBox(), touchLock: true };
    $$('.sel-menu', this.root).forEach(x => x.remove());
  }
  dragHandle(g, x, y) {
    const objs = this.selObjs();
    let w = g.which;
    // milieu d'un segment : insère un nouveau sommet (une ligne devient une polyligne)
    if (w[0] === 'm') {
      const o = objs[0], i = +w.slice(1);
      if (o.type === 'line') { o.type = 'polyline'; o.points = [[o.x1, o.y1], [o.x2, o.y2]]; delete o.x1; delete o.y1; delete o.x2; delete o.y2; }
      o.points.splice(i + 1, 0, [x, y]);
      w = g.which = 'p' + (i + 1);
    }
    // coin d'un rectangle : il devient un polygone (le bord en nuage est conservé)
    if (w[0] === 'c') {
      const o = objs[0];
      o.points = M.rectPts(o); o.type = 'polygon';
      delete o.x; delete o.y; delete o.w; delete o.h;
      w = g.which = 'p' + w.slice(1);
    }
    if (w[0] === 'k') {
      // déformation douce d'un trait : les points voisins suivent, de moins en moins en s'éloignant
      const o = objs[0], src = g.orig[0].points, i = +w.slice(1);
      const acc = [0];
      for (let j = 1; j < src.length; j++) acc.push(acc[j - 1] + Math.hypot(src[j][0] - src[j - 1][0], src[j][1] - src[j - 1][1]));
      const sig = Math.max(acc.at(-1) / Math.max(1, this.inkControls(g.orig[0]).length - 1) * 0.6, 4);
      const dx = x - g.x0, dy = y - g.y0;
      o.points = src.map((p, j) => { const k = Math.exp(-0.5 * ((acc[j] - acc[i]) / sig) ** 2); return [round2(p[0] + dx * k), round2(p[1] + dy * k), ...p.slice(2)]; });
      this.renderAnnots(g.pageId); return;
    }
    if (w[0] === 'p') {
      const i = +w.slice(1), o = objs[0];
      if (o.type === 'line') { if (i === 0) { o.x1 = x; o.y1 = y; } else { o.x2 = x; o.y2 = y; } }
      else o.points[i] = [x, y];
      this.renderAnnots(g.pageId); return;
    }
    if (w === 'tip') { objs[0].ax = x; objs[0].ay = y; this.renderAnnots(g.pageId); return; }
    const b = g.box;
    let x1 = b.x, y1 = b.y, x2 = b.x + b.w, y2 = b.y + b.h;
    const dx = x - g.x0, dy = y - g.y0;
    if (w.includes('w')) x1 += dx; if (w.includes('e')) x2 += dx;
    if (w.includes('n')) y1 += dy; if (w.includes('s')) y2 += dy;
    // conserver les proportions pour les images, signatures et tampons (coins)
    const keepRatio = objs.length === 1 && ['image', 'stamp'].includes(objs[0].type) && w.length === 2;
    if (keepRatio && b.w && b.h) {
      const k = Math.max((x2 - x1) / b.w, (y2 - y1) / b.h);
      const nw = b.w * k, nh = b.h * k;
      if (w.includes('w')) x1 = x2 - nw; else x2 = x1 + nw;
      if (w.includes('n')) y1 = y2 - nh; else y2 = y1 + nh;
    }
    const to = { x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.max(2, Math.abs(x2 - x1)), h: Math.max(2, Math.abs(y2 - y1)) };
    objs.forEach((o, i) => {
      Object.assign(o, structuredClone(g.orig[i]));
      M.scaleTo(o, b, to);
      if (o.type === 'text' || o.type === 'callout') this.fitTextHeight(o);
    });
    this.renderAnnots(g.pageId);
  }
  endHandle(g) {
    this.undoStack.push(g.snap); this.redoStack = [];
    this.markDirty();
    this.renderSelectionUi(g.pageId);
  }
  deleteSel() {
    if (!this.sel) return;
    this.checkpoint();
    const pid = this.sel.pageId;
    this.st.annots[pid] = this.annots(pid).filter(o => !this.sel.ids.has(o.id));
    this.sel = null;
    this.renderAnnots(pid); this.renderProps();
  }
  copySel() { const objs = this.selObjs(); if (objs.length) this.clipboard = { objs: structuredClone(objs), assets: Object.fromEntries(objs.filter(o => o.asset).map(o => [o.asset, this.st.assets[o.asset]])) }; }
  duplicateSel() {
    const objs = this.selObjs(); if (!objs.length) return;
    this.checkpoint();
    const pid = this.sel.pageId;
    const copies = objs.map(o => { const c = structuredClone(o); c.id = M.uid(); M.translate(c, 12, 12); return c; });
    this.annots(pid).push(...copies);
    this.select(pid, copies.map(c => c.id));
    this.renderAnnots(pid);
  }
  paste(pageId, at) {
    if (!this.clipboard) { toast('Rien à coller'); return; }
    pageId ||= this.st.pages[this.currentPageIndex()].id;
    this.checkpoint();
    Object.assign(this.st.assets, this.clipboard.assets || {});
    const copies = this.clipboard.objs.map(o => { const c = structuredClone(o); c.id = M.uid(); c.layer = this.activeLayer(); return c; });
    const b = M.unionBox(copies.map(M.bbox));
    const pe = this.pageEls.get(pageId);
    const target = at || [pe.w / 2, pe.h / 2];
    copies.forEach(c => M.translate(c, target[0] - (b.x + b.w / 2), target[1] - (b.y + b.h / 2)));
    this.annots(pageId).push(...copies);
    this.select(pageId, copies.map(c => c.id));
    this.renderAnnots(pageId);
  }
  reorderSel(dir) {
    this.checkpoint();
    const pid = this.sel.pageId, list = this.annots(pid);
    const sel = list.filter(o => this.sel.ids.has(o.id)), rest = list.filter(o => !this.sel.ids.has(o.id));
    this.st.annots[pid] = dir > 0 ? [...rest, ...sel] : [...sel, ...rest];
    this.renderAnnots(pid);
  }
  applyToSel(patch) {
    const objs = this.selObjs(); if (!objs.length) return;
    this.checkpoint();
    for (const o of objs) {
      for (const [k, v] of Object.entries(patch)) {
        if (k === 'width' && ['text', 'callout', 'stamp', 'image', 'note', 'markup'].includes(o.type)) continue;
        if (k === 'size' && !['text', 'callout', 'measure'].includes(o.type)) continue;
        o[k] = v;
      }
      if (patch.cloud != null && o.type === 'ellipse') o.cloud = patch.cloud;
      if (o.type === 'text' || o.type === 'callout') this.fitTextHeight(o);
      o.modified = Date.now();
    }
    this.renderAnnots(this.sel.pageId);
    if (this.editing) this.syncTextEditor();
  }
  longPress(pageId, x, y, cx, cy) {
    const o = this.topHit(pageId, x, y);
    if (o && this.editable(o)) { this.select(pageId, [o.id]); return; }
    if (navigator.vibrate) navigator.vibrate(10);
    menu({ x: cx, y: cy }, [
      { label: 'Coller', icon: 'paste', disabled: !this.clipboard, onClick: () => this.paste(pageId, [x, y]) },
      { label: 'Ajouter un texte', icon: 'textTool', onClick: () => { const st = this.styles.text; const t = this.newObj('text', { ...pick(st, ['color', 'font', 'size', 'bold', 'italic', 'underline', 'strike', 'align', 'fill', 'border', 'borderWidth']), x, y, w: 200, h: st.size * M.LINE_H + 2 * M.TEXT_PAD, text: '' }); this.addObj(pageId, t); this.select(pageId, [t.id]); this.editText(pageId, t, true); } },
      { label: 'Ajouter une note', icon: 'note', onClick: () => { const n = this.newObj('note', { x: x - 11, y: y - 11, w: 22, h: 22, color: this.styles.note.color, text: '' }); this.addObj(pageId, n); this.editNote(pageId, n); } },
      { label: 'Tampon ici', icon: 'stamp', onClick: () => this.placeStampOrSignature(pageId, x, y, 'stamp') },
      { label: 'Signature ici', icon: 'signature', onClick: () => this.placeStampOrSignature(pageId, x, y, 'signature') },
      { sep: true },
      { label: 'Ajouter un signet sur cette page', icon: 'bookmark', onClick: () => this.addBookmark(pageId) },
    ]);
  }

  // =====================================================================
  //  Texte
  // =====================================================================
  fitTextHeight(o) {
    const { h: needed } = M.textMetrics(o);
    o.h = needed;
  }
  editText(pageId, o, isNew = false) {
    this.commitTextEdit();
    const pe = this.pageEls.get(pageId);
    const ta = h('<textarea class="ed-textedit" spellcheck="true"></textarea>');
    ta.value = o.text || '';
    this.editing = { pageId, obj: o, ta, isNew, snap: this.snapshot(), before: o.text };
    pe.el.append(ta);
    this.syncTextEditor();
    this.renderAnnots(pageId);
    ta.addEventListener('input', () => { o.text = ta.value; this.fitTextHeight(o); this.syncTextEditor(); });
    ta.addEventListener('blur', () => setTimeout(() => {
      if (!this.editing || this.editing.ta !== ta) return;
      const a = document.activeElement;
      if (a === ta || (a && a.closest && a.closest('.ed-props, .pop-back, .modal-back'))) return;
      this.commitTextEdit();
    }, 150));
    ta.addEventListener('keydown', (e) => { if (e.key === 'Escape') { ta.blur(); this.commitTextEdit(); } });
    setTimeout(() => { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }, 30);
    $$('.sel-menu', this.root).forEach(x => x.remove());
    this.renderProps();
  }
  syncTextEditor() {
    const ed = this.editing; if (!ed) return;
    const o = ed.obj, z = this.zoom, ta = ed.ta;
    Object.assign(ta.style, {
      left: o.x * z + 'px', top: o.y * z + 'px', width: o.w * z + 'px', height: Math.max(o.h, M.textMetrics(o).h) * z + 'px',
      font: M.fontCss(o, o.size * z), lineHeight: (o.size * M.LINE_H * z) + 'px', padding: M.TEXT_PAD * z + 'px', color: o.color,
      textAlign: o.align || 'left', textDecoration: [o.underline && 'underline', o.strike && 'line-through'].filter(Boolean).join(' ') || 'none',
      background: o.fill || 'rgba(255,255,255,.6)', border: o.border && o.borderWidth ? `${o.borderWidth * z}px solid ${o.border}` : '1px dashed #2f6fdf',
      transform: o.rot ? `rotate(${o.rot}deg)` : '',
    });
  }
  commitTextEdit() {
    const ed = this.editing; if (!ed) return;
    this.editing = null;
    const o = ed.obj;
    o.text = ed.ta.value.replace(/\s+$/, '');
    ed.ta.remove();
    if (!o.text.trim()) {
      // texte vide : suppression
      this.st.annots[ed.pageId] = this.annots(ed.pageId).filter(x => x !== o);
      if (this.sel && this.sel.ids.has(o.id)) this.sel = null;
      if (ed.isNew) this.undoStack.pop();
    } else if (o.text !== ed.before && !ed.isNew) { this.undoStack.push(ed.snap); this.redoStack = []; }
    this.fitTextHeight(o);
    o.modified = Date.now();
    this.markDirty();
    this.renderAnnots(ed.pageId);
    this.renderProps();
  }

  async editNote(pageId, o, readOnly = false) {
    const body = h(`<div><textarea class="field" rows="6" ${readOnly ? 'readonly' : ''} placeholder="Votre commentaire…">${esc(o.text || '')}</textarea>
      <div class="note-meta">${esc(o.author || '')} · ${new Date(o.modified || o.created).toLocaleString('fr-FR')}</div></div>`);
    const r = await modal({ title: 'Note', body, actions: readOnly ? [{ label: 'Fermer', primary: true }] : [{ label: 'Supprimer', danger: true, value: 'del' }, { label: 'OK', primary: true, value: 'ok' }] });
    if (readOnly) return;
    const text = $('textarea', body).value;
    if (r === 'del') { this.select(pageId, [o.id]); this.deleteSel(); return; }
    if (text !== (o.text || '')) { this.checkpoint(); o.text = text; o.modified = Date.now(); this.renderAnnots(pageId); }
  }

  // ---------- Texte du document (surlignage, recherche) ----------
  async ensureText(pageId) {
    if (this.textCache.has(pageId)) return this.textCache.get(pageId);
    const pg = this.st.pages.find(p => p.id === pageId);
    if (!pg || pg.src.t !== 'pdf') { this.textCache.set(pageId, []); return []; }
    const lib = await pdfjs();
    const page = await this.pdfDocs[pg.src.doc].getPage(pg.src.i + 1);
    const vp = page.getViewport({ scale: 1, rotation: pg.rot });
    const tc = await page.getTextContent();
    const items = [];
    for (const it of tc.items) {
      if (!it.str) continue;
      const tx = lib.Util.transform(vp.transform, it.transform);
      const fh = Math.hypot(tx[2], tx[3]);
      const ang = Math.atan2(tx[1], tx[0]);
      const cos = Math.cos(ang), sin = Math.sin(ang);
      const w = it.width * (vp.scale || 1);
      // coins : origine sur la ligne de base, direction du texte, hauteur vers le haut
      const ox = tx[4], oy = tx[5];
      const ux = sin * fh, uy = -cos * fh;
      const corners = [[ox, oy], [ox + cos * w, oy + sin * w], [ox + cos * w + ux, oy + sin * w + uy], [ox + ux, oy + uy]];
      const xs = corners.map(c => c[0]), ys = corners.map(c => c[1]);
      items.push({ str: it.str, x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys), vertical: Math.abs(sin) > 0.7 });
    }
    this.textCache.set(pageId, items);
    return items;
  }
  textRange(pageId, x0, y0, x1, y1) {
    const items = this.textCache.get(pageId);
    if (!items || !items.length) return [];
    const near = (x, y) => {
      let best = -1, bd = Infinity;
      items.forEach((it, i) => {
        const dx = Math.max(it.x - x, 0, x - (it.x + it.w)), dy = Math.max(it.y - y, 0, y - (it.y + it.h));
        const d = dx + dy * 3;
        if (d < bd) { bd = d; best = i; }
      });
      return bd < 30 ? best : -1;
    };
    let a = near(x0, y0), b = near(x1, y1);
    if (a < 0 || b < 0) return [];
    const charAt = (it, x, y) => {
      const n = it.str.length;
      const f = it.vertical ? (y - it.y) / (it.h || 1) : (x - it.x) / (it.w || 1);
      return Math.max(0, Math.min(n, Math.round(f * n)));
    };
    let ca = charAt(items[a], x0, y0), cb = charAt(items[b], x1, y1);
    if (a > b || (a === b && ca > cb)) { [a, b] = [b, a]; [ca, cb] = [cb, ca]; }
    const rects = [];
    for (let i = a; i <= b; i++) {
      const it = items[i], n = it.str.length || 1;
      const s = i === a ? ca : 0, e = i === b ? cb : n;
      if (e <= s && !(a === b)) continue;
      if (it.vertical) rects.push([it.x, it.y + it.h * s / n, it.w, it.h * Math.max(e - s, 0.3) / n]);
      else rects.push([it.x + it.w * s / n, it.y, it.w * Math.max(e - s, 0.3) / n, it.h]);
    }
    // fusion des rectangles d'une même ligne
    const merged = [];
    for (const r of rects) {
      const last = merged[merged.length - 1];
      if (last && Math.abs(last[1] - r[1]) < r[3] * 0.4 && Math.abs(last[3] - r[3]) < r[3] * 0.4 && r[0] - (last[0] + last[2]) < r[3] * 1.2 && r[0] >= last[0]) {
        const x2 = Math.max(last[0] + last[2], r[0] + r[2]);
        last[1] = Math.min(last[1], r[1]); last[3] = Math.max(last[3], r[3]); last[2] = x2 - last[0];
      } else merged.push([...r]);
    }
    return merged.map(r => r.map(round2));
  }

  // =====================================================================
  //  Tampons, signatures, images, bibliothèque
  // =====================================================================
  async placeStampOrSignature(pageId, x, y, forced) {
    const kind = forced || this.tool;
    if (kind === 'stamp') {
      if (!this.curStamp) { await this.stampPicker(); if (!this.curStamp) return; }
      const lib = await import('./library.js');
      const o = lib.stampObject(this.curStamp, this.prefs.author);
      Object.assign(o, this.newObj('stamp', o));
      o.x = x - o.w / 2; o.y = y - o.h / 2;
      this.addObj(pageId, o);
      this.select(pageId, [o.id]);
    } else {
      if (!this.curSignature) { await this.signaturePicker(); if (!this.curSignature) return; }
      const sig = this.curSignature;
      const aid = 'a' + M.uid();
      this.st.assets[aid] = sig.dataUrl;
      const w = Math.min(180, sig.w), hh = w * sig.h / sig.w;
      const o = this.newObj('image', { asset: aid, x: x - w / 2, y: y - hh / 2, w, h: hh, sig: true, opacity: 1 });
      this.addObj(pageId, o);
      this.select(pageId, [o.id]);
    }
  }
  async stampPicker(anchor) {
    const lib = await import('./library.js');
    const s = await lib.pickStamp(anchor, this.prefs.author);
    if (s) { this.curStamp = s; await S.setSetting('curStamp', s); this.renderProps(); if (this.tool !== 'stamp') this.setTool('stamp'); toast('Touchez la page pour poser le tampon'); }
  }
  async signaturePicker(anchor) {
    const lib = await import('./library.js');
    const s = await lib.pickSignature(anchor);
    if (s) { this.curSignature = s; await S.setSetting('curSignature', s); this.renderProps(); if (this.tool !== 'signature') this.setTool('signature'); toast('Touchez la page pour poser la signature'); }
  }
  async insertImage(files) {
    files ||= await pickDeviceFiles({ accept: 'image/*', multiple: true });
    if (!files.length) return;
    const pg = this.st.pages[this.currentPageIndex()];
    const pe = this.pageEls.get(pg.id);
    const ids = [];
    this.checkpoint();
    for (const f of files) {
      const im = await normalizeImage(f, { maxDim: 2400 });
      const aid = 'a' + M.uid();
      this.st.assets[aid] = im.dataUrl;
      const k = Math.min(pe.w * 0.6 / im.width, pe.h * 0.6 / im.height, 1);
      const w = im.width * k, hh = im.height * k;
      const o = this.newObj('image', { asset: aid, x: (pe.w - w) / 2 + ids.length * 10, y: (pe.h - hh) / 2 + ids.length * 10, w, h: hh, opacity: 1 });
      this.annots(pg.id).push(o); ids.push(o.id);
    }
    this.renderAnnots(pg.id);
    this.select(pg.id, ids);
  }
  async libraryPanel(anchor) {
    const lib = await import('./library.js');
    lib.openLibrary(this, anchor);
  }
  async saveSelToLibrary() {
    const lib = await import('./library.js');
    const objs = this.selObjs();
    await lib.saveSnippet(objs, this.st.assets);
  }
  // utilisé par la bibliothèque : applique un préréglage d'outil
  applyPreset(p) {
    this.styles[p.tool] = { ...this.styles[p.tool], ...p.style };
    this.setTool(p.tool);
    this.saveStyles();
  }
  insertSnippet(sn) {
    const pg = this.st.pages[this.currentPageIndex()];
    this.clipboard = { objs: sn.objs, assets: sn.assets };
    this.paste(pg.id);
  }
  saveStyles = debounce(() => S.setSetting('toolStyles', this.styles), 300);

  // =====================================================================
  //  Réglages de l'outil ou de la sélection (fenêtre flottante, comme Documents)
  // =====================================================================
  renderProps() {
    this.renderHint();
    if (this.propsPop && document.body.contains(this.propsPop.el)) {
      const el = this.propsPop.el;
      el.innerHTML = '';
      el.append(this.propsPanel());
      this.propsPop.reposition();
    }
  }
  openProps(anchor) {
    this.propsPop = popover(anchor, this.propsPanel(), { align: 'center', cls: 'tp-pop', onClose: () => { this.propsPop = null; } });
  }
  renderHint() {
    let pill = $('.ed-hint', this.root);
    if (!this.multi) { pill && pill.remove(); return; }
    if (!pill) { pill = h('<div class="ed-hint"></div>'); $('.ed-body', this.root).append(pill); }
    pill.innerHTML = `<span>Touchez pour ajouter des points · double-touchez ou touchez le premier point pour terminer</span>`;
    const ok = h('<button class="btn small primary">Terminer</button>'); ok.onclick = () => this.finishMulti();
    const no = h('<button class="btn small">Annuler</button>'); no.onclick = () => this.finishMulti(true);
    pill.append(ok, no);
  }
  propsPanel() {
    const objs = this.selObjs();
    const editingSel = objs.length > 0;
    const t = this.tool;
    const target = editingSel ? objs[0] : (this.styles[t] || {});
    const kinds = editingSel ? new Set(objs.map(o => o.type === 'ink' && o.hl ? 'highlighter' : o.type)) : new Set([t]);
    const has = (...ks) => ks.some(k => kinds.has(k));
    const set = (patch) => {
      if (editingSel) this.applyToSel(patch);
      else { Object.assign(this.styles[t], patch); this.saveStyles(); }
      this.renderProps();
    };
    const wrap = h('<div class="tp"></div>');
    const title = editingSel ? `${objs.length} objet${objs.length > 1 ? 's' : ''} sélectionné${objs.length > 1 ? 's' : ''}` : (TOOLS[t].group === 'shape' ? 'Formes' : TOOLS[t].label);
    const head = h(`<div class="tp-head"><span class="tp-title">${esc(title)}</span></div>`);
    if (!editingSel && !['pan', 'select', 'lasso'].includes(t)) {
      const star = h(`<button class="tp-star" title="Ajouter aux Favoris">${icon('star', 22)}</button>`);
      star.onclick = () => this.addFavorite(t, this.styles[t]);
      head.append(star);
    }
    wrap.append(head);
    const sec = (label) => { const s = h(`<div class="tp-sec">${label ? `<div class="tp-label">${esc(label)}</div>` : ''}<div class="tp-row"></div></div>`); wrap.append(s); return $('.tp-row', s); };

    // choix de la forme
    if (!editingSel && TOOLS[t].group === 'shape') {
      const row = sec('');
      for (const k of ['rect', 'ellipse', 'line', 'arrow', 'polygon', 'polyline', 'cloud']) {
        const b = h(`<button class="tp-opt ${k === t ? 'on' : ''}" title="${esc(TOOLS[k].label)}">${icon(TOOLS[k].icon, 24)}</button>`);
        b.onclick = () => { this.setTool(k); this.renderProps(); };
        row.append(b);
      }
    }
    // nuage : rectangle, polygone (points touchés) ou main levée
    if (!editingSel && t === 'cloud') {
      const row = sec('Forme du nuage');
      const cur = target.shape || 'free';
      for (const [v, ic, lab] of [['free', 'pen', 'Main levée'], ['poly', 'polygon', 'Polygone'], ['rect', 'rect', 'Rectangle']]) {
        const b = h(`<button class="tp-toggle ${cur === v ? 'on' : ''}">${icon(ic, 20)} ${lab}</button>`);
        b.onclick = () => { this.finishMulti(true); set({ shape: v }); toast({ rect: 'Glissez pour tracer le nuage', poly: 'Touchez chaque angle, puis touchez le premier point pour fermer', free: 'Entourez librement la zone : le nuage suit votre tracé' }[v], 2600); };
        row.append(b);
      }
    }
    // couleur
    const noColor = has('pan', 'select', 'lasso', 'eraser', 'image', 'signature', 'redact', 'link', 'sound') || (t === 'stamp' && !editingSel);
    if (!noColor) {
      const isText = has('text', 'callout', 'date');
      const pal = has('highlighter', 'hlText') ? HIGHLIGHT : ['#000000', '#e53935', '#ffa726', '#43a047', '#1e5ad8'];
      wrap.append(this.swatchRow(isText ? 'Couleur du texte' : 'Couleur', pal, target.color, c => set({ color: c })));
    }
    // épaisseur
    if (has('pen', 'highlighter', 'line', 'arrow', 'rect', 'ellipse', 'polygon', 'polyline', 'cloud', 'distance', 'perimeter', 'area', 'calibrate', 'eraser', 'ink', 'measure', 'check', 'cross', 'mark')) {
      const max = has('eraser') ? 60 : has('highlighter') ? 40 : 24;
      wrap.append(this.sliderRow('Épaisseur', target.width ?? 2, has('eraser') ? 4 : 0.5, max, 0.5, v => `${fmt(v)} pt`, v => set({ width: v })));
    }
    // stylo : épaisseur constante ou variable selon la pression de l'Apple Pencil
    if ((!editingSel && t === 'pen') || (editingSel && [...kinds].every(k => k === 'ink'))) {
      const row = sec('Tracé');
      const cur = editingSel ? (objs.every(o => o.pressure) ? 'pressure' : 'fixed') : this.penTrace();
      for (const [v, lab] of [['fixed', 'Épaisseur constante'], ['pressure', 'Selon la pression']]) {
        const b = h(`<button class="tp-toggle ${cur === v ? 'on' : ''}">${lab}</button>`);
        b.onclick = () => set(editingSel ? { pressure: v === 'pressure' } : { trace: v });
        row.append(b);
      }
    }
    // style de bord
    if (has('line', 'arrow', 'rect', 'ellipse', 'polygon', 'polyline', 'cloud')) {
      const row = sec('Style de bord');
      for (const v of ['solid', 'dot', 'dash-s', 'dash', 'dash-l']) {
        const da = M.dashArray(v, 2);
        const b = h(`<button class="tp-opt ${(target.dash || 'solid') === v ? 'on' : ''}"><svg width="30" height="30" viewBox="0 0 30 30"><line x1="5" y1="25" x2="25" y2="5" stroke="currentColor" stroke-width="2" stroke-linecap="round" ${da ? `stroke-dasharray="${da.join(' ')}"` : ''}/></svg></button>`);
        b.onclick = () => set({ dash: v });
        row.append(b);
      }
    }
    // flèches
    if (has('line', 'arrow', 'polyline')) {
      const row = sec('Extrémités');
      const opts = [['none', 'Aucune'], ['open', 'Ouverte'], ['closed', 'Pleine']];
      for (const [key, lab] of [['startArrow', 'Début'], ['endArrow', 'Fin']]) {
        const s = h(`<select class="pp-select">${opts.map(([v, l]) => `<option value="${v}" ${(target[key] || 'none') === v ? 'selected' : ''}>${lab} : ${l}</option>`).join('')}</select>`);
        s.onchange = () => set({ [key]: s.value });
        row.append(s);
      }
    }
    // remplissage
    if (has('rect', 'ellipse', 'polygon', 'cloud')) {
      wrap.append(this.swatchRow('Remplissage', ['#000000', '#e53935', '#ffa726', '#43a047', '#1e5ad8'], target.fill, c => set({ fill: c }), true));
      if (editingSel || t !== 'cloud') {
        const row = sec('');
        const b = h(`<button class="tp-toggle ${target.cloud ? 'on' : ''}">${icon('cloud', 20)} Bord en nuage</button>`);
        b.onclick = () => set({ cloud: !target.cloud });
        row.append(b);
      }
    }
    // texte
    if (has('text', 'callout', 'date')) {
      const row = sec('Police');
      const font = h(`<select class="pp-select tp-font">${Object.entries(M.FONTS).map(([k, f]) => `<option value="${k}" ${(target.font || 'sans') === k ? 'selected' : ''}>${f.label}</option>`).join('')}</select>`);
      font.onchange = () => set({ font: font.value });
      row.append(font);
      wrap.append(this.sliderRow('Taille', target.size || 12, 6, 72, 1, v => `${v} pt`, v => set({ size: v })));
      const st = sec('Style');
      for (const [k, ic, ti] of [['bold', 'bold', 'Gras'], ['italic', 'italic', 'Italique'], ['underline', 'underline', 'Souligné'], ['strike', 'strike', 'Barré']]) {
        const b = h(`<button class="tp-opt ${target[k] ? 'on' : ''}" title="${ti}">${icon(ic, 20)}</button>`);
        b.onmousedown = e => e.preventDefault();
        b.onclick = () => set({ [k]: !target[k] }); st.append(b);
      }
      for (const [v, ic] of [['left', 'alignL'], ['center', 'alignC'], ['right', 'alignR']]) {
        const b = h(`<button class="tp-opt ${(target.align || 'left') === v ? 'on' : ''}">${icon(ic, 20)}</button>`);
        b.onmousedown = e => e.preventDefault();
        b.onclick = () => set({ align: v }); st.append(b);
      }
      wrap.append(this.swatchRow('Fond', ['#ffffff', '#fff59d', '#ffccbc', '#c8e6c9', '#bbdefb'], target.fill, c => set({ fill: c }), true));
      wrap.append(this.swatchRow('Bordure', ['#000000', '#e53935', '#ffa726', '#43a047', '#1e5ad8'], target.border, c => set({ border: c, borderWidth: target.borderWidth || 1 }), true));
    }
    // mesures
    if (has('distance', 'perimeter', 'area', 'measure', 'calibrate')) {
      if (!has('calibrate')) wrap.append(this.sliderRow('Taille du texte', target.size || 10, 6, 24, 1, v => `${v} pt`, v => set({ size: v })));
      const row = sec('Échelle');
      const b = h(`<button class="tp-toggle">${icon('calibrate', 20)} ${esc(M.scaleLabel(this.curScale()))}</button>`);
      b.onclick = () => { this.propsPop && this.propsPop.close(); this.scaleDialog(); };
      row.append(b);
    }
    // opacité
    if (has('pen', 'highlighter', 'line', 'arrow', 'rect', 'ellipse', 'polygon', 'polyline', 'cloud', 'text', 'callout', 'stamp', 'image', 'ink', 'hlText', 'underline', 'strike', 'squiggly', 'markup', 'date', 'check', 'cross', 'mark')) {
      const row = sec('Opacité');
      const cur = target.opacity ?? 1;
      for (const v of [0.25, 0.5, 0.75, 1]) {
        const b = h(`<button class="tp-opa ${Math.abs(cur - v) < 0.01 ? 'on' : ''}"><span class="tp-opa-dot" style="opacity:${v}"></span><span>${v * 100} %</span></button>`);
        b.onclick = () => set({ opacity: v });
        row.append(b);
      }
    }
    if (has('stamp') && !editingSel) {
      const row = sec('Tampon');
      const b = h(`<button class="tp-toggle">${icon('stamp', 20)} ${esc(this.curStamp ? this.curStamp.text : 'Choisir un tampon')}</button>`);
      b.onclick = () => { this.propsPop && this.propsPop.close(); this.stampPicker(); };
      row.append(b);
    }
    if (has('signature') && !editingSel) {
      const row = sec('Signature');
      const b = h(`<button class="tp-toggle">${icon('signature', 20)} ${this.curSignature ? 'Changer de signature' : 'Créer une signature'}</button>`);
      b.onclick = () => { this.propsPop && this.propsPop.close(); this.signaturePicker(); };
      row.append(b);
    }
    if (wrap.children.length === 1) wrap.append(h('<div class="tp-empty">Aucun réglage pour cet outil.</div>'));
    return wrap;
  }
  swatchRow(label, palette, value, onPick, allowNone) {
    const s = h(`<div class="tp-sec"><div class="tp-label">${esc(label)}</div><div class="tp-row tp-swatches"></div></div>`);
    const row = $('.tp-row', s);
    if (allowNone) {
      const n = h(`<button class="tp-sw none ${!value ? 'on' : ''}" title="Aucune"></button>`);
      n.onclick = () => onPick(null); row.append(n);
    }
    for (const c of palette) {
      const b = h(`<button class="tp-sw ${c === value ? 'on' : ''}" style="--c:${c}"></button>`);
      b.onmousedown = e => e.preventDefault();
      b.onclick = () => onPick(c); row.append(b);
    }
    const custom = value && !palette.includes(value);
    const m = h(`<button class="tp-sw multi ${custom ? 'on' : ''}" title="Autre couleur" ${custom ? `style="--c:${value}"` : ''}></button>`);
    m.onclick = () => colorPicker(m, value, { onPick: (c) => { if (c) onPick(c); }, title: label });
    row.append(m);
    return s;
  }
  sliderRow(label, value, min, max, step, fmtv, onSet) {
    const s = h(`<div class="tp-sec"><div class="tp-label">${esc(label)}</div><div class="tp-row tp-slider"><input type="range" min="${min}" max="${max}" step="${step}" value="${value}"><span class="tp-val">${fmtv(value)}</span></div></div>`);
    const r = $('input', s);
    r.oninput = () => { $('.tp-val', s).textContent = fmtv(+r.value); };
    r.onchange = () => onSet(+r.value);
    return s;
  }
  stylePopover(anchor) { this.openProps(anchor); }
  async addFavorite(tool, style) {
    const favs = await S.getSetting('favTools', DEFAULT_FAVS);
    favs.push({ id: M.uid(), tool, style: structuredClone(style || {}) });
    await S.setSetting('favTools', favs);
    this.favs = favs;
    toast(`« ${TOOLS[tool].label} » ajouté aux Favoris`);
    if (this.tab === 'fav') this.buildToolbar();
  }


  // =====================================================================
  //  Liens et commentaires audio
  // =====================================================================
  async linkDialog(cur = {}) {
    const body = h(`<div class="form-grid">
      <label>Type</label><select class="field" id="lt"><option value="url">Adresse web</option><option value="page">Page du document</option></select>
      <label class="l-url">Adresse</label><input class="field l-url" id="lu" placeholder="https://…" value="${esc(cur.url || '')}">
      <label class="l-page hidden">Page n°</label><input class="field l-page hidden" id="lp" type="number" min="1" max="${this.st.pages.length}" value="${cur.pageId ? this.st.pages.findIndex(p => p.id === cur.pageId) + 1 : 1}"></div>`);
    const sync = () => { const p = $('#lt', body).value === 'page'; $$('.l-url', body).forEach(e => e.classList.toggle('hidden', p)); $$('.l-page', body).forEach(e => e.classList.toggle('hidden', !p)); };
    $('#lt', body).value = cur.pageId ? 'page' : 'url';
    $('#lt', body).onchange = sync; sync();
    const ok = await modal({ title: 'Lien', body, actions: [{ label: 'Annuler', value: false }, { label: 'OK', primary: true, value: true }] });
    if (!ok) return null;
    if ($('#lt', body).value === 'page') {
      const i = Math.max(1, Math.min(this.st.pages.length, +$('#lp', body).value || 1));
      return { pageId: this.st.pages[i - 1].id, url: null };
    }
    let url = $('#lu', body).value.trim();
    if (!url) return null;
    if (!/^(https?:|mailto:|tel:)/i.test(url)) url = 'https://' + url;
    return { url, pageId: null };
  }
  async createLink(pageId, r) {
    const d = await this.linkDialog();
    if (!d) return;
    const o = this.addObj(pageId, this.newObj('link', { ...r, ...d }));
    this.select(pageId, [o.id]);
  }
  async editLink(o) {
    const d = await this.linkDialog(o);
    if (!d) return;
    this.checkpoint(); Object.assign(o, d);
  }
  async followLink(o) {
    if (o.pageId) { const i = this.st.pages.findIndex(p => p.id === o.pageId); if (i >= 0) this.goToPage(i); return; }
    if (o.url && await confirmDlg(`Ouvrir ${o.url} ?`, { title: 'Lien', ok: 'Ouvrir' })) window.open(o.url, '_blank', 'noopener');
  }
  async recordSound(pageId, x, y) {
    if (!navigator.mediaDevices || !window.MediaRecorder) { toast('L’enregistrement audio n’est pas disponible sur cet appareil'); return; }
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
    catch { toast('Accès au micro refusé'); return; }
    const chunks = [];
    const rec = new MediaRecorder(stream);
    rec.ondataavailable = e => e.data.size && chunks.push(e.data);
    const t0 = Date.now();
    const body = h(`<div class="rec"><div class="rec-dot"></div><div class="rec-time">0:00</div><p class="dlg-text">Enregistrement en cours…</p></div>`);
    const timer = setInterval(() => { const s = Math.floor((Date.now() - t0) / 1000); $('.rec-time', body).textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }, 250);
    rec.start();
    const ok = await modal({ title: 'Commentaire audio', body, sticky: true, actions: [{ label: 'Annuler', value: false }, { label: 'Terminer', primary: true, value: true }] });
    clearInterval(timer);
    const done = new Promise(r => (rec.onstop = r));
    rec.stop(); await done;
    stream.getTracks().forEach(t => t.stop());
    if (!ok || !chunks.length) return;
    const blob = new Blob(chunks, { type: rec.mimeType || 'audio/mp4' });
    const dataUrl = await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(blob); });
    const aid = 'a' + M.uid();
    this.st.assets[aid] = dataUrl;
    this.addObj(pageId, this.newObj('sound', { x: x - 11, y: y - 11, w: 22, h: 22, asset: aid, mime: blob.type, dur: Math.round((Date.now() - t0) / 1000) }));
  }
  playSound(o) {
    const url = this.st.assets[o.asset];
    if (!url) return;
    if (this._audio) { this._audio.pause(); if (this._audio._id === o.id) { this._audio = null; return; } }
    const a = new Audio(url); a._id = o.id;
    a.play().catch(() => toast('Lecture impossible'));
    a.onended = () => { this._audio = null; };
    this._audio = a;
  }

  // =====================================================================
  //  Mesures et échelle
  // =====================================================================
  curScale() { const pg = this.st.pages[this.currentPageIndex()]; return pg?.scale || this.st.scale; }
  async calibrate(pageId, lenPt) {
    const unit = this.prefs.unit || 'm';
    const body = h(`<div><p class="dlg-text">Longueur réelle du segment tracé :</p>
      <div style="display:flex;gap:8px"><input class="field" id="cl" type="text" inputmode="decimal" placeholder="ex. 5,40"><select class="field" id="cu" style="width:110px">
      ${['mm', 'cm', 'm', 'km', 'in', 'ft'].map(u => `<option ${u === unit ? 'selected' : ''}>${u}</option>`).join('')}</select></div>
      <label class="row"><span>Appliquer à toutes les pages</span><input type="checkbox" id="call"></label></div>`);
    const ok = await modal({ title: 'Étalonner l’échelle', body, actions: [{ label: 'Annuler', value: false }, { label: 'Appliquer', primary: true, value: true }] });
    if (!ok) return;
    const real = parseFloat($('#cl', body).value.replace(',', '.'));
    if (!real || real <= 0) { toast('Longueur invalide'); return; }
    const u = $('#cu', body).value;
    const UNIT_MM = { mm: 1, cm: 10, m: 1000, km: 1e6, in: 25.4, ft: 304.8 };
    const ratio = real * UNIT_MM[u] / (lenPt * M.PT_MM);
    this.setScale({ ratio, unit: u }, $('#call', body).checked ? null : pageId);
    toast(`Échelle définie : ${M.scaleLabel({ ratio, unit: u })}`);
    this.setTool(this.lastTool.measure === 'calibrate' ? 'distance' : this.lastTool.measure);
  }
  setScale(scale, pageId) {
    this.checkpoint();
    if (pageId) this.st.pages.find(p => p.id === pageId).scale = scale;
    else { this.st.scale = scale; this.st.pages.forEach(p => delete p.scale); }
    this.layout(); this.updateStatus(); this.renderProps();
  }
  async scaleDialog() {
    const cur = this.curScale() || { ratio: 100, unit: this.prefs.unit || 'm' };
    const body = h(`<div class="form-grid">
      <label>Échelle 1 :</label><input class="field" id="sr" inputmode="decimal" value="${String(+cur.ratio.toFixed(4)).replace('.', ',')}">
      <label>Unité</label><select class="field" id="su">${['mm', 'cm', 'm', 'km', 'in', 'ft'].map(u => `<option ${u === cur.unit ? 'selected' : ''}>${u}</option>`).join('')}</select>
      <label>Préréglages</label><div class="chips">${[1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000].map(r => `<button class="chip" data-r="${r}">1:${r}</button>`).join('')}</div>
      <label>Appliquer à</label><select class="field" id="sw"><option value="page">Cette page</option><option value="all">Toutes les pages</option></select></div>
      <p class="dlg-text">Pour un plan dont l’échelle est incertaine (impression, PDF recadré), utilisez plutôt l’outil « Étalonner » sur une cote connue.</p>`);
    body.addEventListener('click', e => { const c = e.target.closest('[data-r]'); if (c) $('#sr', body).value = c.dataset.r; });
    const ok = await modal({ title: 'Échelle de mesure', body, actions: [{ label: 'Annuler', value: false }, { label: 'Appliquer', primary: true, value: true }] });
    if (!ok) return;
    const ratio = parseFloat($('#sr', body).value.replace(',', '.'));
    if (!ratio || ratio <= 0) return;
    const pg = this.st.pages[this.currentPageIndex()];
    this.setScale({ ratio, unit: $('#su', body).value }, $('#sw', body).value === 'all' ? null : pg.id);
  }

  // =====================================================================
  //  Panneau latéral : miniatures, signets, annotations
  // =====================================================================
  toggleSide(tab) {
    const side = $('.ed-side', this.root);
    if ((!tab || tab === this.sideTab) && !side.classList.contains('hidden')) { side.classList.add('hidden'); return; }
    side.classList.remove('hidden');
    this.sideTab = tab || this.sideTab || 'thumbs';
    this.renderSide();
  }
  async renderSide() {
    const side = $('.ed-side', this.root);
    if (side.classList.contains('hidden')) return;
    side.innerHTML = '';
    const tabs = h(`<div class="side-tabs"></div>`);
    tabs.append(this.mkSeg([['thumbs', 'Pages'], ['outline', 'Sommaire'], ['bookmarks', 'Signets'], ['annots', 'Annotations']], this.sideTab, v => { this.sideTab = v; this.renderSide(); }));
    side.append(tabs);
    const list = h('<div class="side-list"></div>');
    side.append(list);
    if (this.sideTab === 'thumbs') {
      const cur = this.currentPageIndex();
      for (const [i, pg] of this.st.pages.entries()) {
        const it = h(`<button class="side-thumb ${i === cur ? 'on' : ''}"><div class="th-img"></div><span>${i + 1}</span></button>`);
        it.onclick = () => this.goToPage(i);
        list.append(it);
        this.thumbInto($('.th-img', it), pg, 120);
      }
    } else if (this.sideTab === 'outline') {
      let ol = null;
      try { ol = await this.pdfDocs.main.getOutline(); } catch { }
      if (!ol || !ol.length) { list.append(h('<div class="side-empty">Ce document n’a pas de sommaire.</div>')); return; }
      const add = async (items, depth) => {
        for (const o of items) {
          const b = h(`<button class="side-row" style="padding-left:${12 + depth * 14}px">${esc(o.title)}</button>`);
          b.onclick = async () => {
            try {
              const dest = typeof o.dest === 'string' ? await this.pdfDocs.main.getDestination(o.dest) : o.dest;
              if (!dest) return;
              const idx = await this.pdfDocs.main.getPageIndex(dest[0]);
              const vi = this.st.pages.findIndex(p => p.src.t === 'pdf' && p.src.doc === 'main' && p.src.i === idx);
              if (vi >= 0) this.goToPage(vi);
            } catch { }
          };
          list.append(b);
          if (o.items && o.items.length) await add(o.items, depth + 1);
        }
      };
      await add(ol, 0);
    } else if (this.sideTab === 'bookmarks') {
      const add = h(`<button class="btn small" style="margin:8px">${icon('plus', 16)} Ajouter la page actuelle</button>`);
      add.onclick = () => this.addBookmark(this.st.pages[this.currentPageIndex()].id);
      list.append(add);
      if (!this.st.bookmarks.length) list.append(h('<div class="side-empty">Aucun signet.</div>'));
      for (const bm of this.st.bookmarks) {
        const i = this.st.pages.findIndex(p => p.id === bm.pageId);
        if (i < 0) continue;
        const row = h(`<div class="side-row bm">${icon('bookmark', 16)}<span>${esc(bm.title)}</span><em>p. ${i + 1}</em><button class="icon-btn small">${icon('close', 14)}</button></div>`);
        row.onclick = (e) => { if (e.target.closest('button')) { this.checkpoint(); this.st.bookmarks = this.st.bookmarks.filter(x => x !== bm); this.renderSide(); } else this.goToPage(i); };
        list.append(row);
      }
    } else {
      let n = 0;
      for (const [i, pg] of this.st.pages.entries()) {
        const objs = this.st.annots[pg.id] || [];
        if (!objs.length) continue;
        list.append(h(`<div class="side-head">Page ${i + 1}</div>`));
        for (const o of objs) {
          n++;
          const desc = annotLabel(o, pg.scale || this.st.scale);
          const row = h(`<button class="side-row an"><span class="an-dot" style="--c:${o.color || '#888'}"></span><span class="an-t">${esc(desc)}</span><em>${esc(o.author || '')}</em></button>`);
          row.onclick = () => { this.goToPage(i, false); requestAnimationFrame(() => { this.scrollToRect(pg.id, M.bbox(o)); if (this.editable(o)) this.select(pg.id, [o.id]); }); };
          list.append(row);
        }
      }
      if (!n) list.append(h('<div class="side-empty">Aucune annotation.</div>'));
      else {
        const ex = h(`<button class="btn small" style="margin:10px">${icon('share', 16)} Exporter le résumé (CSV)</button>`);
        ex.onclick = () => this.exportSummary();
        list.prepend(ex);
      }
    }
  }
  mkSeg(opts, value, onChange) {
    const el = h('<div class="seg"></div>');
    for (const [v, l] of opts) { const b = h(`<button class="${v === value ? 'on' : ''}">${l}</button>`); b.onclick = () => onChange(v); el.append(b); }
    return el;
  }
  async thumbInto(el, pg, width) {
    const { w, h: hh } = this.pageSize(pg);
    const scale = width / w;
    const c = document.createElement('canvas');
    c.width = Math.round(w * scale * 1.5); c.height = Math.round(hh * scale * 1.5);
    c.style.width = width + 'px'; c.style.height = hh * scale + 'px';
    el.style.width = width + 'px'; el.style.height = hh * scale + 'px';
    el.append(c);
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
    try {
      if (pg.src.t === 'pdf') {
        const page = await this.pdfDocs[pg.src.doc].getPage(pg.src.i + 1);
        await page.render({ canvasContext: ctx, viewport: page.getViewport({ scale: scale * 1.5, rotation: pg.rot }) }).promise;
      } else if (pg.src.t === 'img') this.drawRotatedImage(ctx, await this.assetImage(pg.src.asset), pg, scale * 1.5);
    } catch { }
    const objs = this.st.annots[pg.id] || [];
    if (objs.length) {
      const svg = h(`<svg class="th-svg" viewBox="0 0 ${w} ${hh}" xmlns="http://www.w3.org/2000/svg"></svg>`);
      svg.innerHTML = pageSvg(objs, this.st.layers, { assetUrl: id => this.assetUrl(id), scaleFor: () => pg.scale || this.st.scale });
      el.append(svg);
    }
  }
  addBookmark(pageId) {
    const i = this.st.pages.findIndex(p => p.id === pageId);
    promptDlg('Nouveau signet', `Page ${i + 1}`, { ok: 'Ajouter', selectBase: false }).then(t => {
      if (!t) return;
      this.checkpoint();
      this.st.bookmarks.push({ pageId, title: t });
      toast('Signet ajouté');
      this.renderSide();
    });
  }
  exportSummary() {
    const rows = [['Page', 'Type', 'Contenu', 'Auteur', 'Calque', 'Date']];
    this.st.pages.forEach((pg, i) => (this.st.annots[pg.id] || []).forEach(o => rows.push([i + 1, o.type, annotLabel(o, pg.scale || this.st.scale), o.author || '', this.layerOf(o).name, new Date(o.modified || o.created || Date.now()).toLocaleString('fr-FR')])));
    const csv = '﻿' + rows.map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(';')).join('\r\n');
    const name = this.item.name.replace(/\.pdf$/i, '') + ' - annotations.csv';
    shareFiles([new File([csv], name, { type: 'text/csv' })]);
  }

  // =====================================================================
  //  Recherche
  // =====================================================================
  toggleSearch() {
    const bar = $('.ed-searchbar', this.root);
    if (!bar.classList.contains('hidden')) { bar.classList.add('hidden'); this.clearSearchMarks(); return; }
    bar.classList.remove('hidden');
    bar.innerHTML = `<label class="searchbox">${icon('search', 18)}<input type="search" placeholder="Rechercher dans le document"></label><span class="sr-count"></span>
      <button class="icon-btn small" data-s="prev">${icon('chevronDown', 18, 'style="transform:rotate(180deg)"')}</button><button class="icon-btn small" data-s="next">${icon('chevronDown', 18)}</button><button class="icon-btn small" data-s="x">${icon('close', 18)}</button>`;
    const input = $('input', bar);
    setTimeout(() => input.focus(), 50);
    input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); this.results && this.results.length && input.value === this.lastQuery ? this.stepResult(1) : this.runSearch(input.value); } });
    bar.addEventListener('click', e => {
      const b = e.target.closest('[data-s]'); if (!b) return;
      if (b.dataset.s === 'x') this.toggleSearch(); else this.stepResult(b.dataset.s === 'next' ? 1 : -1);
    });
  }
  async runSearch(q) {
    this.lastQuery = q;
    this.clearSearchMarks();
    const nq = normTxt(q);
    if (!nq) return;
    const cnt = $('.sr-count', this.root);
    cnt.textContent = 'Recherche…';
    const results = [];
    for (const pg of this.st.pages) {
      const items = await this.ensureText(pg.id);
      for (const it of items) {
        const s = normTxt(it.str);
        let k = s.indexOf(nq);
        while (k >= 0) {
          const n = it.str.length || 1;
          const r = it.vertical ? [it.x, it.y + it.h * k / n, it.w, it.h * nq.length / n] : [it.x + it.w * k / n, it.y, it.w * nq.length / n, it.h];
          results.push({ pageId: pg.id, r });
          k = s.indexOf(nq, k + 1);
        }
      }
    }
    this.results = results; this.resIdx = -1;
    cnt.textContent = results.length ? `${results.length} résultat${results.length > 1 ? 's' : ''}` : 'Aucun résultat';
    for (const res of results) {
      const pe = this.pageEls.get(res.pageId);
      pe.ui.insertAdjacentHTML('beforeend', `<rect class="search-hit" x="${res.r[0]}" y="${res.r[1]}" width="${res.r[2]}" height="${res.r[3]}"/>`);
    }
    if (results.length) this.stepResult(1);
  }
  stepResult(d) {
    if (!this.results || !this.results.length) return;
    this.resIdx = (this.resIdx + d + this.results.length) % this.results.length;
    const res = this.results[this.resIdx];
    $$('.search-hit.cur', this.root).forEach(e => e.classList.remove('cur'));
    const pe = this.pageEls.get(res.pageId);
    const hits = $$('.search-hit', this.root);
    hits[this.resIdx]?.classList.add('cur');
    $('.sr-count', this.root).textContent = `${this.resIdx + 1} / ${this.results.length}`;
    this.scrollToRect(res.pageId, { x: res.r[0], y: res.r[1] });
  }
  clearSearchMarks() { $$('.search-hit', this.root).forEach(e => e.remove()); this.results = null; }

  // =====================================================================
  //  Calques
  // =====================================================================
  layersPanel(anchor) {
    const wrap = h('<div class="layers-pop"><div class="pop-title">Calques</div><div class="ly-list"></div><button class="btn small ly-add">' + icon('plus', 16) + ' Nouveau calque</button></div>');
    const p = popover(anchor, wrap, { align: 'end' });
    const render = () => {
      const list = $('.ly-list', wrap);
      list.innerHTML = '';
      [...this.st.layers].reverse().forEach((L) => {
        const count = Object.values(this.st.annots).reduce((n, a) => n + a.filter(o => (o.layer || this.st.layers[0].id) === L.id).length, 0);
        const row = h(`<div class="ly-row ${this.activeLayer() === L.id ? 'on' : ''}">
          <button class="icon-btn small" data-l="vis" title="Afficher / masquer">${icon(L.visible ? 'eye' : 'eyeOff', 18)}</button>
          <button class="icon-btn small" data-l="lock" title="Verrouiller">${icon(L.locked ? 'lock' : 'unlock', 18)}</button>
          <button class="ly-name" data-l="act">${esc(L.name)} <em>${count}</em></button>
          <button class="icon-btn small" data-l="up" title="Monter">${icon('chevronDown', 16, 'style="transform:rotate(180deg)"')}</button>
          <button class="icon-btn small" data-l="down" title="Descendre">${icon('chevronDown', 16)}</button>
          <button class="icon-btn small" data-l="more" title="Autres actions">${icon('more', 16)}</button>
          <button class="icon-btn small ly-del" data-l="del" title="Supprimer le calque">${icon('trash', 18)}</button></div>`);
        row.onclick = async (e) => {
          const b = e.target.closest('[data-l]'); if (!b) return;
          const a = b.dataset.l, i = this.st.layers.indexOf(L);
          if (a === 'act') { this.st.activeLayer = L.id; this.save(); toast(`Calque actif : ${L.name}`); }
          else if (a === 'vis') { this.checkpoint(); L.visible = !L.visible; this.clearSelection(); this.layout(); }
          else if (a === 'lock') { this.checkpoint(); L.locked = !L.locked; this.clearSelection(); }
          else if (a === 'up' && i < this.st.layers.length - 1) { this.checkpoint(); [this.st.layers[i], this.st.layers[i + 1]] = [this.st.layers[i + 1], this.st.layers[i]]; this.layout(); }
          else if (a === 'down' && i > 0) { this.checkpoint(); [this.st.layers[i], this.st.layers[i - 1]] = [this.st.layers[i - 1], this.st.layers[i]]; this.layout(); }
          else if (a === 'del') { await this.deleteLayer(L); this.layersPanel(anchor); return; }
          else if (a === 'more') {
            // le menu remplace le panneau : on le place à l'endroit du bouton avant qu'il disparaisse
            const r = b.getBoundingClientRect();
            const pageId = this.st.pages[this.currentPageIndex()]?.id;
            const onPage = pageId ? this.annots(pageId).filter(o => this.layerOf(o) === L) : [];
            menu({ x: r.right, y: r.bottom }, [
              { label: 'Renommer', icon: 'edit', onClick: async () => { const n = await promptDlg('Nom du calque', L.name, { selectBase: false }); if (n) { this.checkpoint(); L.name = n; } this.layersPanel(anchor); } },
              { label: `Sélectionner ses dessins de cette page (${onPage.length})`, icon: 'marquee', disabled: !onPage.length, onClick: () => this.selectLayer(L, pageId) },
              { sep: true },
              { label: `Effacer tous ses dessins (${count})`, icon: 'eraser', danger: true, disabled: !count, onClick: async () => { await this.clearLayer(L, count); this.layersPanel(anchor); } },
              { label: 'Supprimer le calque', icon: 'trash', danger: true, onClick: async () => { await this.deleteLayer(L); this.layersPanel(anchor); } },
            ], { align: 'end', title: L.name });
            return;
          }
          render();
        };
        list.append(row);
      });
    };
    $('.ly-add', wrap).onclick = async () => {
      const n = await promptDlg('Nouveau calque', `Calque ${this.st.layers.length + 1}`, { ok: 'Créer', selectBase: false });
      if (!n) return;
      this.checkpoint();
      const L = { id: 'L' + M.uid(), name: n, visible: true, locked: false };
      this.st.layers.push(L); this.st.activeLayer = L.id;
      this.layersPanel(anchor);
    };
    render();
  }
  layerObjCount(L) { return Object.values(this.st.annots).reduce((n, a) => n + a.filter(o => this.layerOf(o) === L).length, 0); }
  // Supprime un calque et ses dessins (le dernier calque est remplacé par un calque vide)
  async deleteLayer(L) {
    const n = this.layerObjCount(L);
    const msg = n ? `Supprimer le calque « ${L.name} » et ses ${n} dessin${n > 1 ? 's' : ''} ? (Annuler ↶ reste possible)` : `Supprimer le calque « ${L.name} » ?`;
    if (!(await confirmDlg(msg, { ok: 'Supprimer', danger: true }))) return false;
    this.checkpoint();
    this.clearSelection(false);
    for (const k of Object.keys(this.st.annots)) this.st.annots[k] = this.st.annots[k].filter(o => this.layerOf(o) !== L);
    this.st.layers = this.st.layers.filter(x => x !== L);
    if (!this.st.layers.length) this.st.layers.push({ id: 'L' + M.uid(), name: 'Annotations', visible: true, locked: false });
    if (!this.st.layers.some(x => x.id === this.st.activeLayer)) this.st.activeLayer = this.activeLayer();
    this.layout(); this.save();
    toast(`Calque « ${L.name} » supprimé`);
    return true;
  }
  // Efface les dessins d'un calque sur toutes les pages, en gardant le calque
  async clearLayer(L, n) {
    if (!(await confirmDlg(`Effacer les ${n} dessin${n > 1 ? 's' : ''} du calque « ${L.name} » sur toutes les pages ? (Annuler ↶ reste possible)`, { ok: 'Effacer', danger: true }))) return;
    this.checkpoint();
    this.clearSelection(false);
    for (const k of Object.keys(this.st.annots)) this.st.annots[k] = this.st.annots[k].filter(o => this.layerOf(o) !== L);
    this.layout(); this.save();
  }
  // Sélectionne les dessins d'un calque sur la page en cours (pour les déplacer, les modifier ou les supprimer)
  selectLayer(L, pageId) {
    if (!L.visible) { toast('Affichez d’abord ce calque (icône œil)'); return; }
    if (L.locked) { toast('Déverrouillez d’abord ce calque (icône cadenas)'); return; }
    const ids = this.annots(pageId).filter(o => this.layerOf(o) === L && !o.locked).map(o => o.id);
    if (!ids.length) { toast('Aucun dessin modifiable de ce calque sur cette page'); return; }
    if (!['select', 'lasso', 'pan'].includes(this.tool)) this.setTool('select');
    this.select(pageId, ids);
    toast(`${ids.length} dessin${ids.length > 1 ? 's' : ''} sélectionné${ids.length > 1 ? 's' : ''}`);
  }

  // =====================================================================
  //  Pages
  // =====================================================================
  async openPageManager() {
    this.commitTextEdit(); this.clearSelection();
    const m = await import('./pages.js');
    await m.pageManager(this);
  }
  // Opérations sur les pages (utilisées par le gestionnaire de pages)
  rotatePages(ids, deg) {
    this.checkpoint();
    for (const id of ids) {
      const pg = this.st.pages.find(p => p.id === id);
      const { w, h: hh } = this.pageSize(pg);
      for (const o of this.annots(id)) M.rotateWithPage(o, deg, w, hh);
      pg.rot = (pg.rot + deg) % 360;
      this.textCache.delete(id);
    }
    this.layout();
  }
  deletePages(ids) {
    if (ids.length >= this.st.pages.length) { toast('Le document doit garder au moins une page'); return false; }
    this.checkpoint();
    this.st.pages = this.st.pages.filter(p => !ids.includes(p.id));
    for (const id of ids) delete this.st.annots[id];
    this.st.bookmarks = this.st.bookmarks.filter(b => !ids.includes(b.pageId));
    this.layout();
    return true;
  }
  duplicatePages(ids) {
    this.checkpoint();
    const out = [];
    for (const pg of [...this.st.pages]) {
      out.push(pg);
      if (ids.includes(pg.id)) {
        const c = structuredClone(pg); c.id = M.uid();
        this.st.annots[c.id] = structuredClone(this.annots(pg.id)).map(o => ({ ...o, id: M.uid() }));
        out.push(c);
      }
    }
    this.st.pages = out;
    this.layout();
  }
  movePages(ids, toIndex) {
    this.checkpoint();
    const moving = this.st.pages.filter(p => ids.includes(p.id));
    const rest = this.st.pages.filter(p => !ids.includes(p.id));
    rest.splice(Math.max(0, Math.min(rest.length, toIndex)), 0, ...moving);
    this.st.pages = rest;
    this.layout();
  }
  insertBlank(at, size = 'same', landscape = false, count = 1) {
    this.checkpoint();
    let w, hh;
    if (size === 'same') {
      const ref = this.st.pages[Math.max(0, at - 1)] || this.st.pages[0];
      const s = this.pageSize(ref); w = s.w; hh = s.h;
    } else { [w, hh] = PAGE_SIZES[size]; if (landscape) [w, hh] = [hh, w]; }
    const pages = Array.from({ length: count }, () => ({ id: M.uid(), src: { t: 'blank' }, view: [0, 0, w, hh], baseRot: 0, rot: 0 }));
    this.st.pages.splice(at, 0, ...pages);
    this.layout();
    return pages;
  }
  async insertFromFiles(at, files) {
    const b = busy('Insertion…');
    try {
      this.checkpoint();
      const added = [];
      for (const f of files) {
        const type = f.type || S.mimeFor(f.name);
        if (type === 'application/pdf' || /\.pdf$/i.test(f.name)) {
          const key = 'x' + M.uid();
          const bid = 'ext:' + M.uid();
          await S.putBlob(bid, f);
          this.st.extDocs[key] = bid;
          const d = this.pdfDocs[key] = await openPdf(f);
          for (let i = 0; i < d.numPages; i++) {
            const p = await d.getPage(i + 1);
            added.push({ id: M.uid(), src: { t: 'pdf', doc: key, i }, view: [...p.view], baseRot: p.rotate, rot: p.rotate });
          }
        } else if (type.startsWith('image/') || /\.(heic|heif)$/i.test(f.name)) {
          const im = await normalizeImage(f, { maxDim: 3000 });
          const aid = 'a' + M.uid();
          this.st.assets[aid] = im.dataUrl;
          let [pw, ph] = PAGE_SIZES.A4;
          // la page prend les proportions de l'image (largeur A4 ou hauteur A4)
          const k = im.width > im.height ? ph / im.width : pw / im.width;
          added.push({ id: M.uid(), src: { t: 'img', asset: aid }, view: [0, 0, im.width * k, im.height * k], baseRot: 0, rot: 0 });
        }
      }
      this.st.pages.splice(at, 0, ...added);
      this.layout();
      toast(`${added.length} page(s) insérée(s)`);
      return added;
    } catch (e) { toast('Insertion impossible : ' + e.message, 4000); return []; }
    finally { b.close(); }
  }
  async extractPages(ids, name) {
    const b = busy('Extraction…');
    try {
      const bytes = await exportDoc(this.st, bytesGetter(this.st), { pageIds: ids });
      const item = await S.addFile(this.item.parentId, new Blob([bytes], { type: 'application/pdf' }), name);
      toast(`« ${item.name} » créé`);
      return item;
    } finally { b.close(); }
  }

  // =====================================================================
  //  Partage, export, menu Plus
  // =====================================================================
  shareMenu(anchor) {
    menu(anchor, [
      { label: 'Partager le PDF annoté', icon: 'share', onClick: () => this.shareAs(true) },
      { label: 'Partager sans annotations', icon: 'pdf', onClick: () => this.shareAs(false) },
      { label: 'Exporter la page en image', icon: 'image', onClick: () => this.exportPageImage() },
      { label: 'Imprimer', icon: 'file', onClick: () => this.printDoc() },
      { sep: true },
      { label: 'Enregistrer une copie', icon: 'copy', onClick: () => this.saveCopy() },
      { label: 'Enregistrer maintenant', icon: 'download', onClick: () => this.bake().then(() => toast('Enregistré')).catch(() => { }) },
    ], { align: 'end' });
  }
  async shareAs(withAnnots) {
    const b = busy('Préparation du PDF…');
    try {
      const bytes = await exportDoc(this.st, bytesGetter(this.st), { annotations: withAnnots, onProgress: (i, n) => b.set(`Page ${i}/${n}…`) });
      b.close();
      await shareFiles([new File([bytes], this.item.name, { type: 'application/pdf' })]);
    } catch (e) { b.close(); toast('Export impossible : ' + e.message, 4000); }
  }
  async saveCopy() {
    const name = await promptDlg('Nom de la copie', this.item.name.replace(/\.pdf$/i, '') + ' (annoté).pdf', { ok: 'Enregistrer' });
    if (!name) return;
    const b = busy('Enregistrement…');
    try {
      const bytes = await exportDoc(this.st, bytesGetter(this.st));
      await S.addFile(this.item.parentId, new Blob([bytes], { type: 'application/pdf' }), /\.pdf$/i.test(name) ? name : name + '.pdf');
      toast('Copie enregistrée');
    } catch (e) { toast('Erreur : ' + e.message, 4000); } finally { b.close(); }
  }
  async exportPageImage() {
    const pg = this.st.pages[this.currentPageIndex()];
    const b = busy('Rendu de la page…');
    try {
      const { w, h: hh } = this.pageSize(pg);
      const scale = Math.min(3, 4000 / Math.max(w, hh));
      const c = document.createElement('canvas');
      c.width = Math.round(w * scale); c.height = Math.round(hh * scale);
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
      if (pg.src.t === 'pdf') {
        const page = await this.pdfDocs[pg.src.doc].getPage(pg.src.i + 1);
        await page.render({ canvasContext: ctx, viewport: page.getViewport({ scale, rotation: pg.rot }) }).promise;
      } else if (pg.src.t === 'img') this.drawRotatedImage(ctx, await this.assetImage(pg.src.asset), pg, scale);
      // annotations : SVG → image
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${hh}" width="${c.width}" height="${c.height}">${pageSvg(this.annots(pg.id), this.st.layers, { assetUrl: id => this.st.assets[id], scaleFor: () => pg.scale || this.st.scale })}</svg>`;
      const img = new Image();
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
      await img.decode();
      ctx.drawImage(img, 0, 0, c.width, c.height);
      const blob = await new Promise(r => c.toBlob(r, 'image/png')); freeCanvas(c);
      b.close();
      const name = this.item.name.replace(/\.pdf$/i, '') + ` - page ${this.currentPageIndex() + 1}.png`;
      const choice = await modal({ title: 'Image de la page', body: '<p class="dlg-text">Que faire de l’image ?</p>', actions: [{ label: 'Enregistrer ici', value: 'save' }, { label: 'Partager', primary: true, value: 'share' }] });
      if (choice === 'save') { await S.addFile(this.item.parentId, blob, name); toast('Image enregistrée'); }
      else if (choice === 'share') shareFiles([new File([blob], name, { type: 'image/png' })]);
    } catch (e) { b.close(); toast('Erreur : ' + e.message, 4000); }
  }
  async printDoc() {
    const b = busy('Préparation de l’impression…');
    try {
      const bytes = await exportDoc(this.st, bytesGetter(this.st));
      const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
      b.close();
      const w = window.open(url, '_blank');
      if (!w) toast('Autorisez l’ouverture de fenêtres, ou utilisez Partager → Imprimer', 4000);
      setTimeout(() => URL.revokeObjectURL(url), 120000);
    } catch (e) { b.close(); toast('Erreur : ' + e.message, 4000); }
  }
  moreMenu(anchor) {
    const lockedCount = Object.values(this.st.annots).reduce((n, a) => n + a.filter(o => o.locked).length, 0);
    // rangée de boutons en tête, comme dans Documents
    const top = h(`<div class="more-top">
      <button data-m="share">${icon('share', 24)}<span>Partager</span></button>
      <button data-m="plain">${icon('pdf', 24)}<span>Sans annot.</span></button>
      <button data-m="image">${icon('image', 24)}<span>Image</span></button></div>`);
    top.onclick = (e) => {
      const m = e.target.closest('[data-m]')?.dataset.m; if (!m) return;
      closeMenus();
      if (m === 'share') this.shareAs(true); else if (m === 'plain') this.shareAs(false); else this.exportPageImage();
    };
    menu(anchor, [
      { html: top },
      { sep: true },
      { label: 'Convertir des PDF', icon: 'convert', sub: [
        { label: 'Page actuelle en image (PNG)', icon: 'image', onClick: () => this.exportPageImage() },
        { label: 'Toutes les pages en images (ZIP)', icon: 'zip', onClick: () => this.exportAllImages() },
        { label: 'Liste des annotations (CSV)', icon: 'list', onClick: () => this.exportSummary() },
      ] },
      { label: 'Aller à la page', icon: 'forward', onClick: async () => { const v = await promptDlg('Aller à la page', String(this.currentPageIndex() + 1), { type: 'number', selectBase: false }); if (v) this.goToPage(+v - 1); } },
      { label: 'Enregistrer une copie', icon: 'copy', onClick: () => this.saveCopy() },
      { label: 'Compresser un PDF', icon: 'download', onClick: () => this.compressCopy() },
      { label: 'Imprimer', icon: 'file', onClick: () => this.printDoc() },
      { sep: true },
      { label: 'Effacer les annotations…', icon: 'trash', danger: true, onClick: async () => { if (await confirmDlg('Supprimer toutes les annotations de ce document ? Vous pourrez revenir en arrière avec « Annuler ».', { ok: 'Effacer', danger: true })) { this.checkpoint(); this.st.annots = {}; this.clearSelection(); this.layout(); } } },
      { sep: true },
      { label: this.item.favorite ? 'Retirer des Favoris' : 'Ajouter aux Favoris', icon: this.item.favorite ? 'starFill' : 'star', onClick: async () => { this.item = await S.updateItem(this.item.id, { favorite: !this.item.favorite }); toast(this.item.favorite ? 'Ajouté aux Favoris' : 'Retiré des Favoris'); } },
      { label: 'Échelle de mesure…', icon: 'calibrate', onClick: () => this.scaleDialog() },
      { label: `Déverrouiller les objets${lockedCount ? ` (${lockedCount})` : ''}`, icon: 'unlock', disabled: !lockedCount, onClick: () => { this.checkpoint(); Object.values(this.st.annots).forEach(a => a.forEach(o => delete o.locked)); toast('Objets déverrouillés'); } },
      { label: 'Enregistrer maintenant', icon: 'checkCircle', onClick: () => this.bake().then(() => toast('Enregistré')).catch(() => { }) },
      { label: 'Afficher les infos', icon: 'info', onClick: () => this.docInfo() },
    ], { align: 'end' });
  }
  // Copie allégée : chaque page devient une image JPEG (utile pour les scans lourds)
  async compressCopy() {
    const body = h(`<div><p class="dlg-text">Chaque page est convertie en image JPEG, annotations comprises. Le fichier est bien plus léger, mais le texte n’est plus sélectionnable ni recherchable. L’original n’est pas modifié.</p>
      <div class="form-grid"><label>Qualité</label><select class="field" id="cq"><option value="100">Écran (100 dpi)</option><option value="150" selected>Standard (150 dpi)</option><option value="200">Impression (200 dpi)</option></select></div></div>`);
    if (!(await modal({ title: 'Compresser un PDF', body, actions: [{ label: 'Annuler', value: false }, { label: 'Compresser', primary: true, value: true }] }))) return;
    const dpi = +$('#cq', body).value;
    const b = busy('Compression…');
    try {
      const L = await (await import('../pdfcore.js')).pdflib();
      const bytes = await exportDoc(this.st, bytesGetter(this.st));
      const d = await openPdf(bytes);
      const out = await L.PDFDocument.create();
      for (let i = 1; i <= d.numPages; i++) {
        b.set(`Compression… page ${i}/${d.numPages}`);
        const p = await d.getPage(i);
        const vp1 = p.getViewport({ scale: 1 });
        const k = Math.min(dpi / 72, Math.sqrt(14e6 / (vp1.width * vp1.height)));
        const vp = p.getViewport({ scale: k });
        const c = document.createElement('canvas'); c.width = Math.round(vp.width); c.height = Math.round(vp.height);
        const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
        await p.render({ canvasContext: ctx, viewport: vp }).promise;
        const jpg = await out.embedJpg(await (await new Promise(r => c.toBlob(r, 'image/jpeg', 0.72))).arrayBuffer());
        out.addPage([vp1.width, vp1.height]).drawImage(jpg, { x: 0, y: 0, width: vp1.width, height: vp1.height });
        c.width = c.height = 0;
      }
      d.destroy();
      const blob = new Blob([await out.save()], { type: 'application/pdf' });
      const item = await S.addFile(this.item.parentId, blob, this.item.name.replace(/\.pdf$/i, '') + ' (compressé).pdf');
      toast(`Copie compressée : ${S.formatSize(blob.size)} (au lieu de ${S.formatSize(this.item.size)})`, 4500);
      return item;
    } catch (e) { toast('Compression impossible : ' + e.message, 4000); }
    finally { b.close(); }
  }
  async exportAllImages() {
    const b = busy('Rendu des pages…');
    try {
      const { loadScript } = await import('../ui.js');
      await loadScript('vendor/jszip.min.js');
      const zip = new window.JSZip();
      const d = await openPdf(await exportDoc(this.st, bytesGetter(this.st)));
      const base = this.item.name.replace(/\.pdf$/i, '');
      for (let i = 1; i <= d.numPages; i++) {
        b.set(`Page ${i}/${d.numPages}…`);
        const p = await d.getPage(i);
        const vp1 = p.getViewport({ scale: 1 });
        const vp = p.getViewport({ scale: Math.min(2, Math.sqrt(14e6 / (vp1.width * vp1.height))) });
        const c = document.createElement('canvas'); c.width = Math.round(vp.width); c.height = Math.round(vp.height);
        const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
        await p.render({ canvasContext: ctx, viewport: vp }).promise;
        zip.file(`${base} - page ${String(i).padStart(3, '0')}.png`, await new Promise(r => c.toBlob(r, 'image/png'))); freeCanvas(c);
      }
      d.destroy();
      const blob = await zip.generateAsync({ type: 'blob' });
      b.close();
      shareFiles([new File([blob], base + ' - images.zip', { type: 'application/zip' })]);
    } catch (e) { b.close(); toast('Erreur : ' + e.message, 4000); }
  }
  async penSettings() {
    const body = h(`<div class="form-grid">
      <label>Dessin au doigt</label><select class="field" id="pf"><option value="auto">Auto (désactivé dès qu’un Apple Pencil est utilisé)</option><option value="on">Toujours autorisé</option><option value="off">Apple Pencil uniquement</option></select>
      <label>Pression du stylet</label><select class="field" id="pp"><option value="on">Épaisseur variable</option><option value="off">Épaisseur constante</option></select>
      <label>Auteur</label><input class="field" id="pa" value="${esc(this.prefs.author || '')}"></div>`);
    $('#pf', body).value = this.prefs.finger || 'auto'; $('#pp', body).value = this.penTrace() === 'pressure' ? 'on' : 'off';
    if (!(await modal({ title: 'Stylet et saisie', body, actions: [{ label: 'Annuler', value: false }, { label: 'OK', primary: true, value: true }] }))) return;
    Object.assign(this.prefs, { finger: $('#pf', body).value, pressure: $('#pp', body).value, author: $('#pa', body).value.trim() });
    if (this.styles.pen) { this.styles.pen.trace = $('#pp', body).value === 'on' ? 'pressure' : 'fixed'; this.saveStyles(); } // même réglage que dans le panneau du Stylo
    await S.setSetting('prefs', this.prefs);
    this.refreshToolbar();
  }
  async docInfo() {
    let info = {};
    try { info = (await this.pdfDocs.main.getMetadata()).info || {}; } catch { }
    const n = Object.values(this.st.annots).reduce((a, b) => a + b.length, 0);
    const rows = [['Fichier', this.item.name], ['Pages', this.st.pages.length], ['Annotations', n], ['Calques', this.st.layers.length], ['Titre', info.Title], ['Auteur', info.Author], ['Créateur', info.Creator], ['Producteur', info.Producer], ['Version PDF', info.PDFFormatVersion]].filter(r => r[1] != null && r[1] !== '');
    modal({ title: 'Infos du document', body: `<table class="info-table">${rows.map(r => `<tr><td>${esc(r[0])}</td><td>${esc(r[1])}</td></tr>`).join('')}</table>`, actions: [{ label: 'Fermer', primary: true }] });
  }
}

// ---------- utilitaires ----------
function norm(x0, y0, x1, y1) { return { x: Math.min(x0, x1), y: Math.min(y0, y1), w: Math.abs(x1 - x0), h: Math.abs(y1 - y0) }; }
function setAttrs(el, a) { for (const [k, v] of Object.entries(a)) if (v != null) el.setAttribute(k, v); }
function pick(o, keys) { const r = {}; for (const k of keys) if (o[k] !== undefined) r[k] = o[k]; return r; }
const round2 = v => Math.round(v * 100) / 100;
// Libère la mémoire d'un canvas temporaire (indispensable sur iPad : sinon les pages finissent par s'afficher en blanc)
const freeCanvas = c => { if (c) { c.width = 0; c.height = 0; } };
function fmt(v) { return String(Math.round(v * 100) / 100).replace('.', ','); }
const normTxt = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
function annotLabel(o, scale) {
  const T = { ink: o.hl ? 'Surligneur' : 'Dessin', line: o.endArrow && o.endArrow !== 'none' ? 'Flèche' : 'Ligne', rect: o.cloud ? 'Nuage' : 'Rectangle', ellipse: 'Ellipse', polygon: 'Polygone', polyline: 'Polyligne', markup: { highlight: 'Surlignage', underline: 'Soulignement', strike: 'Texte barré', squiggly: 'Ondulé' }[o.kind], text: 'Texte', callout: 'Bulle', note: 'Note', stamp: 'Tampon', image: o.sig ? 'Signature' : 'Image', measure: { distance: 'Distance', perimeter: 'Périmètre', area: 'Surface' }[o.kind] }[o.type] || o.type;
  if (o.type === 'text' || o.type === 'callout' || o.type === 'note') return `${T} : ${(o.text || '').slice(0, 80)}`;
  if (o.type === 'stamp') return `${T} : ${o.text}`;
  if (o.type === 'measure') return `${T} : ${M.measureText(o, scale)}`;
  return T;
}
