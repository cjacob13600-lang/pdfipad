// Bibliothèque : tampons (prédéfinis et personnalisés), signatures, styles d'outils enregistrés, éléments réutilisables.
import { icon } from '../icons.js';
import * as S from '../store.js';
import { $, $$, h, esc, toast, modal, confirmDlg, promptDlg, menu, popover, colorPicker, closeMenus } from '../ui.js';
import * as M from './model.js';
import { objSvg, stampSvg } from './render.js';

export const PREDEFINED_STAMPS = [
  { id: 'p-approuve', text: 'APPROUVÉ', sub: '{date}', color: '#2e7d32', shape: 'rounded' },
  { id: 'p-bpe', text: 'BON POUR EXÉCUTION', sub: '{auteur} – {date}', color: '#2e7d32', shape: 'rounded' },
  { id: 'p-visa', text: 'VISA', sub: '{auteur} – {date}', color: '#1565c0', shape: 'rounded' },
  { id: 'p-vso', text: 'VISA AVEC OBSERVATIONS', sub: '{date}', color: '#ef6c00', shape: 'rounded' },
  { id: 'p-conforme', text: 'CONFORME', sub: '{date}', color: '#2e7d32', shape: 'rect' },
  { id: 'p-nc', text: 'NON CONFORME', sub: '{date}', color: '#c62828', shape: 'rect' },
  { id: 'p-refuse', text: 'REFUSÉ', sub: '{date}', color: '#c62828', shape: 'rounded' },
  { id: 'p-areprendre', text: 'À REPRENDRE', sub: '', color: '#c62828', shape: 'rounded' },
  { id: 'p-vu', text: 'VU', sub: '{auteur} – {date}', color: '#1565c0', shape: 'rounded' },
  { id: 'p-info', text: 'POUR INFORMATION', sub: '', color: '#1565c0', shape: 'rounded' },
  { id: 'p-provisoire', text: 'PROVISOIRE', sub: '', color: '#6d4c41', shape: 'rect' },
  { id: 'p-brouillon', text: 'BROUILLON', sub: '', color: '#757575', shape: 'rect' },
  { id: 'p-annule', text: 'ANNULE ET REMPLACE', sub: '{date}', color: '#c62828', shape: 'rect' },
  { id: 'p-confidentiel', text: 'CONFIDENTIEL', sub: '', color: '#c62828', shape: 'rect' },
  { id: 'p-recu', text: 'REÇU LE', sub: '{date} à {heure}', color: '#1565c0', shape: 'rounded' },
  { id: 'p-urgent', text: 'URGENT', sub: '', color: '#c62828', shape: 'rounded', italic: true },
];

export function stampObject(def, author) {
  const sub = M.expandStampSub(def.sub || '', author);
  const hh = sub ? 40 : 30;
  const o = { type: 'stamp', text: def.text, sub, color: def.color, shape: def.shape || 'rounded', italic: !!def.italic, fill: def.fill || null, opacity: .9, w: 0, h: hh, x: 0, y: 0 };
  const fs = M.stampFontSizes(o);
  const w1 = M.measureWidth(def.text, { font: 'sans', bold: true, italic: o.italic, size: fs.main });
  const w2 = sub ? M.measureWidth(sub, { font: 'sans', size: fs.sub }) : 0;
  o.w = Math.max(w1, w2) + hh * 0.9;
  return o;
}
function stampPreview(def, author, width = 210) {
  const o = stampObject(def, author);
  const pad = 4;
  return `<svg viewBox="${-pad} ${-pad} ${o.w + 2 * pad} ${o.h + 2 * pad}" width="${Math.min(width, (o.w + 2 * pad) * 1.3)}" xmlns="http://www.w3.org/2000/svg">${stampSvg(o)}</svg>`;
}

// ---------- Choix d'un tampon ----------
export async function pickStamp(anchor, author) {
  return new Promise(async (resolve) => {
    const custom = await S.getSetting('stamps', []);
    const body = h(`<div class="stamp-pick">
      <div class="lib-sec">Mes tampons <button class="btn small" data-new>${icon('plus', 16)} Créer</button></div>
      <div class="stamp-grid" data-k="custom"></div>
      <div class="lib-sec">Tampons standard</div>
      <div class="stamp-grid" data-k="pre"></div></div>`);
    let done = false;
    const finish = (v, close) => { if (done) return; done = true; close && close(); resolve(v); };
    const fill = (list, k, close) => {
      const g = $(`[data-k=${k}]`, body);
      g.innerHTML = '';
      if (!list.length && k === 'custom') g.innerHTML = '<div class="side-empty">Aucun tampon personnalisé. Touchez « Créer ».</div>';
      for (const def of list) {
        const b = h(`<div class="stamp-item">${stampPreview(def, author)}${k === 'custom' ? `<button class="icon-btn small st-more">${icon('more', 16)}</button>` : ''}</div>`);
        b.onclick = (e) => {
          if (e.target.closest('.st-more')) {
            menu(e.target.closest('.st-more'), [
              { label: 'Modifier', icon: 'edit', onClick: async () => { const nd = await editStamp(def); if (nd) { Object.assign(def, nd); await S.setSetting('stamps', custom); fill(custom, 'custom', close); } } },
              { label: 'Supprimer', icon: 'trash', danger: true, onClick: async () => { custom.splice(custom.indexOf(def), 1); await S.setSetting('stamps', custom); fill(custom, 'custom', close); } },
            ]);
            return;
          }
          finish({ ...def }, close);
        };
        g.append(b);
      }
    };
    modal({
      title: 'Tampons', body, wide: true,
      onOpen: (el, close) => {
        fill(custom, 'custom', close); fill(PREDEFINED_STAMPS, 'pre', close);
        $('[data-new]', body).onclick = async () => {
          const nd = await editStamp({ id: 'c-' + M.uid(), text: 'MON TAMPON', sub: '{auteur} – {date}', color: '#1565c0', shape: 'rounded' });
          if (nd) { custom.unshift(nd); await S.setSetting('stamps', custom); fill(custom, 'custom', close); }
        };
      },
      onClose: () => finish(null),
    });
  });
}

export async function editStamp(def) {
  const prefs = await S.getSetting('prefs', {});
  const d = { ...def };
  const body = h(`<div class="stamp-edit">
    <div class="stamp-prev"></div>
    <div class="form-grid">
      <label>Texte</label><input class="field" id="t" value="${esc(d.text)}">
      <label>Sous-titre</label><select class="field" id="s">
        <option value="">Aucun</option><option value="{date}">Date</option><option value="{date} à {heure}">Date et heure</option>
        <option value="{auteur}">Auteur</option><option value="{auteur} – {date}">Auteur et date</option><option value="custom">Texte libre…</option></select>
      <label class="sub-free hidden">Texte libre</label><input class="field sub-free hidden" id="sf" placeholder="Variables : {date} {heure} {auteur}">
      <label>Couleur</label><div><button class="pp-color" id="c"><span class="pp-chip" style="--c:${d.color}"></span><span>Couleur</span></button></div>
      <label>Cadre</label><select class="field" id="f"><option value="rounded">Arrondi</option><option value="rect">Rectangulaire</option><option value="none">Sans cadre</option></select>
      <label>Italique</label><input type="checkbox" id="i" ${d.italic ? 'checked' : ''}>
      <label>Fond teinté</label><input type="checkbox" id="bg" ${d.fill ? 'checked' : ''}>
    </div></div>`);
  const known = ['', '{date}', '{date} à {heure}', '{auteur}', '{auteur} – {date}'];
  $('#s', body).value = known.includes(d.sub || '') ? (d.sub || '') : 'custom';
  if (!known.includes(d.sub || '')) { $$('.sub-free', body).forEach(e => e.classList.remove('hidden')); $('#sf', body).value = d.sub; }
  $('#f', body).value = d.shape || 'rounded';
  const upd = () => {
    d.text = $('#t', body).value.trim() || 'TAMPON';
    const s = $('#s', body).value;
    $$('.sub-free', body).forEach(e => e.classList.toggle('hidden', s !== 'custom'));
    d.sub = s === 'custom' ? $('#sf', body).value : s;
    d.shape = $('#f', body).value; d.italic = $('#i', body).checked; d.fill = $('#bg', body).checked ? d.color : null;
    $('.stamp-prev', body).innerHTML = stampPreview(d, prefs.author, 360);
  };
  body.addEventListener('input', upd); body.addEventListener('change', upd);
  $('#c', body).onclick = (e) => colorPicker(e.currentTarget, d.color, { onPick: c => { if (c) { d.color = c; $('#c .pp-chip', body).style.setProperty('--c', c); upd(); } } });
  upd();
  const ok = await modal({ title: 'Tampon personnalisé', body, actions: [{ label: 'Annuler', value: false }, { label: 'Enregistrer', primary: true, value: true }] });
  return ok ? d : null;
}

// ---------- Signatures ----------
export async function pickSignature() {
  const sigs = await S.getSetting('signatures', []);
  return new Promise((resolve) => {
    let done = false;
    const finish = (v, close) => { if (done) return; done = true; close && close(); resolve(v); };
    const body = h(`<div><div class="sig-grid"></div></div>`);
    const render = (close) => {
      const g = $('.sig-grid', body);
      g.innerHTML = '';
      for (const s of sigs) {
        const it = h(`<div class="sig-item"><img src="${s.dataUrl}" alt=""><span>${esc(s.name || '')}</span><button class="icon-btn small st-more">${icon('trash', 16)}</button></div>`);
        it.onclick = async (e) => {
          if (e.target.closest('.st-more')) {
            if (await confirmDlg('Supprimer cette signature ?', { ok: 'Supprimer', danger: true })) { sigs.splice(sigs.indexOf(s), 1); await S.setSetting('signatures', sigs); render(close); }
            return;
          }
          finish(s, close);
        };
        g.append(it);
      }
      const add = h(`<button class="sig-item sig-add">${icon('plus', 28)}<span>Nouvelle signature</span></button>`);
      add.onclick = async () => {
        const s = await drawSignature();
        if (s) { sigs.unshift(s); await S.setSetting('signatures', sigs); finish(s, close); }
      };
      g.prepend(add);
    };
    modal({ title: 'Signatures', body, wide: true, onOpen: (_, close) => render(close), onClose: () => finish(null) });
  });
}

export function drawSignature() {
  const body = h(`<div class="sig-pad">
    <div class="sig-tools"><span class="seg sig-colors"></span><span class="seg sig-widths"></span>
      <input class="field" id="sn" placeholder="Nom (ex. Signature, Paraphe)" style="max-width:220px"></div>
    <canvas class="sig-canvas"></canvas>
    <div class="sig-line">Signez au-dessus de la ligne</div></div>`);
  const canvas = $('canvas', body);
  let color = '#0d1b4d', width = 2.6;
  const strokes = [];
  const colors = $('.sig-colors', body), widths = $('.sig-widths', body);
  for (const [c, l] of [['#0d1b4d', 'Bleu nuit'], ['#000000', 'Noir'], ['#1e5ad8', 'Bleu']]) {
    const b = h(`<button class="${c === color ? 'on' : ''}"><span class="pp-chip" style="--c:${c}"></span>${l}</button>`);
    b.onclick = () => { color = c; $$('button', colors).forEach(x => x.classList.remove('on')); b.classList.add('on'); };
    colors.append(b);
  }
  for (const [w, l] of [[1.8, 'Fin'], [2.6, 'Moyen'], [3.8, 'Épais']]) {
    const b = h(`<button class="${w === width ? 'on' : ''}">${l}</button>`);
    b.onclick = () => { width = w; $$('button', widths).forEach(x => x.classList.remove('on')); b.classList.add('on'); };
    widths.append(b);
  }
  const K = 3;
  const redraw = () => {
    const ctx = canvas.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(K, 0, 0, K, 0, 0);
    for (const s of strokes) {
      ctx.fillStyle = s.color;
      ctx.fill(new Path2D(M.pressureOutline(s.pts, s.width)));
    }
  };
  let cur = null;
  canvas.addEventListener('pointerdown', (e) => {
    e.preventDefault(); canvas.setPointerCapture(e.pointerId);
    const r = canvas.getBoundingClientRect();
    cur = { color, width, pts: [[e.clientX - r.left, e.clientY - r.top, e.pointerType === 'pen' ? e.pressure : .5]] };
    strokes.push(cur); redraw();
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!cur) return;
    const r = canvas.getBoundingClientRect();
    for (const ev of (e.getCoalescedEvents ? e.getCoalescedEvents() : [e])) cur.pts.push([ev.clientX - r.left, ev.clientY - r.top, ev.pointerType === 'pen' ? ev.pressure : .5]);
    redraw();
  });
  const end = () => { cur = null; };
  canvas.addEventListener('pointerup', end); canvas.addEventListener('pointercancel', end);
  canvas.addEventListener('touchstart', e => e.preventDefault(), { passive: false });
  return modal({
    title: 'Nouvelle signature', body, wide: true, sticky: true, autofocus: false,
    onOpen: () => {
      requestAnimationFrame(() => { const r = canvas.getBoundingClientRect(); canvas.width = r.width * K; canvas.height = r.height * K; redraw(); });
    },
    actions: [
      { label: 'Effacer', onClick: () => { strokes.length = 0; redraw(); return false; } },
      { label: 'Annuler', value: null },
      {
        label: 'Enregistrer', primary: true, onClick: (close) => {
          if (!strokes.length) { toast('Signez d’abord'); return false; }
          // recadrage sur le tracé
          const all = strokes.flatMap(s => s.pts);
          const pad = 6;
          const x1 = Math.min(...all.map(p => p[0])) - pad, y1 = Math.min(...all.map(p => p[1])) - pad;
          const x2 = Math.max(...all.map(p => p[0])) + pad, y2 = Math.max(...all.map(p => p[1])) + pad;
          const c = document.createElement('canvas');
          c.width = Math.round((x2 - x1) * K); c.height = Math.round((y2 - y1) * K);
          const ctx = c.getContext('2d');
          ctx.setTransform(K, 0, 0, K, -x1 * K, -y1 * K);
          for (const s of strokes) { ctx.fillStyle = s.color; ctx.fill(new Path2D(M.pressureOutline(s.pts, s.width))); }
          close({ id: M.uid(), name: $('#sn', body).value.trim(), dataUrl: c.toDataURL('image/png'), w: x2 - x1, h: y2 - y1 });
          return false;
        },
      },
    ],
  });
}

// ---------- Styles d'outils (préréglages) ----------
export async function savePreset(tool, style, label) {
  const name = await promptDlg('Nom du style', `${label} – ${style.color || ''}`.replace(/ – $/, ''), { ok: 'Enregistrer', selectBase: false });
  if (!name) return;
  const presets = await S.getSetting('presets', []);
  presets.unshift({ id: M.uid(), name, tool, style: structuredClone(style) });
  await S.setSetting('presets', presets);
  toast('Style ajouté à la bibliothèque');
}

// ---------- Éléments réutilisables (symboles, légendes…) ----------
export async function saveSnippet(objs, assets) {
  if (!objs.length) return;
  const name = await promptDlg('Nom de l’élément', objs.length === 1 ? 'Élément' : `Groupe de ${objs.length} objets`, { ok: 'Enregistrer', selectBase: false });
  if (!name) return;
  const sn = { id: M.uid(), name, objs: structuredClone(objs), assets: {} };
  for (const o of objs) if (o.asset) sn.assets[o.asset] = assets[o.asset];
  const list = await S.getSetting('snippets', []);
  list.unshift(sn);
  await S.setSetting('snippets', list);
  toast('Élément ajouté à la bibliothèque');
}
function snippetPreview(sn, size = 96) {
  const b = M.unionBox(sn.objs.map(M.bbox)) || { x: 0, y: 0, w: 10, h: 10 };
  const pad = Math.max(b.w, b.h) * 0.08 + 2;
  const ctx = { assetUrl: id => sn.assets[id] || '', scaleFor: () => null };
  return `<svg viewBox="${b.x - pad} ${b.y - pad} ${b.w + 2 * pad} ${b.h + 2 * pad}" width="${size}" height="${size}" xmlns="http://www.w3.org/2000/svg">${sn.objs.map(o => objSvg(o, ctx)).join('')}</svg>`;
}

// ---------- Panneau Bibliothèque ----------
export async function openLibrary(ed, anchor) {
  const TOOLS_LABEL = (await import('./editor.js')).TOOLS;
  let tab = 'presets';
  const wrap = h(`<div class="lib-pop"><div class="lib-tabs"></div><div class="lib-body"></div></div>`);
  const p = popover(anchor, wrap, { align: 'end', cls: 'lib-panel' });
  const render = async () => {
    const tabs = $('.lib-tabs', wrap);
    tabs.innerHTML = '';
    const seg = h('<div class="seg"></div>');
    for (const [k, l] of [['presets', 'Outils'], ['stamps', 'Tampons'], ['sigs', 'Signatures'], ['snippets', 'Éléments']]) {
      const b = h(`<button class="${k === tab ? 'on' : ''}">${l}</button>`); b.onclick = () => { tab = k; render(); }; seg.append(b);
    }
    tabs.append(seg);
    const bodyEl = $('.lib-body', wrap);
    bodyEl.innerHTML = '';
    if (tab === 'presets') {
      const presets = await S.getSetting('presets', []);
      if (!presets.length) bodyEl.append(h(`<div class="side-empty">Enregistrez vos styles préférés (couleur, épaisseur, police…) avec le bouton ${icon('library', 14)} de la barre de propriétés, puis réutilisez-les ici d’un toucher.</div>`));
      for (const pr of presets) {
        const t = TOOLS_LABEL[pr.tool] || {};
        const row = h(`<div class="lib-row"><span class="lib-ic" style="color:${pr.style.color || 'inherit'}">${icon(t.icon || 'pen', 22)}</span>
          <span class="lib-name">${esc(pr.name)}<em>${esc(t.label || pr.tool)}${pr.style.width ? ' · ' + String(pr.style.width).replace('.', ',') + ' pt' : ''}${pr.style.size ? ' · ' + pr.style.size + ' pt' : ''}</em></span>
          <button class="icon-btn small" data-del>${icon('trash', 16)}</button></div>`);
        row.onclick = async (e) => {
          if (e.target.closest('[data-del]')) { presets.splice(presets.indexOf(pr), 1); await S.setSetting('presets', presets); render(); return; }
          p.close(); ed.applyPreset(pr);
        };
        bodyEl.append(row);
      }
    } else if (tab === 'stamps') {
      const custom = await S.getSetting('stamps', []);
      const g = h('<div class="stamp-grid small"></div>');
      for (const def of [...custom, ...PREDEFINED_STAMPS]) {
        const it = h(`<div class="stamp-item">${stampPreview(def, ed.prefs.author, 180)}</div>`);
        it.onclick = async () => { p.close(); ed.curStamp = def; await S.setSetting('curStamp', def); ed.setTool('stamp'); toast('Touchez la page pour poser le tampon'); };
        g.append(it);
      }
      const more = h(`<button class="btn small">${icon('edit', 16)} Gérer les tampons…</button>`);
      more.onclick = () => { p.close(); ed.stampPicker(); };
      bodyEl.append(more, g);
    } else if (tab === 'sigs') {
      const sigs = await S.getSetting('signatures', []);
      const g = h('<div class="sig-grid small"></div>');
      for (const s of sigs) {
        const it = h(`<div class="sig-item"><img src="${s.dataUrl}" alt=""><span>${esc(s.name || '')}</span></div>`);
        it.onclick = async () => { p.close(); ed.curSignature = s; await S.setSetting('curSignature', s); ed.setTool('signature'); toast('Touchez la page pour poser la signature'); };
        g.append(it);
      }
      const add = h(`<button class="btn small">${icon('plus', 16)} Nouvelle signature</button>`);
      add.onclick = async () => { p.close(); const s = await drawSignature(); if (s) { sigs.unshift(s); await S.setSetting('signatures', sigs); ed.curSignature = s; await S.setSetting('curSignature', s); ed.setTool('signature'); } };
      bodyEl.append(add, g);
      if (!sigs.length) bodyEl.append(h('<div class="side-empty">Aucune signature enregistrée.</div>'));
    } else {
      const list = await S.getSetting('snippets', []);
      if (!list.length) bodyEl.append(h('<div class="side-empty">Sélectionnez des annotations (symbole, légende, cartouche…) puis « … → Ajouter à la bibliothèque » pour les réutiliser sur n’importe quel document.</div>'));
      const g = h('<div class="snip-grid"></div>');
      for (const sn of list) {
        const it = h(`<div class="snip-item">${snippetPreview(sn)}<span>${esc(sn.name)}</span><button class="icon-btn small" data-del>${icon('trash', 14)}</button></div>`);
        it.onclick = async (e) => {
          if (e.target.closest('[data-del]')) { list.splice(list.indexOf(sn), 1); await S.setSetting('snippets', list); render(); return; }
          p.close(); ed.insertSnippet(structuredClone(sn));
        };
        g.append(it);
      }
      bodyEl.append(g);
    }
    p.reposition();
  };
  render();
}
