// Gestionnaire de pages : miniatures, sélection multiple, rotation, insertion, suppression, extraction, réorganisation.
import { icon } from '../icons.js';
import * as S from '../store.js';
import { $, $$, h, esc, toast, modal, confirmDlg, promptDlg, menu, pickDeviceFiles } from '../ui.js';

export function pageManager(ed) {
  const sel = new Set();
  const body = h(`<div class="pm">
    <div class="pm-bar">
      <button class="btn small" data-p="all">Tout sélectionner</button>
      <span class="pm-count"></span>
      <span class="pm-spacer"></span>
      <button class="pm-act" data-p="rotL" title="Pivoter à gauche">${icon('rotateL')}<span>Gauche</span></button>
      <button class="pm-act" data-p="rotR" title="Pivoter à droite">${icon('rotateR')}<span>Droite</span></button>
      <button class="pm-act" data-p="dup" title="Dupliquer">${icon('dup')}<span>Dupliquer</span></button>
      <button class="pm-act" data-p="move" title="Déplacer">${icon('move')}<span>Déplacer</span></button>
      <button class="pm-act" data-p="extract" title="Extraire">${icon('extract')}<span>Extraire</span></button>
      <button class="pm-act" data-p="insert" title="Insérer">${icon('insertPage')}<span>Insérer</span></button>
      <button class="pm-act danger" data-p="del" title="Supprimer">${icon('trash')}<span>Supprimer</span></button>
    </div>
    <div class="pm-grid"></div>
    <div class="pm-hint">Touchez une page pour la sélectionner · double-touchez pour l’ouvrir · maintenez puis glissez pour la déplacer</div>
  </div>`);
  const grid = $('.pm-grid', body);

  const render = () => {
    grid.innerHTML = '';
    ed.st.pages.forEach((pg, i) => {
      const n = (ed.st.annots[pg.id] || []).length;
      const el = h(`<div class="pm-item ${sel.has(pg.id) ? 'sel' : ''}" data-id="${pg.id}">
        <div class="pm-thumb"></div>
        <div class="pm-cap"><span class="pm-check">${icon('check', 14)}</span>${i + 1}${n ? ` <em>· ${n} annot.</em>` : ''}${pg.src.t === 'blank' ? ' <em>· vierge</em>' : ''}</div></div>`);
      grid.append(el);
      ed.thumbInto($('.pm-thumb', el), pg, 150);
      bindItem(el, pg, i);
    });
    const c = sel.size;
    $('.pm-count', body).textContent = c ? `${c} page${c > 1 ? 's' : ''} sélectionnée${c > 1 ? 's' : ''}` : `${ed.st.pages.length} pages`;
    $$('.pm-act', body).forEach(b => { if (b.dataset.p !== 'insert') b.disabled = !c; });
    $('[data-p=all]', body).textContent = c === ed.st.pages.length ? 'Tout désélectionner' : 'Tout sélectionner';
  };

  let close;
  function bindItem(el, pg, i) {
    let timer, dragging = false, lastTap = 0, sx, sy;
    el.addEventListener('pointerdown', (e) => {
      sx = e.clientX; sy = e.clientY;
      timer = setTimeout(() => { dragging = true; startDrag(e, pg); }, 380);
    });
    el.addEventListener('pointermove', (e) => { if (!dragging && Math.hypot(e.clientX - sx, e.clientY - sy) > 8) clearTimeout(timer); });
    el.addEventListener('pointerup', () => {
      clearTimeout(timer);
      if (dragging) { dragging = false; return; }
      const now = Date.now();
      if (now - lastTap < 320) { close(); ed.goToPage(i); return; }
      lastTap = now;
      sel.has(pg.id) ? sel.delete(pg.id) : sel.add(pg.id);
      el.classList.toggle('sel', sel.has(pg.id));
      render();
    });
    el.addEventListener('pointercancel', () => clearTimeout(timer));
    el.addEventListener('contextmenu', e => e.preventDefault());
  }

  function startDrag(e, pg) {
    const ids = sel.has(pg.id) ? ed.st.pages.filter(p => sel.has(p.id)).map(p => p.id) : [pg.id];
    const src = grid.querySelector(`[data-id="${pg.id}"]`);
    const ghost = src.cloneNode(true);
    ghost.classList.add('pm-ghost');
    if (ids.length > 1) ghost.append(h(`<span class="pm-badge">${ids.length}</span>`));
    document.body.append(ghost);
    const r = src.getBoundingClientRect();
    const place = (x, y) => { ghost.style.left = x - r.width / 2 + 'px'; ghost.style.top = y - r.height / 2 + 'px'; };
    place(e.clientX, e.clientY);
    const marker = h('<div class="pm-marker"></div>');
    let target = null;
    const move = (ev) => {
      ev.preventDefault();
      place(ev.clientX, ev.clientY);
      const items = $$('.pm-item', grid);
      let best = null, bd = Infinity;
      items.forEach((it, idx) => {
        const b = it.getBoundingClientRect();
        for (const [side, x] of [[0, b.left], [1, b.right]]) {
          const d = Math.hypot(ev.clientX - x, ev.clientY - (b.top + b.height / 2));
          if (d < bd) { bd = d; best = { idx: idx + side, it, side }; }
        }
      });
      target = best;
      if (best) {
        const b = best.it.getBoundingClientRect(), gr = grid.getBoundingClientRect();
        Object.assign(marker.style, { left: (best.side ? b.right : b.left) - gr.left + grid.scrollLeft - 3 + 'px', top: b.top - gr.top + grid.scrollTop + 'px', height: b.height + 'px' });
        if (!marker.parentNode) grid.append(marker);
      }
      // défilement automatique près des bords
      const gr = grid.getBoundingClientRect();
      if (ev.clientY < gr.top + 40) grid.scrollTop -= 12; else if (ev.clientY > gr.bottom - 40) grid.scrollTop += 12;
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      ghost.remove(); marker.remove();
      if (!target) return;
      // index cible dans la liste privée des pages déplacées
      const before = ed.st.pages.slice(0, target.idx).filter(p => !ids.includes(p.id)).length;
      ed.movePages(ids, before);
      render();
    };
    window.addEventListener('pointermove', move, { passive: false });
    window.addEventListener('pointerup', up);
  }

  const selIds = () => ed.st.pages.filter(p => sel.has(p.id)).map(p => p.id);
  const insertIndex = () => {
    const ids = selIds();
    if (!ids.length) return ed.st.pages.length;
    return ed.st.pages.findIndex(p => p.id === ids[ids.length - 1]) + 1;
  };

  body.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-p]'); if (!b) return;
    const ids = selIds();
    switch (b.dataset.p) {
      case 'all':
        if (sel.size === ed.st.pages.length) sel.clear(); else ed.st.pages.forEach(p => sel.add(p.id));
        render(); break;
      case 'rotL': ed.rotatePages(ids, 270); render(); break;
      case 'rotR': ed.rotatePages(ids, 90); render(); break;
      case 'dup': ed.duplicatePages(ids); render(); break;
      case 'del':
        if (await confirmDlg(`Supprimer ${ids.length} page(s) ? Vous pourrez annuler avec « Annuler ».`, { ok: 'Supprimer', danger: true })) {
          if (ed.deletePages(ids)) { sel.clear(); render(); }
        }
        break;
      case 'move': {
        const v = await promptDlg(`Déplacer ${ids.length} page(s) avant la page n°`, '1', { type: 'number', selectBase: false, ok: 'Déplacer' });
        if (!v) break;
        const target = Math.max(1, Math.min(ed.st.pages.length + 1, +v));
        const before = ed.st.pages.slice(0, target - 1).filter(p => !ids.includes(p.id)).length;
        ed.movePages(ids, before); render(); break;
      }
      case 'extract': {
        const name = await promptDlg('Nom du nouveau PDF', ed.item.name.replace(/\.pdf$/i, '') + ` - extrait.pdf`, { ok: 'Extraire' });
        if (!name) break;
        await ed.extractPages(ids, /\.pdf$/i.test(name) ? name : name + '.pdf');
        if (await confirmDlg('Supprimer aussi ces pages du document actuel ?', { ok: 'Supprimer', title: 'Extraction terminée' })) { if (ed.deletePages(ids)) { sel.clear(); render(); } }
        break;
      }
      case 'insert': {
        const at = insertIndex();
        menu(b, [
          { label: 'Page vierge', icon: 'insertPage', onClick: async () => { const r = await blankDialog(); if (r) { ed.insertBlank(at, r.size, r.landscape, r.count); render(); } } },
          { label: 'Depuis l’app Fichiers (PDF, images)', icon: 'upload', onClick: async () => { const f = await pickDeviceFiles({ accept: 'application/pdf,image/*', multiple: true }); if (f.length) { await ed.insertFromFiles(at, f); render(); } } },
          { label: 'Depuis mes documents', icon: 'folder', onClick: async () => { const f = await pickFromLibrary(ed.item.id); if (f.length) { await ed.insertFromFiles(at, f); render(); } } },
          { label: 'Prendre une photo', icon: 'camera', onClick: async () => { const f = await pickDeviceFiles({ accept: 'image/*', multiple: false, capture: 'environment' }); if (f.length) { await ed.insertFromFiles(at, f); render(); } } },
        ], { title: sel.size ? `Insérer après la page ${at}` : 'Insérer à la fin' });
        break;
      }
    }
  });

  return modal({ title: 'Pages', body, full: true, cls: 'pm-modal', onOpen: (_, c) => { close = c; render(); } });
}

async function blankDialog() {
  const body = h(`<div class="form-grid">
    <label>Format</label><select class="field" id="bs"><option value="same">Identique à la page voisine</option><option>A4</option><option>A3</option><option>A2</option><option>A1</option><option>A0</option><option>A5</option><option>Lettre</option></select>
    <label>Orientation</label><select class="field" id="bo"><option value="p">Portrait</option><option value="l">Paysage</option></select>
    <label>Nombre</label><input class="field" id="bc" type="number" min="1" max="100" value="1"></div>`);
  const ok = await modal({ title: 'Insérer des pages vierges', body, actions: [{ label: 'Annuler', value: false }, { label: 'Insérer', primary: true, value: true }] });
  if (!ok) return null;
  return { size: $('#bs', body).value, landscape: $('#bo', body).value === 'l', count: Math.max(1, Math.min(100, +$('#bc', body).value || 1)) };
}

async function pickFromLibrary(excludeId) {
  const all = (await S.allItems()).filter(i => !i.trashed && i.kind === 'file' && i.id !== excludeId && ['pdf', 'image'].includes(S.kindOf(i)))
    .sort((a, b) => (b.modified || 0) - (a.modified || 0));
  const chosen = new Set();
  const body = h(`<div><input class="field" placeholder="Filtrer…" style="margin-bottom:10px"><div class="lib-pick"></div></div>`);
  const list = $('.lib-pick', body), input = $('input', body);
  const render = () => {
    const q = input.value.toLowerCase();
    list.innerHTML = '';
    for (const it of all.filter(i => i.name.toLowerCase().includes(q)).slice(0, 200)) {
      const row = h(`<button class="tree-row ${chosen.has(it.id) ? 'sel' : ''}">${icon(S.kindOf(it) === 'pdf' ? 'pdf' : 'image', 20)}<span>${esc(it.name)}</span></button>`);
      row.onclick = () => { chosen.has(it.id) ? chosen.delete(it.id) : chosen.add(it.id); row.classList.toggle('sel'); };
      list.append(row);
    }
    if (!list.children.length) list.innerHTML = '<div class="side-empty">Aucun PDF ni image.</div>';
  };
  input.oninput = render;
  render();
  const ok = await modal({ title: 'Choisir des documents', body, autofocus: false, actions: [{ label: 'Annuler', value: false }, { label: 'Insérer', primary: true, value: true }] });
  if (!ok) return [];
  const files = [];
  for (const id of all.filter(i => chosen.has(i.id)).map(i => i.id)) files.push(await S.getFile(id));
  return files.filter(Boolean);
}
