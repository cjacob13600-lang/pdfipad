// Composants d'interface : fenêtres, menus contextuels, notifications, sélecteurs.
import { icon } from './icons.js';
import { ROOT, listFolder, getItem } from './store.js';

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
export function h(html) { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild; }
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------- Notifications ----------
export function toast(msg, ms = 2600) {
  let host = $('#toasts');
  if (!host) { host = h('<div id="toasts"></div>'); document.body.append(host); }
  const el = h(`<div class="toast">${esc(msg)}</div>`);
  host.append(el);
  requestAnimationFrame(() => el.classList.add('show'));
  setTimeout(() => { el.classList.remove('show'); setTimeout(() => el.remove(), 300); }, ms);
}

export function busy(msg = 'Traitement…') {
  const el = h(`<div class="busy"><div class="busy-box"><div class="spinner"></div><div class="busy-msg">${esc(msg)}</div></div></div>`);
  document.body.append(el);
  return { set: m => { $('.busy-msg', el).textContent = m; }, close: () => el.remove() };
}

// ---------- Fenêtre modale ----------
// modal({ title, body: Element|string, actions: [{label, primary, danger, value, onClick}], wide, full, onClose })
export function modal(opts) {
  return new Promise(resolve => {
    const back = h(`<div class="modal-back"><div class="modal ${opts.wide ? 'wide' : ''} ${opts.full ? 'full' : ''} ${opts.cls || ''}" role="dialog" aria-modal="true">
      ${opts.title != null ? `<div class="modal-head"><div class="modal-title">${esc(opts.title)}</div><button class="icon-btn modal-x" aria-label="Fermer">${icon('close')}</button></div>` : ''}
      <div class="modal-body"></div>
      ${opts.actions && opts.actions.length ? '<div class="modal-foot"></div>' : ''}
    </div></div>`);
    const body = $('.modal-body', back);
    if (typeof opts.body === 'string') body.innerHTML = opts.body; else if (opts.body) body.append(opts.body);
    let done = false;
    // Un panneau ouvert sous la fenêtre ne doit pas « avaler » le premier toucher :
    // il passe sous la fenêtre le temps qu'elle est ouverte
    const under = $$('.pop-back');
    under.forEach(p => { p.style.zIndex = '999'; });
    const close = (v) => {
      if (done) return; done = true;
      under.forEach(p => { p.style.zIndex = ''; });
      back.classList.remove('show');
      setTimeout(() => back.remove(), 180);
      opts.onClose && opts.onClose(v);
      resolve(v);
    };
    const foot = $('.modal-foot', back);
    for (const a of opts.actions || []) {
      const b = h(`<button class="btn ${a.primary ? 'primary' : ''} ${a.danger ? 'danger' : ''}">${esc(a.label)}</button>`);
      b.onclick = async () => {
        if (a.onClick) { const r = await a.onClick(close); if (r === false) return; }
        close(a.value);
      };
      foot.append(b);
    }
    const x = $('.modal-x', back); if (x) x.onclick = () => close(undefined);
    back.addEventListener('pointerdown', e => { if (e.target === back && !opts.sticky) close(undefined); });
    document.body.append(back);
    requestAnimationFrame(() => back.classList.add('show'));
    opts.onOpen && opts.onOpen(back, close);
    const first = $('input,textarea,select', body);
    if (first && opts.autofocus !== false) setTimeout(() => { first.focus(); if (first.select) first.select(); }, 60);
  });
}

export function confirmDlg(message, { title = 'Confirmer', ok = 'OK', cancel = 'Annuler', danger = false } = {}) {
  return modal({ title, body: `<p class="dlg-text">${esc(message)}</p>`, actions: [{ label: cancel, value: false }, { label: ok, primary: !danger, danger, value: true }] }).then(v => !!v);
}

export function promptDlg(title, value = '', { ok = 'OK', placeholder = '', selectBase = true, type = 'text' } = {}) {
  const body = h(`<div><input class="field" type="${type}" value="${esc(value)}" placeholder="${esc(placeholder)}"></div>`);
  const input = $('input', body);
  return modal({
    title, body, autofocus: false,
    actions: [{ label: 'Annuler', value: null }, { label: ok, primary: true, onClick: () => { } }],
    onOpen: (el, close) => {
      setTimeout(() => {
        input.focus();
        const dot = value.lastIndexOf('.');
        if (selectBase && dot > 0) input.setSelectionRange(0, dot); else input.select();
      }, 60);
      input.addEventListener('keydown', e => { if (e.key === 'Enter') close(input.value); });
      $$('.modal-foot .btn', el)[1].onclick = () => close(input.value);
    },
  }).then(v => (v == null ? null : String(v)));
}

// ---------- Menu contextuel / popover ----------
// items : [{label, icon, onClick, danger, disabled, checked, sep, sub:[...]}]
export function menu(anchor, items, { align = 'start', title } = {}) {
  closeMenus();
  const back = h('<div class="pop-back"></div>');
  const pop = h(`<div class="pop">${title ? `<div class="pop-title">${esc(title)}</div>` : ''}</div>`);
  for (const it of items) {
    if (!it) continue;
    if (it.sep) { pop.append(h('<div class="pop-sep"></div>')); continue; }
    if (it.html) { const el = typeof it.html === 'string' ? h(it.html) : it.html; pop.append(el); continue; }
    const b = h(`<button class="pop-item ${it.danger ? 'danger' : ''}" ${it.disabled ? 'disabled' : ''}>
      <span class="pop-check">${it.checked ? icon('check', 18) : ''}</span>
      <span class="pop-label">${esc(it.label)}</span>${it.icon ? `<span class="pop-ic">${icon(it.icon, 20)}</span>` : ''}${it.sub ? icon('chevronRight', 16) : ''}</button>`);
    b.onclick = (e) => {
      e.stopPropagation();
      if (it.sub) { menu(b, it.sub, { title: it.label }); return; }
      closeMenus();
      it.onClick && it.onClick();
    };
    pop.append(b);
  }
  back.onpointerdown = (e) => { if (e.target === back) closeMenus(); };
  back.append(pop);
  document.body.append(back);
  placePopover(pop, anchor, align);
  return pop;
}
export function closeMenus() { $$('.pop-back').forEach(e => e.remove()); }

export function placePopover(pop, anchor, align = 'start') {
  const vw = window.innerWidth, vh = window.innerHeight;
  let r;
  if (anchor && anchor.getBoundingClientRect) r = anchor.getBoundingClientRect();
  else if (anchor && 'x' in anchor) r = { left: anchor.x, right: anchor.x, top: anchor.y, bottom: anchor.y, width: 0, height: 0 };
  else r = { left: vw / 2, right: vw / 2, top: vh / 3, bottom: vh / 3, width: 0, height: 0 };
  pop.style.visibility = 'hidden';
  pop.style.left = '0px'; pop.style.top = '0px';
  const pw = pop.offsetWidth, ph = pop.offsetHeight;
  let left = align === 'end' ? r.right - pw : align === 'center' ? r.left + r.width / 2 - pw / 2 : r.left;
  let top = r.bottom + 6;
  if (top + ph > vh - 8) top = Math.max(8, r.top - ph - 6);
  if (top + ph > vh - 8) top = Math.max(8, vh - ph - 8);
  left = Math.max(8, Math.min(left, vw - pw - 8));
  pop.style.left = left + 'px'; pop.style.top = top + 'px';
  pop.style.visibility = '';
}

// Popover libre avec contenu personnalisé
export function popover(anchor, content, { align = 'start', cls = '', onClose } = {}) {
  closeMenus();
  const back = h('<div class="pop-back"></div>');
  const pop = h(`<div class="pop panel ${cls}"></div>`);
  pop.append(content);
  back.onpointerdown = (e) => { if (e.target === back) { back.remove(); onClose && onClose(); } };
  back.append(pop);
  document.body.append(back);
  placePopover(pop, anchor, align);
  return { el: pop, close: () => { back.remove(); onClose && onClose(); }, reposition: () => placePopover(pop, anchor, align) };
}

// ---------- Sélecteur de dossier ----------
export async function pickFolder(title = 'Choisir un dossier', { exclude = [] } = {}) {
  const body = h('<div class="folder-tree"></div>');
  let selected = ROOT;
  async function renderNode(id, depth, container) {
    const item = await getItem(id);
    const row = h(`<button class="tree-row ${id === selected ? 'sel' : ''}" style="padding-left:${12 + depth * 18}px">${icon(id === ROOT ? 'home' : 'folder', 20)}<span>${esc(item.name)}</span></button>`);
    row.onclick = () => { selected = id; $$('.tree-row', body).forEach(r => r.classList.remove('sel')); row.classList.add('sel'); };
    container.append(row);
    const kids = (await listFolder(id)).filter(i => i.kind === 'folder' && !exclude.includes(i.id)).sort((a, b) => a.name.localeCompare(b.name, 'fr'));
    for (const k of kids) await renderNode(k.id, depth + 1, container);
  }
  await renderNode(ROOT, 0, body);
  return modal({ title, body, actions: [{ label: 'Annuler', value: null }, { label: 'Choisir', primary: true, onClick: (close) => { close(selected); return false; } }] });
}

// ---------- Sélection de fichiers depuis l'appareil ----------
export function pickDeviceFiles({ accept = '', multiple = true, capture = '' } = {}) {
  return new Promise(resolve => {
    const input = document.createElement('input');
    input.type = 'file'; input.accept = accept; input.multiple = multiple;
    if (capture) input.setAttribute('capture', capture);
    input.style.display = 'none';
    input.onchange = () => { resolve([...input.files]); input.remove(); };
    input.addEventListener('cancel', () => { resolve([]); input.remove(); });
    document.body.append(input);
    input.click();
  });
}

// ---------- Partage / export vers l'app Fichiers ----------
export async function shareFiles(files, title) {
  if (navigator.canShare && navigator.canShare({ files })) {
    try { await navigator.share({ files, title: title || files[0].name }); return true; }
    catch (e) { if (e.name === 'AbortError') return false; }
  }
  for (const f of files) downloadBlob(f, f.name);
  return true;
}
export function downloadBlob(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}

// ---------- Palette de couleurs ----------
export const PALETTE = [
  '#000000', '#4a4a4a', '#8e8e93', '#c7c7cc', '#ffffff',
  '#e53935', '#ff6d00', '#ffb300', '#fdd835', '#c0ca33',
  '#43a047', '#00897b', '#00acc1', '#1e88e5', '#3949ab',
  '#8e24aa', '#d81b60', '#6d4c41', '#ff8a80', '#80d8ff',
];
export const HIGHLIGHT = ['#fff176', '#a5d6a7', '#81d4fa', '#f48fb1', '#ffcc80', '#ce93d8'];

// colorPicker(anchor, current, {allowNone, onPick, recentKey})
export function colorPicker(anchor, current, { allowNone = false, onPick, title = 'Couleur', palette = PALETTE } = {}) {
  const wrap = h(`<div class="color-pop"><div class="pop-title">${esc(title)}</div><div class="swatches"></div>
    <div class="color-custom"><label>Personnalisée <input type="color" value="${/^#[0-9a-f]{6}$/i.test(current || '') ? current : '#1e88e5'}"></label>
    ${allowNone ? `<button class="btn small none-btn">Aucune</button>` : ''}</div></div>`);
  const sw = $('.swatches', wrap);
  const recent = JSON.parse(localStorageGet('recentColors') || '[]');
  const colors = [...palette, ...recent.filter(c => !palette.includes(c))].slice(0, 30);
  for (const c of colors) {
    const b = h(`<button class="swatch ${c === current ? 'sel' : ''}" style="--c:${c}" aria-label="${c}"></button>`);
    b.onclick = () => { pick(c); };
    sw.append(b);
  }
  const p = popover(anchor, wrap);
  function pick(c) {
    if (c && !palette.includes(c)) {
      const r = [c, ...recent.filter(x => x !== c)].slice(0, 10);
      localStorageSet('recentColors', JSON.stringify(r));
    }
    onPick && onPick(c);
    p.close();
  }
  $('input[type=color]', wrap).onchange = (e) => pick(e.target.value);
  const nb = $('.none-btn', wrap); if (nb) nb.onclick = () => pick(null);
  return p;
}

export function localStorageGet(k) { try { return localStorage.getItem('pdfipad:' + k); } catch { return null; } }
export function localStorageSet(k, v) { try { localStorage.setItem('pdfipad:' + k, v); } catch { } }

// Segmented control
export function segmented(options, value, onChange) {
  const el = h('<div class="seg"></div>');
  for (const o of options) {
    const b = h(`<button class="${o.value === value ? 'on' : ''}" title="${esc(o.title || o.label || '')}">${o.icon ? icon(o.icon, 18) : ''}${o.label ? `<span>${esc(o.label)}</span>` : ''}</button>`);
    b.onclick = () => { $$('button', el).forEach(x => x.classList.remove('on')); b.classList.add('on'); onChange(o.value); };
    el.append(b);
  }
  return el;
}

// Debounce
export function debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }

// Chargement paresseux d'un script classique (bibliothèques vendor)
const loaded = {};
export function loadScript(src) {
  if (!loaded[src]) loaded[src] = new Promise((res, rej) => {
    const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('Chargement impossible : ' + src));
    document.head.append(s);
  });
  return loaded[src];
}
