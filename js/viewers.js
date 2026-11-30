// Visionneuses plein écran : images, vidéo, audio, texte, Word (.docx), Excel (.xlsx/.xls/.csv) et fiche générique.
// Miniatures des images et vidéos (makeMediaThumb).
import { getBlob, getFile, replaceBlob, kindOf, extOf, mimeFor, formatSize, formatDate } from './store.js';
import { h, $, $$, esc, modal, toast, shareFiles, loadScript, confirmDlg } from './ui.js';
import { icon } from './icons.js';

const KIND_LABEL = {
  image: 'Image', video: 'Vidéo', audio: 'Audio', text: 'Texte', word: 'Document Word',
  excel: 'Feuille de calcul', pdf: 'Document PDF', zip: 'Archive ZIP', file: 'Fichier',
};
const KIND_ICON = new Set(['image', 'video', 'audio', 'text', 'word', 'excel', 'pdf', 'zip']);

const TEXT_VIEW_MAX = 4 * 1024 * 1024;   // au-delà : affichage tronqué, modification désactivée
const SHEET_MAX_COLS = 200;
const SHEET_MAX_CELLS = 150000;

class Closed extends Error { }

function typeLabel(item) {
  const e = extOf(item.name);
  return (KIND_LABEL[kindOf(item)] || 'Fichier') + (e ? ` (.${e.toUpperCase()})` : '');
}
const wait = ms => new Promise(r => setTimeout(r, ms));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// Décodage texte : UTF-8 strict, sinon Windows-1252 (fichiers Windows anciens).
// partial = true : tampon tronqué (un caractère multioctet peut être coupé à la fin).
function decodeText(buf, partial = false) {
  const u8 = new Uint8Array(buf);
  const bom = u8.length >= 3 && u8[0] === 0xEF && u8[1] === 0xBB && u8[2] === 0xBF;
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(u8, { stream: partial }), encoding: 'utf-8', bom };
  } catch {
    return { text: new TextDecoder('windows-1252').decode(u8), encoding: 'windows-1252', bom: false };
  }
}

// ======================================================================
// Visionneuse
// ======================================================================
export async function openViewer(item, { siblings = [] } = {}) {
  if (!item || item.kind === 'folder') return;

  const screen = h(`<div class="screen viewer" role="dialog" aria-modal="true">
    <div class="screen-bar">
      <button class="icon-btn v-close" aria-label="Fermer">${icon('close')}</button>
      <div class="title"></div>
      <div class="v-extra"></div>
      <button class="icon-btn v-share" aria-label="Partager">${icon('share')}</button>
      <button class="icon-btn v-info" aria-label="Informations">${icon('info')}</button>
    </div>
    <div class="screen-body v-body"></div>
  </div>`);
  document.body.append(screen);

  let resolveClose;
  const done = new Promise(r => { resolveClose = r; });

  const ctx = {
    screen,
    body: $('.v-body', screen),
    extra: $('.v-extra', screen),
    titleEl: $('.title', screen),
    item,
    file: null,
    closed: false,
    urls: new Set(),
    viewCleanups: [],
    beforeClose: null,   // async () => boolean
    onKey: null,
    extraInfo: null,     // () => [[libellé, valeur]]
    url(blob) {
      if (this.closed) throw new Closed();
      const u = URL.createObjectURL(blob);
      this.urls.add(u);
      return u;
    },
    revoke(u) { if (u && this.urls.delete(u)) URL.revokeObjectURL(u); },
    onCleanup(fn) { this.viewCleanups.push(fn); },
    setItem(it) {
      this.item = it;
      this.file = null;
      this.titleEl.textContent = it.name;
      getFile(it.id).then(f => { if (this.item === it) this.file = f; }, () => { });
    },
    resetView() {
      for (const fn of this.viewCleanups.splice(0)) try { fn(); } catch (e) { console.warn(e); }
      for (const u of this.urls) URL.revokeObjectURL(u);
      this.urls.clear();
      this.beforeClose = null; this.onKey = null; this.extraInfo = null;
      this.body.className = 'screen-body v-body';
      this.body.replaceChildren();
      this.extra.replaceChildren();
    },
    close,
  };
  ctx.setItem(item);

  async function close() {
    if (ctx.closed) return;
    if (ctx.beforeClose) {
      let ok = true;
      try { ok = await ctx.beforeClose(); } catch { ok = true; }
      if (!ok) return;
    }
    ctx.resetView();
    ctx.closed = true;
    document.removeEventListener('keydown', onKey);
    screen.remove();
    resolveClose();
  }

  function onKey(e) {
    if (ctx.closed || document.querySelector('.modal-back, .pop-back')) return;
    const inField = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '');
    if (e.key === 'Escape' && !inField) { e.preventDefault(); close(); return; }
    if (!inField && ctx.onKey) ctx.onKey(e);
  }
  document.addEventListener('keydown', onKey);

  $('.v-close', screen).onclick = () => close();
  $('.v-share', screen).onclick = async () => {
    const it = ctx.item;
    const f = ctx.file || await getFile(it.id);
    if (!f) { toast('Fichier introuvable'); return; }
    await shareFiles([f]);
  };
  $('.v-info', screen).onclick = () => showInfo(ctx);

  render(ctx, kindOf(item), siblings);
  return done;
}

async function render(ctx, kind, siblings = []) {
  try {
    if (kind === 'image') await renderImage(ctx, siblings);
    else if (kind === 'video' || kind === 'audio') await renderMedia(ctx, kind);
    else if (kind === 'text') await renderText(ctx);
    else if (kind === 'word') await renderWord(ctx);
    else if (kind === 'excel') await renderSheet(ctx);
    else renderCard(ctx);
  } catch (e) {
    if (e instanceof Closed || ctx.closed) return;
    console.error(e);
    ctx.resetView();
    renderCard(ctx, { note: 'Impossible d’afficher ce fichier' + (e && e.message ? ` : ${e.message}` : '.') });
  }
}

function showInfo(ctx) {
  const it = ctx.item;
  const rows = [
    ['Nom', it.name],
    ['Type', typeLabel(it)],
    ['Format', it.mime || ''],
    ['Taille', formatSize(it.size)],
    ['Créé', formatDate(it.created)],
    ['Modifié', formatDate(it.modified)],
  ];
  if (ctx.extraInfo) try { rows.push(...ctx.extraInfo()); } catch { }
  modal({
    title: 'Informations',
    body: `<table class="info-table">${rows.filter(r => r[1]).map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`).join('')}</table>`,
    actions: [{ label: 'OK', primary: true }],
  });
}

function loadingEl(msg = 'Chargement…') {
  return h(`<div class="v-loading"><div class="spinner"></div><span>${esc(msg)}</span></div>`);
}

async function blobOrFail(ctx) {
  const blob = await getBlob(ctx.item.id);
  if (ctx.closed) throw new Closed();
  if (!blob) throw new Error('contenu introuvable');
  return blob;
}

// ----------------------------------------------------------------------
// Fiche générique (autres types, .doc, .rtf, erreurs)
// ----------------------------------------------------------------------
function renderCard(ctx, { note } = {}) {
  const it = ctx.item;
  const k = kindOf(it);
  const card = h(`<div class="v-card">
    <div class="v-card-ic">${icon(KIND_ICON.has(k) ? k : 'file', 96)}</div>
    <div class="v-card-name"></div>
    <div class="v-card-meta">${esc([formatSize(it.size), typeLabel(it)].filter(Boolean).join(' · '))}</div>
    ${note ? `<p class="v-card-note">${esc(note)}</p>` : ''}
    <div class="v-card-actions"><button class="btn primary v-open">${icon('share', 20)}<span>Partager / Ouvrir avec…</span></button></div>
  </div>`);
  $('.v-card-name', card).textContent = it.name;
  $('.v-open', card).onclick = () => $('.v-share', ctx.screen).click();
  ctx.body.classList.add('v-center');
  ctx.body.append(card);
}

// ----------------------------------------------------------------------
// Images : pincement, double-tap, déplacement, balayage entre images
// ----------------------------------------------------------------------
async function renderImage(ctx, siblings) {
  let list = (siblings || []).filter(s => s && s.kind !== 'folder' && kindOf(s) === 'image');
  let idx = list.findIndex(s => s.id === ctx.item.id);
  if (idx < 0) { list = [ctx.item]; idx = 0; }

  const stage = h(`<div class="v-stage">
    <img class="v-img" alt="" draggable="false">
    <div class="v-img-msg hidden"></div>
    <button class="icon-btn v-nav prev" aria-label="Image précédente">${icon('back', 26)}</button>
    <button class="icon-btn v-nav next" aria-label="Image suivante">${icon('forward', 26)}</button>
    <div class="v-count"></div>
  </div>`);
  ctx.body.classList.add('v-body-stage');
  ctx.body.append(stage);
  const img = $('.v-img', stage), msg = $('.v-img-msg', stage);
  const prevBtn = $('.v-nav.prev', stage), nextBtn = $('.v-nav.next', stage), counter = $('.v-count', stage);

  // État : taille ajustée (fw, fh), échelle s, translation (tx, ty) depuis le centre de la scène.
  let nw = 0, nh = 0, fw = 0, fh = 0, s = 1, tx = 0, ty = 0;
  let curUrl = null, loadToken = 0, busyNav = false;

  function layout() {
    const W = stage.clientWidth, H = stage.clientHeight;
    if (!W || !H) return;
    const w0 = nw || 300, h0 = nh || 300;
    const k = Math.min(W / w0, H / h0, 3);
    fw = w0 * k; fh = h0 * k;
    img.style.width = fw + 'px'; img.style.height = fh + 'px';
    img.style.left = (W - fw) / 2 + 'px'; img.style.top = (H - fh) / 2 + 'px';
  }
  function clampT() {
    const W = stage.clientWidth, H = stage.clientHeight;
    const mx = Math.max(0, (fw * s - W) / 2), my = Math.max(0, (fh * s - H) / 2);
    tx = clamp(tx, -mx, mx); ty = clamp(ty, -my, my);
  }
  function apply(animate) {
    img.style.transition = animate ? 'transform .22s ease' : 'none';
    img.style.transform = `translate3d(${tx}px, ${ty}px, 0) scale(${s})`;
  }
  function center() { const r = stage.getBoundingClientRect(); return { cx: r.left + r.width / 2, cy: r.top + r.height / 2 }; }
  function zoomAt(x, y, ns, animate) {
    const { cx, cy } = center();
    const qx = x - cx, qy = y - cy;
    const px = (qx - tx) / s, py = (qy - ty) / s;
    s = clamp(ns, 1, 10);
    tx = qx - s * px; ty = qy - s * py;
    if (s <= 1.001) { s = 1; tx = 0; ty = 0; }
    clampT(); apply(animate);
  }
  function updateNav() {
    const multi = list.length > 1;
    prevBtn.classList.toggle('hidden', !multi); nextBtn.classList.toggle('hidden', !multi);
    prevBtn.disabled = idx <= 0; nextBtn.disabled = idx >= list.length - 1;
    counter.textContent = multi ? `${idx + 1} / ${list.length}` : '';
    counter.classList.toggle('hidden', !multi);
  }

  async function load(it, fromDir = 0) {
    const token = ++loadToken;
    ctx.setItem(it);
    updateNav();
    const blob = await getBlob(it.id);
    if (token !== loadToken || ctx.closed) return;
    msg.classList.add('hidden');
    if (!blob) { img.classList.add('hidden'); msg.textContent = 'Fichier introuvable.'; msg.classList.remove('hidden'); return; }
    const old = curUrl;
    curUrl = ctx.url(blob);
    const ok = await new Promise(res => { img.onload = () => res(true); img.onerror = () => res(false); img.src = curUrl; });
    ctx.revoke(old);
    if (token !== loadToken || ctx.closed) return;
    if (!ok) {
      img.classList.add('hidden');
      msg.textContent = 'Impossible d’afficher cette image : format non pris en charge par Safari. Utilisez « Partager » pour l’ouvrir dans une autre app.';
      msg.classList.remove('hidden');
      return;
    }
    img.classList.remove('hidden');
    nw = img.naturalWidth; nh = img.naturalHeight;
    s = 1; ty = 0; tx = fromDir * stage.clientWidth;
    layout(); apply(false);
    if (fromDir) { void img.offsetWidth; tx = 0; apply(true); }
  }

  async function go(delta) {
    const ni = idx + delta;
    if (busyNav || ni < 0 || ni >= list.length) { tx = 0; ty = 0; apply(true); return; }
    busyNav = true;
    try {
      tx = -delta * stage.clientWidth; s = 1; ty = 0; apply(true);
      await wait(180);
      idx = ni;
      await load(list[idx], delta);
    } catch (e) {
      if (!(e instanceof Closed)) console.error(e);
    } finally { busyNav = false; }
  }
  prevBtn.onclick = () => go(-1);
  nextBtn.onclick = () => go(1);
  ctx.onKey = e => {
    if (e.key === 'ArrowLeft') { e.preventDefault(); go(-1); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); go(1); }
  };
  ctx.extraInfo = () => (nw && nh ? [['Dimensions', `${nw} × ${nh} px`]] : []);

  // ---- Gestes ----
  const pts = new Map();
  let g = null, moved = false, lastTap = { t: 0, x: 0, y: 0 };

  function startPinch() {
    const [a, b] = [...pts.values()];
    const { cx, cy } = center();
    const mx = (a.x + b.x) / 2 - cx, my = (a.y + b.y) / 2 - cy;
    g = { type: 'pinch', d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, s0: s, px: (mx - tx) / s, py: (my - ty) / s };
    moved = true;
  }
  function startOne(p) {
    g = { type: s > 1.01 ? 'pan' : 'swipe', x0: p.x, y0: p.y, tx0: tx, ty0: ty };
  }

  stage.addEventListener('pointerdown', e => {
    if (e.target.closest('button')) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    try { stage.setPointerCapture(e.pointerId); } catch { }
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 1) { moved = false; startOne({ x: e.clientX, y: e.clientY }); }
    else if (pts.size === 2) startPinch();
  });
  stage.addEventListener('pointermove', e => {
    const p = pts.get(e.pointerId);
    if (!p || !g) return;
    p.x = e.clientX; p.y = e.clientY;
    if (g.type === 'pinch' && pts.size >= 2) {
      const [a, b] = [...pts.values()];
      const { cx, cy } = center();
      const mx = (a.x + b.x) / 2 - cx, my = (a.y + b.y) / 2 - cy;
      s = clamp(g.s0 * Math.hypot(a.x - b.x, a.y - b.y) / g.d0, 0.6, 12);
      tx = mx - s * g.px; ty = my - s * g.py;
      apply(false);
      return;
    }
    if (pts.size !== 1) return;
    let dx = e.clientX - g.x0, dy = e.clientY - g.y0;
    if (Math.abs(dx) > 8 || Math.abs(dy) > 8) moved = true;
    if (g.type === 'pan') { tx = g.tx0 + dx; ty = g.ty0 + dy; clampT(); apply(false); }
    else if (g.type === 'swipe' && list.length > 1 && !busyNav) {
      if ((idx === 0 && dx > 0) || (idx === list.length - 1 && dx < 0)) dx *= 0.3;
      tx = dx; ty = 0; apply(false);
    }
  });
  function endPointer(e) {
    if (!pts.has(e.pointerId)) return;
    pts.delete(e.pointerId);
    if (!g) return;
    if (g.type === 'pinch') {
      if (pts.size === 1) {
        if (s < 1) { s = 1; tx = 0; ty = 0; }
        clampT(); apply(true);
        const [p] = [...pts.values()];
        g = { type: s > 1.01 ? 'pan' : 'swipe-off', x0: p.x, y0: p.y, tx0: tx, ty0: ty };
      } else if (pts.size === 0) {
        if (s <= 1.02) { s = 1; tx = 0; ty = 0; }
        s = Math.min(s, 10);
        clampT(); apply(true);
        g = null;
      }
      return;
    }
    if (pts.size > 0) return;
    if (g.type === 'swipe') {
      const dx = e.clientX - g.x0;
      if (moved && dx < -70 && idx < list.length - 1) go(1);
      else if (moved && dx > 70 && idx > 0) go(-1);
      else { tx = 0; ty = 0; apply(true); }
    } else if (g.type === 'pan') { clampT(); apply(true); }
    if (!moved && e.type === 'pointerup') handleTap(e);
    g = null;
  }
  function handleTap(e) {
    const now = Date.now();
    if (now - lastTap.t < 320 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 40) {
      lastTap.t = 0;
      if (s > 1.05) { s = 1; tx = 0; ty = 0; apply(true); }
      else zoomAt(e.clientX, e.clientY, 2.5, true);
    } else lastTap = { t: now, x: e.clientX, y: e.clientY };
  }
  stage.addEventListener('pointerup', endPointer);
  stage.addEventListener('pointercancel', endPointer);
  stage.addEventListener('lostpointercapture', endPointer);
  stage.addEventListener('wheel', e => {
    e.preventDefault();
    zoomAt(e.clientX, e.clientY, s * Math.exp(-e.deltaY * 0.0015), false);
  }, { passive: false });
  const stopGesture = e => e.preventDefault();   // empêche le zoom de page de Safari
  for (const ev of ['gesturestart', 'gesturechange', 'gestureend']) stage.addEventListener(ev, stopGesture);

  const ro = new ResizeObserver(() => { layout(); clampT(); apply(false); });
  ro.observe(stage);
  ctx.onCleanup(() => { ro.disconnect(); img.removeAttribute('src'); });

  await load(list[idx]);
}

// ----------------------------------------------------------------------
// Vidéo / audio
// ----------------------------------------------------------------------
async function renderMedia(ctx, kind) {
  const blob = await blobOrFail(ctx);
  const url = ctx.url(blob);
  const wrap = kind === 'video'
    ? h('<div class="v-media"><video class="v-video" controls playsinline webkit-playsinline preload="metadata"></video></div>')
    : h(`<div class="v-media v-audio-card">
        <div class="v-audio-art">${icon('audio', 88)}</div>
        <div class="v-audio-name"></div>
        <audio class="v-audio" controls playsinline preload="metadata"></audio>
      </div>`);
  if (kind === 'audio') $('.v-audio-name', wrap).textContent = ctx.item.name;
  const m = $(kind === 'video' ? 'video' : 'audio', wrap);
  m.addEventListener('error', () => {
    if (ctx.closed || !m.getAttribute('src')) return;
    ctx.resetView();
    renderCard(ctx, { note: 'Ce format ne peut pas être lu par Safari. Utilisez « Partager / Ouvrir avec… » pour le lire dans une autre app.' });
  });
  m.src = url;
  ctx.body.classList.add('v-center', 'v-body-media');
  ctx.body.append(wrap);
  ctx.extraInfo = () => {
    const r = [];
    if (isFinite(m.duration) && m.duration > 0) {
      const d = Math.round(m.duration);
      r.push(['Durée', `${Math.floor(d / 3600) ? Math.floor(d / 3600) + ' h ' : ''}${Math.floor(d / 60) % 60} min ${String(d % 60).padStart(2, '0')} s`]);
    }
    if (kind === 'video' && m.videoWidth) r.push(['Dimensions', `${m.videoWidth} × ${m.videoHeight} px`]);
    return r;
  };
  ctx.onCleanup(() => { try { m.pause(); } catch { } m.removeAttribute('src'); try { m.load(); } catch { } });
}

// ----------------------------------------------------------------------
// Texte : lecture et modification
// ----------------------------------------------------------------------
async function renderText(ctx) {
  ctx.body.append(loadingEl());
  const blob = await blobOrFail(ctx);
  const truncated = blob.size > TEXT_VIEW_MAX;
  const buf = await (truncated ? blob.slice(0, TEXT_VIEW_MAX) : blob).arrayBuffer();
  if (ctx.closed) throw new Closed();
  const dec = decodeText(buf, truncated);
  let text = dec.text;
  const crlf = /\r\n/.test(text.slice(0, 20000));

  ctx.body.replaceChildren();
  ctx.body.classList.add('v-body-text');
  const wrap = h(`<div class="v-text-wrap">
    ${truncated ? `<div class="v-banner">Fichier volumineux (${esc(formatSize(blob.size))}) : seul le début est affiché, la modification est désactivée.</div>` : ''}
    ${dec.encoding !== 'utf-8' ? '<div class="v-banner">Encodage Windows (ANSI) détecté : l’enregistrement se fera en UTF-8.</div>' : ''}
    <pre class="v-text"></pre>
  </div>`);
  const pre = $('pre', wrap);
  pre.textContent = text;
  ctx.body.append(wrap);

  let ta = null, dirty = false;
  const editBtn = h(`<button class="text-btn v-edit" ${truncated ? 'disabled' : ''}>Modifier</button>`);
  const cancelBtn = h('<button class="text-btn v-cancel hidden">Annuler</button>');
  const saveBtn = h('<button class="btn small primary v-save hidden">Enregistrer</button>');
  ctx.extra.append(editBtn, cancelBtn, saveBtn);

  function setMode(edit) {
    editBtn.classList.toggle('hidden', edit);
    cancelBtn.classList.toggle('hidden', !edit);
    saveBtn.classList.toggle('hidden', !edit);
    if (edit) {
      ta = h('<textarea class="v-text v-textarea" spellcheck="false" autocapitalize="off" autocorrect="off" autocomplete="off"></textarea>');
      ta.value = text;
      ta.addEventListener('input', () => { dirty = true; });
      ta.addEventListener('keydown', e => {
        if (e.key === 'Tab') { e.preventDefault(); ta.setRangeText('\t', ta.selectionStart, ta.selectionEnd, 'end'); dirty = true; }
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') { e.preventDefault(); save(); }
      });
      pre.replaceWith(ta);
      setTimeout(() => ta.focus(), 50);
    } else if (ta) {
      pre.textContent = text;
      ta.replaceWith(pre);
      ta = null;
    }
    dirty = false;
  }
  async function save() {
    if (!ta) return;
    saveBtn.disabled = true;
    try {
      let out = ta.value;
      if (crlf) out = out.replace(/\r?\n/g, '\r\n');
      const it = ctx.item;
      const type = it.mime && it.mime !== 'application/octet-stream' ? it.mime : mimeFor(it.name, 'text/plain');
      const updated = await replaceBlob(it.id, new Blob([dec.bom ? '﻿' + out : out], { type }));
      text = ta.value;
      ctx.setItem(updated);
      setMode(false);
      toast('Enregistré');
    } catch (e) {
      console.error(e);
      toast('Enregistrement impossible : ' + (e.message || e), 4000);
    } finally { saveBtn.disabled = false; }
  }
  editBtn.onclick = () => setMode(true);
  cancelBtn.onclick = async () => {
    if (dirty && !(await confirmDlg('Les modifications non enregistrées seront perdues.', { title: 'Annuler les modifications ?', ok: 'Abandonner', danger: true }))) return;
    setMode(false);
  };
  saveBtn.onclick = () => save();
  ctx.beforeClose = async () => !dirty || confirmDlg('Les modifications non enregistrées seront perdues.', { title: 'Quitter sans enregistrer ?', ok: 'Quitter', danger: true });
  ctx.extraInfo = () => [['Encodage', dec.encoding === 'utf-8' ? 'UTF-8' + (dec.bom ? ' (avec BOM)' : '') : 'Windows-1252'], ['Lignes', String(text.split('\n').length)]];
}

// ----------------------------------------------------------------------
// Word (.docx via mammoth)
// ----------------------------------------------------------------------
function sanitizeHtml(html) {
  const doc = new DOMParser().parseFromString(`<!doctype html><html><body>${html}</body></html>`, 'text/html');
  doc.querySelectorAll('script,style,iframe,frame,object,embed,link,meta,base,form,input,button,textarea,select,svg,math').forEach(n => n.remove());
  for (const el of doc.body.querySelectorAll('*')) {
    for (const a of [...el.attributes]) {
      const n = a.name.toLowerCase(), v = a.value.trim();
      if (n.startsWith('on') || n === 'style' || n === 'srcset' || n === 'formaction') el.removeAttribute(a.name);
      else if ((n === 'href' || n === 'xlink:href') && !/^(https?:|mailto:|#)/i.test(v)) el.removeAttribute(a.name);
      else if (n === 'src' && !/^data:image\//i.test(v)) el.removeAttribute(a.name);
    }
    if (el.tagName === 'A' && el.hasAttribute('href') && !el.getAttribute('href').startsWith('#')) {
      el.setAttribute('target', '_blank'); el.setAttribute('rel', 'noopener noreferrer');
    }
  }
  const frag = document.createDocumentFragment();
  for (const n of [...doc.body.childNodes]) frag.append(document.adoptNode(n));
  return frag;
}

async function renderWord(ctx) {
  const ext = extOf(ctx.item.name);
  if (ext !== 'docx') {
    renderCard(ctx, { note: `Aperçu non disponible pour les fichiers .${ext}. Utilisez « Partager / Ouvrir avec… » pour l’ouvrir dans Pages, Word ou une autre app.` });
    return;
  }
  ctx.body.append(loadingEl('Mise en page du document…'));
  const blob = await blobOrFail(ctx);
  await loadScript('vendor/mammoth.browser.min.js');
  if (!window.mammoth) throw new Error('bibliothèque Word indisponible');
  const res = await window.mammoth.convertToHtml({ arrayBuffer: await blob.arrayBuffer() });
  if (ctx.closed) throw new Closed();
  const wrap = h('<div class="v-doc-wrap"><article class="v-page"></article></div>');
  const page = $('.v-page', wrap);
  page.append(sanitizeHtml(res.value || ''));
  if (!page.textContent.trim() && !page.querySelector('img')) page.innerHTML = '<p class="v-page-empty">Document vide.</p>';
  // Liens internes (notes de bas de page, signets) : défilement sans toucher à l'URL de l'app.
  page.addEventListener('click', e => {
    const a = e.target.closest('a[href^="#"]');
    if (!a) return;
    e.preventDefault();
    const id = decodeURIComponent(a.getAttribute('href').slice(1));
    const target = id && page.querySelector(`[id="${CSS.escape(id)}"], a[name="${CSS.escape(id)}"]`);
    if (target) target.scrollIntoView({ behavior: 'smooth', block: 'center' });
  });
  ctx.body.replaceChildren(wrap);
  ctx.body.classList.add('v-body-doc');
}

// ----------------------------------------------------------------------
// Excel (.xlsx, .xls, .csv via SheetJS)
// ----------------------------------------------------------------------
async function renderSheet(ctx) {
  ctx.body.append(loadingEl('Lecture du classeur…'));
  const blob = await blobOrFail(ctx);
  await loadScript('vendor/xlsx.full.min.js');
  const X = window.XLSX;
  if (!X) throw new Error('bibliothèque Excel indisponible');
  const buf = await blob.arrayBuffer();
  if (ctx.closed) throw new Closed();
  const isCsv = extOf(ctx.item.name) === 'csv';
  const wb = isCsv
    ? X.read(decodeText(buf).text, { type: 'string', raw: true })
    : X.read(new Uint8Array(buf), { type: 'array', cellDates: true });
  const names = wb.SheetNames || [];
  if (!names.length) throw new Error('classeur vide');

  const view = h(`<div class="v-sheet">
    <div class="v-cellbar"><span class="v-cellref"></span><span class="v-cellval"></span></div>
    <div class="v-sheet-scroll"></div>
    <div class="v-sheet-note hidden"></div>
    <div class="v-tabs" role="tablist"></div>
  </div>`);
  const scroll = $('.v-sheet-scroll', view), note = $('.v-sheet-note', view), tabs = $('.v-tabs', view);
  const cellRef = $('.v-cellref', view), cellVal = $('.v-cellval', view);
  ctx.body.replaceChildren(view);
  ctx.body.classList.add('v-body-sheet');

  let ws = null, rg = null;
  function getCell(r, c) {
    if (ws['!data']) { const row = ws['!data'][r]; return row ? row[c] : undefined; }
    return ws[X.utils.encode_cell({ r, c })];
  }
  function cellText(cell) {
    if (!cell) return '';
    if (cell.w != null) return String(cell.w);
    try { return X.utils.format_cell(cell); } catch { return cell.v == null ? '' : String(cell.v); }
  }
  function showSheet(i) {
    ws = wb.Sheets[names[i]];
    $$('button', tabs).forEach((b, j) => { b.classList.toggle('on', j === i); b.setAttribute('aria-selected', String(j === i)); });
    cellRef.textContent = ''; cellVal.textContent = '';
    note.classList.add('hidden');
    scroll.scrollTop = 0; scroll.scrollLeft = 0;
    if (!ws || !ws['!ref']) { rg = null; scroll.innerHTML = '<div class="v-empty">Feuille vide</div>'; return; }
    rg = X.utils.decode_range(ws['!ref']);
    const totalCols = rg.e.c - rg.s.c + 1, totalRows = rg.e.r - rg.s.r + 1;
    const nCols = Math.min(totalCols, SHEET_MAX_COLS);
    const nRows = Math.min(totalRows, Math.max(100, Math.floor(SHEET_MAX_CELLS / nCols)));
    const parts = ['<table class="v-grid"><thead><tr><th class="v-corner"></th>'];
    for (let c = 0; c < nCols; c++) parts.push(`<th>${X.utils.encode_col(rg.s.c + c)}</th>`);
    parts.push('</tr></thead><tbody>');
    for (let r = 0; r < nRows; r++) {
      parts.push(`<tr><th>${rg.s.r + r + 1}</th>`);
      for (let c = 0; c < nCols; c++) {
        const cell = getCell(rg.s.r + r, rg.s.c + c);
        const num = cell && (cell.t === 'n' || cell.t === 'd') ? ' class="n"' : '';
        parts.push(`<td${num}>${esc(cellText(cell))}</td>`);
      }
      parts.push('</tr>');
    }
    parts.push('</tbody></table>');
    scroll.innerHTML = parts.join('');
    if (nRows < totalRows || nCols < totalCols) {
      note.textContent = `Aperçu limité à ${nRows.toLocaleString('fr-FR')} lignes sur ${totalRows.toLocaleString('fr-FR')} et ${nCols} colonnes sur ${totalCols}.`;
      note.classList.remove('hidden');
    }
  }
  scroll.addEventListener('click', e => {
    const td = e.target.closest('td');
    if (!td || !rg) return;
    $$('td.sel', scroll).forEach(x => x.classList.remove('sel'));
    td.classList.add('sel');
    const r = rg.s.r + td.parentElement.rowIndex - 1, c = rg.s.c + td.cellIndex - 1;
    const cell = getCell(r, c);
    cellRef.textContent = X.utils.encode_cell({ r, c });
    cellVal.textContent = cell ? (cell.f ? '=' + cell.f + '  →  ' : '') + cellText(cell) : '';
  });
  names.forEach((n, i) => {
    const b = h(`<button role="tab">${esc(n)}</button>`);
    b.onclick = () => showSheet(i);
    tabs.append(b);
  });
  showSheet(0);
  ctx.extraInfo = () => [['Feuilles', String(names.length)]];

  if (isCsv) {
    const txtBtn = h('<button class="text-btn">Texte</button>');
    txtBtn.onclick = () => { ctx.resetView(); render(ctx, 'text'); };
    ctx.extra.append(txtBtn);
  }
}

// ======================================================================
// Miniatures
// ======================================================================
const THUMB = 240;

function withTimeout(p, ms) {
  let t;
  return Promise.race([p, new Promise((_, rej) => { t = setTimeout(() => rej(new Error('délai dépassé')), ms); })])
    .finally(() => clearTimeout(t));
}
function once(el, ev) {
  return new Promise((res, rej) => {
    const ok = () => { off(); res(); };
    const ko = () => { off(); rej(new Error('média illisible')); };
    const off = () => { el.removeEventListener(ev, ok); el.removeEventListener('error', ko); };
    el.addEventListener(ev, ok);
    el.addEventListener('error', ko);
  });
}
function drawThumb(src, w, h) {
  if (!w || !h) { w = THUMB; h = THUMB; }
  const k = Math.min(1, THUMB / Math.max(w, h));
  const cw = Math.max(1, Math.round(w * k)), ch = Math.max(1, Math.round(h * k));
  const c = document.createElement('canvas');
  c.width = cw; c.height = ch;
  const g = c.getContext('2d');
  if (!g) return null;
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, cw, ch);
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = 'high';
  g.drawImage(src, 0, 0, cw, ch);
  const url = c.toDataURL('image/jpeg', 0.8);
  c.width = 0; c.height = 0;   // libère la mémoire du canvas (iOS)
  return url && url.startsWith('data:image/jpeg') ? url : null;
}
async function imageThumb(blob) {
  if (typeof createImageBitmap === 'function' && blob.type !== 'image/svg+xml') {
    try {
      const bmp = await createImageBitmap(blob);
      try { return drawThumb(bmp, bmp.width, bmp.height); } finally { if (bmp.close) bmp.close(); }
    } catch { /* repli sur <img> */ }
  }
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    await withTimeout(new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error('image illisible')); img.src = url; }), 15000);
    return drawThumb(img, img.naturalWidth, img.naturalHeight);
  } finally { URL.revokeObjectURL(url); }
}
async function videoThumb(blob) {
  const url = URL.createObjectURL(blob);
  const v = document.createElement('video');
  v.muted = true; v.defaultMuted = true; v.playsInline = true;
  v.setAttribute('muted', ''); v.setAttribute('playsinline', ''); v.setAttribute('webkit-playsinline', '');
  v.preload = 'auto';
  try {
    const ready = once(v, 'loadeddata');
    v.src = url;
    v.load();
    try { const p = v.play(); if (p && p.catch) p.catch(() => { }); } catch { }   // iOS : force le chargement
    await withTimeout(ready, 15000);
    try { v.pause(); } catch { }
    const dur = isFinite(v.duration) ? v.duration : 0;
    const t = dur > 0 ? Math.min(1, dur / 2) : 0;
    if (t > 0 && Math.abs(v.currentTime - t) > 0.05) {
      const seeked = once(v, 'seeked');
      v.currentTime = t;
      await withTimeout(seeked, 8000);
    }
    await wait(60);
    if (!v.videoWidth || !v.videoHeight) return null;
    return drawThumb(v, v.videoWidth, v.videoHeight);
  } finally {
    try { v.pause(); } catch { }
    v.removeAttribute('src');
    try { v.load(); } catch { }
    URL.revokeObjectURL(url);
  }
}

export async function makeMediaThumb(blob, kind) {
  if (!blob) return null;
  try {
    if (kind === 'image') return await imageThumb(blob);
    if (kind === 'video') return await videoThumb(blob);
  } catch (e) {
    console.warn('Miniature impossible :', e && e.message);
  }
  return null;
}
