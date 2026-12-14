// Export : reconstruit le PDF (pages réorganisées, pages ajoutées) et y intègre les annotations.
import { pdflib, openPdf, viewportTransform, invert, mul, dataUrlToBytes } from '../pdfcore.js';
import * as S from '../store.js';
import * as M from './model.js';
import { markPath } from './render.js';
import { sanitizeWinAnsi } from '../convert.js';

// getBytes(docKey) -> Uint8Array du PDF source ('main' ou id de PDF inséré)
export async function exportDoc(st, getBytes, { annotations = true, pageIds = null, onProgress } = {}) {
  const L = await pdflib();
  const { PDFDocument, StandardFonts, rgb, degrees, BlendMode, pushGraphicsState, popGraphicsState, concatTransformationMatrix, setLineJoin, LineJoinStyle, PDFName, PDFString, PDFHexString } = L;
  const out = await PDFDocument.create();
  const srcDocs = {};
  const src = async key => (srcDocs[key] ||= await PDFDocument.load(await getBytes(key), { ignoreEncryption: true, updateMetadata: false }));

  const fontCache = {};
  const font = async (fam, bold, italic) => {
    const map = {
      sans: ['Helvetica', 'HelveticaBold', 'HelveticaOblique', 'HelveticaBoldOblique'],
      serif: ['TimesRoman', 'TimesRomanBold', 'TimesRomanItalic', 'TimesRomanBoldItalic'],
      mono: ['Courier', 'CourierBold', 'CourierOblique', 'CourierBoldOblique'],
    }[fam] || ['Helvetica', 'HelveticaBold', 'HelveticaOblique', 'HelveticaBoldOblique'];
    const name = map[(bold ? 1 : 0) + (italic ? 2 : 0)];
    return (fontCache[name] ||= await out.embedFont(StandardFonts[name]));
  };
  const imgCache = {};
  const image = async (assetId) => {
    if (imgCache[assetId]) return imgCache[assetId];
    const url = st.assets[assetId];
    if (!url) return null;
    const bytes = dataUrlToBytes(url);
    return (imgCache[assetId] = url.startsWith('data:image/png') ? await out.embedPng(bytes) : await out.embedJpg(bytes));
  };
  const col = hex => { const [r, g, b] = M.hexToRgb(hex); return rgb(r, g, b); };

  const pages = pageIds ? st.pages.filter(p => pageIds.includes(p.id)) : st.pages;
  // Copie groupée par document source (les ressources partagées ne sont copiées qu'une fois)
  const copied = new Map();
  const byDoc = {};
  for (const pg of pages) if (pg.src.t === 'pdf') {
    const k = pg.src.doc;
    (byDoc[k] ||= { first: [], dup: [] });
    (byDoc[k].first.some(p => p.src.i === pg.src.i) ? byDoc[k].dup : byDoc[k].first).push(pg);
  }
  for (const [k, g] of Object.entries(byDoc)) {
    const d = await src(k);
    const res = await out.copyPages(d, g.first.map(p => p.src.i));
    g.first.forEach((p, i) => copied.set(p.id, res[i]));
    for (const p of g.dup) copied.set(p.id, (await out.copyPages(d, [p.src.i]))[0]);
  }
  let idx = 0;
  const pendingLinks = [];
  const outIndex = new Map();
  for (const pg of pages) {
    onProgress && onProgress(++idx, pages.length);
    let page, view = pg.view, rot = pg.rot;
    // Zones biffées : la page est convertie en image avec les zones noircies,
    // pour que le texte et les éléments masqués disparaissent réellement du PDF.
    const redacts = (st.annots[pg.id] || []).filter(o => o.type === 'redact');
    if (redacts.length) {
      const { canvas, w, h } = await rasterizePage(pg, st, getBytes, redacts);
      const jpg = dataUrlToBytes(canvas.toDataURL('image/jpeg', 0.88));
      page = out.addPage([w, h]);
      page.drawImage(await out.embedJpg(jpg), { x: 0, y: 0, width: w, height: h });
      view = [0, 0, w, h]; rot = 0;
    } else if (pg.src.t === 'pdf') {
      page = copied.get(pg.id);
      out.addPage(page);
    } else {
      page = out.addPage([pg.view[2] - pg.view[0], pg.view[3] - pg.view[1]]);
      if (pg.src.t === 'img') {
        const im = await image(pg.src.asset);
        if (im) page.drawImage(im, { x: 0, y: 0, width: pg.view[2] - pg.view[0], height: pg.view[3] - pg.view[1] });
      }
    }
    page.setRotation(degrees(rot));
    outIndex.set(pg.id, out.getPageCount() - 1);
    if (!annotations) continue;
    const layers = st.layers.filter(l => l.visible).map(l => l.id);
    const objs = (st.annots[pg.id] || []).filter(o => o.type !== 'redact' && layers.includes(o.layer || st.layers[0].id))
      .sort((a, b) => layers.indexOf(a.layer || st.layers[0].id) - layers.indexOf(b.layer || st.layers[0].id));
    if (!objs.length) continue;

    const vp = viewportTransform(view, rot);
    const Hv = vp.height;
    // Repère « page affichée, y vers le haut » → espace utilisateur PDF
    const cm = mul([1, 0, 0, -1, 0, Hv], invert(vp.transform));
    // Angles arrondis comme à l'écran (stroke-linejoin="round") : sans cela le PDF utilise des angles
    // « en onglet », et chaque petit zigzag du Pencil devient une longue pointe (bavure) à l'export
    page.pushOperators(pushGraphicsState(), concatTransformationMatrix(...cm), setLineJoin(LineJoinStyle.Round));
    const scale = pg.scale || st.scale;
    const notes = [];
    const userRect = (o) => {
      const a = apply(cm, o.x, Hv - o.y - o.h), b = apply(cm, o.x + o.w, Hv - o.y);
      return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])];
    };

    const svg = (d, o) => page.drawSvgPath(d, { x: 0, y: Hv, ...o });
    const stroke = (o, extra = {}) => {
      const da = M.dashArray(o.dash, o.width);
      return { borderColor: col(o.color), borderWidth: o.width, borderOpacity: o.opacity ?? 1, borderLineCap: 1, ...(da ? { borderDashArray: da } : {}), ...extra };
    };
    const rotated = (o, fn) => {
      if (!o.rot) return fn();
      const cx = o.x + o.w / 2, cy = Hv - (o.y + o.h / 2);
      const r = -o.rot * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
      page.pushOperators(pushGraphicsState(), concatTransformationMatrix(c, s, -s, c, cx - c * cx + s * cy, cy - s * cx - c * cy));
      const res = fn();
      page.pushOperators(popGraphicsState());
      return res;
    };
    const arrow = (x1, y1, x2, y2, o, style) => {
      const a = M.arrowHead(x1, y1, x2, y2, o.width, style);
      svg(a.d, { borderColor: col(o.color), borderWidth: o.width, borderOpacity: o.opacity ?? 1, borderLineCap: 1, ...(a.fill ? { color: col(o.color), opacity: o.opacity ?? 1 } : {}) });
    };
    const drawTextBox = async (o) => {
      const { lines, lh } = M.textMetrics(o);
      const f = await font(o.font, o.bold, o.italic);
      const h = Math.max(o.h, lines.length * lh + 2 * M.TEXT_PAD);
      if (o.type === 'callout') {
        const [ax, ay] = M.calloutAnchor({ ...o, h });
        const c = { color: o.border || o.color, width: o.borderWidth || 1, opacity: o.opacity };
        svg(`M${ax} ${ay}L${o.ax} ${o.ay}`, { borderColor: col(c.color), borderWidth: c.width, borderOpacity: c.opacity ?? 1 });
        arrow(ax, ay, o.ax, o.ay, c, 'closed');
      }
      rotated({ ...o, h }, () => {
        if (o.fill || (o.border && o.borderWidth)) {
          svg(`M${o.x} ${o.y}h${o.w}v${h}h${-o.w}Z`, {
            ...(o.fill ? { color: col(o.fill), opacity: o.opacity ?? 1 } : {}),
            ...(o.border && o.borderWidth ? { borderColor: col(o.border), borderWidth: o.borderWidth, borderOpacity: o.opacity ?? 1 } : {}),
          });
        }
        lines.forEach((line, i) => {
          const t = sanitizeWinAnsi(f, line);
          const tw = f.widthOfTextAtSize(t, o.size);
          const x = o.align === 'center' ? o.x + (o.w - tw) / 2 : o.align === 'right' ? o.x + o.w - M.TEXT_PAD - tw : o.x + M.TEXT_PAD;
          const yTop = o.y + M.TEXT_PAD + lh * i;
          const base = yTop + o.size * 0.93;
          if (t) page.drawText(t, { x, y: Hv - base, size: o.size, font: f, color: col(o.color), opacity: o.opacity ?? 1 });
          const lw = Math.max(0.5, o.size / 16);
          if (o.underline && t) page.drawLine({ start: { x, y: Hv - base - o.size * 0.12 }, end: { x: x + tw, y: Hv - base - o.size * 0.12 }, thickness: lw, color: col(o.color), opacity: o.opacity ?? 1 });
          if (o.strike && t) page.drawLine({ start: { x, y: Hv - base + o.size * 0.3 }, end: { x: x + tw, y: Hv - base + o.size * 0.3 }, thickness: lw, color: col(o.color), opacity: o.opacity ?? 1 });
        });
      });
    };

    for (const o of objs) {
      try {
        switch (o.type) {
          case 'ink':
            if (o.hl) svg(M.inkPath(o.points, o.width), { borderColor: col(o.color), borderWidth: o.width, borderOpacity: o.opacity ?? .4, borderLineCap: 0, blendMode: BlendMode.Multiply });
            else if (o.pressure) svg(M.pressureOutline(o.points, o.width), { color: col(o.color), opacity: o.opacity ?? 1 });
            else svg(M.inkPath(o.points, o.width), stroke({ ...o, dash: null }));
            break;
          case 'line':
            svg(`M${o.x1} ${o.y1}L${o.x2} ${o.y2}`, stroke(o));
            if (o.endArrow && o.endArrow !== 'none') arrow(o.x1, o.y1, o.x2, o.y2, o, o.endArrow);
            if (o.startArrow && o.startArrow !== 'none') arrow(o.x2, o.y2, o.x1, o.y1, o, o.startArrow);
            break;
          case 'rect': case 'ellipse': {
            const d = o.cloud ? M.cloudPath(o.type === 'rect' ? M.rectPts(o) : ellipsePts(o), Math.max(6, o.width * 4))
              : o.type === 'rect' ? `M${o.x} ${o.y}h${o.w}v${o.h}h${-o.w}Z` : M.ellipsePath(o.x, o.y, o.w, o.h);
            rotated(o, () => svg(d, { ...stroke(o), ...(o.fill ? { color: col(o.fill), opacity: (o.fillOpacity ?? 1) * (o.opacity ?? 1) } : {}) }));
            break;
          }
          case 'polygon': case 'polyline': {
            const closed = o.type === 'polygon';
            const d = closed && o.cloud ? M.cloudPath(o.points, Math.max(6, o.width * 4)) : M.polyPath(o.points, closed);
            svg(d, { ...stroke(o), ...(closed && o.fill ? { color: col(o.fill), opacity: (o.fillOpacity ?? 1) * (o.opacity ?? 1) } : {}) });
            const p = o.points, n = p.length;
            if (!closed && n > 1) {
              if (o.endArrow && o.endArrow !== 'none') arrow(p[n - 2][0], p[n - 2][1], p[n - 1][0], p[n - 1][1], o, o.endArrow);
              if (o.startArrow && o.startArrow !== 'none') arrow(p[1][0], p[1][1], p[0][0], p[0][1], o, o.startArrow);
            }
            break;
          }
          case 'markup': {
            const c = col(o.color);
            if (o.kind === 'highlight') {
              for (const r of o.rects) svg(`M${r[0]} ${r[1]}h${r[2]}v${r[3]}h${-r[2]}Z`, { color: c, opacity: o.opacity ?? .45, blendMode: BlendMode.Multiply });
            } else {
              const sw = Math.max(0.8, Math.min(...o.rects.map(r => r[3])) * 0.08);
              for (const r of o.rects) {
                const d = o.kind === 'underline' ? `M${r[0]} ${r[1] + r[3] - sw}h${r[2]}` : o.kind === 'strike' ? `M${r[0]} ${r[1] + r[3] * .55}h${r[2]}` : M.squigglePath(r[0], r[1] + r[3] - sw * 2, r[2], sw * 1.6);
                svg(d, { borderColor: c, borderWidth: sw, borderOpacity: o.opacity ?? 1 });
              }
            }
            break;
          }
          case 'text': case 'callout': await drawTextBox(o); break;
          case 'note': {
            const s = o.w;
            svg(`M${o.x} ${o.y}h${s}v${s}h${-s}Z`, { color: col(o.color || '#fdd835'), borderColor: rgb(.35, .35, .35), borderWidth: .6 });
            svg(`M${o.x + s * .22} ${o.y + s * .32}h${s * .56}M${o.x + s * .22} ${o.y + s * .5}h${s * .56}M${o.x + s * .22} ${o.y + s * .68}h${s * .36}`, { borderColor: rgb(.3, .3, .3), borderWidth: 1.2, borderLineCap: 1 });
            notes.push(o);
            break;
          }
          case 'stamp': {
            const fs = M.stampFontSizes(o), lines = M.stampLines(o);
            const bw = Math.max(1.2, o.h * 0.045), r = o.shape === 'rect' ? 0 : Math.min(o.h * .22, 10);
            const fb = await font('sans', true, !!o.italic), fr = await font('sans', false, false);
            const opa = o.opacity ?? .9;
            rotated(o, () => {
              if (o.shape !== 'none') svg(roundRect(o.x + bw / 2, o.y + bw / 2, o.w - bw, o.h - bw, r), { borderColor: col(o.color), borderWidth: bw, borderOpacity: opa, ...(o.fill ? { color: col(o.fill), opacity: (o.fillOpacity ?? .12) } : {}) });
              const put = (txt, f, size, baseY) => {
                const t = sanitizeWinAnsi(f, txt);
                page.drawText(t, { x: o.x + (o.w - f.widthOfTextAtSize(t, size)) / 2, y: Hv - baseY, size, font: f, color: col(o.color), opacity: opa });
              };
              if (lines.length > 1) { put(lines[0], fb, fs.main, o.y + o.h * .5); put(lines[1], fr, fs.sub, o.y + o.h * .82); }
              else put(lines[0], fb, fs.main, o.y + o.h / 2 + fs.main * .36);
            });
            break;
          }
          case 'image': {
            const im = await image(o.asset);
            if (im) rotated(o, () => page.drawImage(im, { x: o.x, y: Hv - o.y - o.h, width: o.w, height: o.h, opacity: o.opacity ?? 1 }));
            break;
          }
          case 'measure': {
            const p = o.points, sw = o.width || 1.2, closed = o.kind !== 'distance';
            if (o.kind === 'area' && p.length > 2) svg(M.polyPath(p, true), { color: col(o.color), opacity: .14 });
            svg(M.polyPath(p, closed && p.length > 2), stroke({ ...o, width: sw }));
            if (p.length > 1) {
              const label = M.measureText(o, scale);
              const [lx, ly] = M.measureLabelPos(o);
              const fsz = o.size || 10, fb = await font('sans', true, false);
              const t = sanitizeWinAnsi(fb, label.replace('²', '2'));
              const tw = fb.widthOfTextAtSize(t, fsz);
              svg(`M${lx - tw / 2 - 4} ${ly - fsz * .75 - 3}h${tw + 8}v${fsz * 1.5}h${-tw - 8}Z`, { color: rgb(1, 1, 1), opacity: .9, borderColor: col(o.color), borderWidth: .6 });
              page.drawText(t, { x: lx - tw / 2, y: Hv - ly - fsz * .3, size: fsz, font: fb, color: col(o.color) });
            }
            break;
          }
          case 'mark': rotated(o, () => svg(markPath(o), stroke({ ...o, width: o.width || 2, dash: null }))); break;
          case 'link': pendingLinks.push({ page, rect: userRect(o), url: o.url, pageId: o.pageId }); break;
          case 'sound': {
            const s = o.w;
            svg(`M${o.x + 4} ${o.y}h${s - 8}a4 4 0 0 1 4 4v${s - 8}a4 4 0 0 1 -4 4h${-(s - 8)}a4 4 0 0 1 -4 -4v${-(s - 8)}a4 4 0 0 1 4 -4Z`, { color: rgb(.12, .35, .85) });
            svg(`M${o.x + s * .22} ${o.y + s * .4}h${s * .14}l${s * .18} ${-s * .15}v${s * .5}l${-s * .18} ${-s * .15}h${-s * .14}Z`, { color: rgb(1, 1, 1) });
            const url = st.assets[o.asset];
            if (url) {
              const ext = /mp4|m4a|aac/.test(o.mime || '') ? 'm4a' : /webm/.test(o.mime || '') ? 'webm' : /ogg/.test(o.mime || '') ? 'ogg' : 'audio';
              const n = (st.annots[pg.id] || []).filter(x => x.type === 'sound').indexOf(o) + 1;
              await out.attach(dataUrlToBytes(url), `Commentaire audio p${outIndex.get(pg.id) + 1}-${n}.${ext}`, { mimeType: o.mime || 'audio/mp4', description: 'Commentaire audio PDFipad', creationDate: new Date(o.created || Date.now()) });
            }
            break;
          }
        }
      } catch (e) { console.warn('Annotation non exportée', o.type, e); }
    }
    page.pushOperators(popGraphicsState());

    // Notes : vraies annotations PDF (commentaires) pour rester lisibles dans les autres logiciels
    for (const o of notes) {
      const [ux1, uy1] = apply(cm, o.x, Hv - o.y - o.w), [ux2, uy2] = apply(cm, o.x + o.w, Hv - o.y);
      const [r, g, b] = M.hexToRgb(o.color || '#fdd835');
      const annot = out.context.obj({
        Type: 'Annot', Subtype: 'Text', Rect: [Math.min(ux1, ux2), Math.min(uy1, uy2), Math.max(ux1, ux2), Math.max(uy1, uy2)],
        Contents: PDFHexString.fromText(o.text || ''), T: PDFHexString.fromText(o.author || ''), Name: 'Comment', C: [r, g, b], F: 4, Open: false,
        M: PDFString.fromDate(new Date(o.modified || Date.now())),
      });
      const ref = out.context.register(annot);
      const annots = page.node.lookup(PDFName.of('Annots'));
      if (annots) annots.push(ref); else page.node.set(PDFName.of('Annots'), out.context.obj([ref]));
    }
  }
  // Liens : vraies annotations PDF cliquables (adresse web ou page du document)
  const outPages = out.getPages();
  for (const l of pendingLinks) {
    let action;
    if (l.url) action = { A: { Type: 'Action', S: 'URI', URI: PDFString.of(l.url) } };
    else if (l.pageId && outIndex.has(l.pageId)) action = { Dest: [outPages[outIndex.get(l.pageId)].ref, 'Fit'] };
    else continue;
    const ref = out.context.register(out.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: l.rect, Border: [0, 0, 0], F: 4, ...action }));
    const annots = l.page.node.lookup(PDFName.of('Annots'));
    if (annots) annots.push(ref); else l.page.node.set(PDFName.of('Annots'), out.context.obj([ref]));
  }
  out.setProducer('PDFipad');
  out.setModificationDate(new Date());
  return out.save();
}

// Rendu d'une page en image (orientation affichée) avec les zones biffées noircies
async function rasterizePage(pg, st, getBytes, redacts) {
  const vpi = viewportTransform(pg.view, pg.rot);
  const w = vpi.width, h = vpi.height;
  const k = Math.min(2.5, Math.sqrt(14e6 / (w * h)));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(w * k); canvas.height = Math.round(h * k);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  if (pg.src.t === 'pdf') {
    const doc = await openPdf(await getBytes(pg.src.doc));
    try {
      const page = await doc.getPage(pg.src.i + 1);
      await page.render({ canvasContext: ctx, viewport: page.getViewport({ scale: k, rotation: pg.rot }), annotationMode: 0 }).promise;
    } finally { doc.destroy(); }
  } else if (pg.src.t === 'img' && st.assets[pg.src.asset]) {
    const img = new Image(); img.src = st.assets[pg.src.asset]; await img.decode();
    const W = (pg.view[2] - pg.view[0]) * k, H = (pg.view[3] - pg.view[1]) * k, r = ((pg.rot % 360) + 360) % 360;
    ctx.save();
    if (r === 90) { ctx.translate(H, 0); ctx.rotate(Math.PI / 2); } else if (r === 180) { ctx.translate(W, H); ctx.rotate(Math.PI); } else if (r === 270) { ctx.translate(0, W); ctx.rotate(-Math.PI / 2); }
    ctx.drawImage(img, 0, 0, W, H);
    ctx.restore();
  }
  ctx.fillStyle = '#000';
  for (const o of redacts) ctx.fillRect(o.x * k, o.y * k, o.w * k, o.h * k);
  return { canvas, w, h };
}

function apply(m, x, y) { return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]; }
function roundRect(x, y, w, h, r) {
  if (!r) return `M${x} ${y}h${w}v${h}h${-w}Z`;
  return `M${x + r} ${y}h${w - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${h - 2 * r}a${r} ${r} 0 0 1 ${-r} ${r}h${-(w - 2 * r)}a${r} ${r} 0 0 1 ${-r} ${-r}v${-(h - 2 * r)}a${r} ${r} 0 0 1 ${r} ${-r}Z`;
}
function ellipsePts(o) {
  const out = [], n = 24;
  for (let i = 0; i < n; i++) { const a = i / n * Math.PI * 2; out.push([o.x + o.w / 2 + Math.cos(a) * o.w / 2, o.y + o.h / 2 + Math.sin(a) * o.h / 2]); }
  return out;
}

// Lecture des octets sources d'un document à partir de son état enregistré
export function bytesGetter(st) {
  return async (key) => {
    const blobId = key === 'main' ? st.mainBlob : st.extDocs[key];
    const blob = await S.getBlob(blobId);
    if (!blob) throw new Error('PDF source introuvable');
    return new Uint8Array(await blob.arrayBuffer());
  };
}

// Utilisé par le gestionnaire de fichiers (partage d'un PDF annoté sans l'ouvrir)
export async function exportFromState(fileId) {
  const st = await S.getDocState(fileId);
  return new Blob([await exportDoc(st, bytesGetter(st))], { type: 'application/pdf' });
}
