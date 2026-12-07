// Modèle des annotations : géométrie, tests de sélection, transformations, mesures, mise en page du texte.
// Coordonnées : points PDF dans le repère de la page AFFICHÉE (origine en haut à gauche, y vers le bas).

export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

export const FONTS = {
  sans: { css: 'Arial, Helvetica, sans-serif', label: 'Arial' },
  serif: { css: '"Times New Roman", Times, serif', label: 'Times New Roman' },
  mono: { css: '"Courier New", Courier, monospace', label: 'Courier New' },
};
export const TEXT_PAD = 4;
export const LINE_H = 1.22;

// Objets dont la boîte (x, y, w, h) est un cadre local pivoté de « rot » degrés autour de son centre
export const BOXED = new Set(['rect', 'ellipse', 'text', 'callout', 'stamp', 'image', 'note', 'link', 'sound', 'redact', 'mark']);
export const POINTED = new Set(['ink', 'polygon', 'polyline', 'measure']);

// ---------- Géométrie de base ----------
export function rotPt(x, y, cx, cy, deg) {
  if (!deg) return [x, y];
  const r = deg * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
  const dx = x - cx, dy = y - cy;
  return [cx + dx * c - dy * s, cy + dx * s + dy * c];
}
export function distSeg(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1, l2 = dx * dx + dy * dy;
  let t = l2 ? ((px - x1) * dx + (py - y1) * dy) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}
export function pointInPoly(x, y, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j];
    if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi)) inside = !inside;
  }
  return inside;
}
export function polyLength(pts, closed) {
  let l = 0;
  for (let i = 1; i < pts.length; i++) l += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  if (closed && pts.length > 2) l += Math.hypot(pts[0][0] - pts.at(-1)[0], pts[0][1] - pts.at(-1)[1]);
  return l;
}
export function polyArea(pts) {
  let a = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) a += (pts[j][0] + pts[i][0]) * (pts[j][1] - pts[i][1]);
  return Math.abs(a / 2);
}
export function centroid(pts) {
  let x = 0, y = 0;
  for (const p of pts) { x += p[0]; y += p[1]; }
  return [x / pts.length, y / pts.length];
}
function boxCorners(o) {
  const cx = o.x + o.w / 2, cy = o.y + o.h / 2;
  return [[o.x, o.y], [o.x + o.w, o.y], [o.x + o.w, o.y + o.h], [o.x, o.y + o.h]].map(([x, y]) => rotPt(x, y, cx, cy, o.rot || 0));
}

// ---------- Boîte englobante ----------
export function bbox(o) {
  let pts;
  switch (o.type) {
    case 'ink': case 'polygon': case 'polyline': case 'measure': pts = o.points; break;
    case 'line': pts = [[o.x1, o.y1], [o.x2, o.y2]]; break;
    case 'markup': {
      const xs = o.rects.flatMap(r => [r[0], r[0] + r[2]]), ys = o.rects.flatMap(r => [r[1], r[1] + r[3]]);
      return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
    }
    case 'callout': pts = [...boxCorners(o), [o.ax, o.ay]]; break;
    default: pts = boxCorners(o);
  }
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (const [x, y] of pts) { if (x < x1) x1 = x; if (y < y1) y1 = y; if (x > x2) x2 = x; if (y > y2) y2 = y; }
  const pad = o.type === 'ink' || o.type === 'line' || o.type === 'polyline' || o.type === 'polygon' || o.type === 'measure' ? (o.width || 1) / 2 : 0;
  return { x: x1 - pad, y: y1 - pad, w: x2 - x1 + 2 * pad, h: y2 - y1 + 2 * pad };
}
export function unionBox(boxes) {
  if (!boxes.length) return null;
  const x1 = Math.min(...boxes.map(b => b.x)), y1 = Math.min(...boxes.map(b => b.y));
  const x2 = Math.max(...boxes.map(b => b.x + b.w)), y2 = Math.max(...boxes.map(b => b.y + b.h));
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}

// ---------- Test de sélection ----------
// Sommets modifiables d'un objet (null s'il n'en a pas)
export function vertexPts(o) {
  if (o.type === 'line') return [[o.x1, o.y1], [o.x2, o.y2]];
  if (['polygon', 'polyline', 'measure'].includes(o.type) && o.points) return o.points;
  return null;
}
export const isClosedShape = (o) => o.type === 'polygon' || (o.type === 'measure' && o.kind !== 'distance');

export function hitTest(o, x, y, tol) {
  // bord en nuage : les arcs débordent du contour, on les accepte aussi
  const w = (o.width || 1) / 2 + tol + (o.cloud && o.type === 'polygon' ? Math.max(6, (o.width || 1) * 4) : 0);
  switch (o.type) {
    case 'ink': case 'polyline': {
      const p = o.points;
      if (p.length === 1) return Math.hypot(x - p[0][0], y - p[0][1]) <= w;
      for (let i = 1; i < p.length; i++) if (distSeg(x, y, p[i - 1][0], p[i - 1][1], p[i][0], p[i][1]) <= w) return true;
      return false;
    }
    case 'polygon': case 'measure': {
      const p = o.points, closed = o.type === 'polygon' || o.kind !== 'distance';
      if ((o.fill || (o.type === 'measure' && o.kind === 'area')) && p.length > 2 && pointInPoly(x, y, p)) return true;
      for (let i = 1; i < p.length; i++) if (distSeg(x, y, p[i - 1][0], p[i - 1][1], p[i][0], p[i][1]) <= w) return true;
      if (closed && p.length > 2 && distSeg(x, y, p.at(-1)[0], p.at(-1)[1], p[0][0], p[0][1]) <= w) return true;
      if (o.type === 'measure') { const lp = measureLabelPos(o); if (Math.hypot(x - lp[0], y - lp[1]) < 18 + tol) return true; }
      return false;
    }
    case 'line': return distSeg(x, y, o.x1, o.y1, o.x2, o.y2) <= w;
    case 'markup': return o.rects.some(r => x >= r[0] - tol && x <= r[0] + r[2] + tol && y >= r[1] - tol && y <= r[1] + r[3] + tol);
    case 'callout':
      if (distSeg(x, y, o.ax, o.ay, ...calloutAnchor(o)) <= w) return true;
    // fallthrough
    default: {
      const [lx, ly] = rotPt(x, y, o.x + o.w / 2, o.y + o.h / 2, -(o.rot || 0));
      const inBox = lx >= o.x - tol && lx <= o.x + o.w + tol && ly >= o.y - tol && ly <= o.y + o.h + tol;
      if (!inBox) return false;
      if ((o.type === 'rect' || o.type === 'ellipse') && !o.fill) {
        // forme vide : seulement près du contour
        if (o.type === 'rect') return lx <= o.x + w || lx >= o.x + o.w - w || ly <= o.y + w || ly >= o.y + o.h - w;
        const rx = o.w / 2, ry = o.h / 2, cx = o.x + rx, cy = o.y + ry;
        const d = Math.hypot((lx - cx) / Math.max(rx, 1), (ly - cy) / Math.max(ry, 1));
        return Math.abs(d - 1) * Math.min(rx, ry) <= w;
      }
      return true;
    }
  }
}

// Sélection par rectangle / lasso : l'objet est retenu si sa boîte est entièrement dans la zone
// Sélection : « totale » = l'objet doit être entièrement dans la zone ; « partielle » = il suffit que la zone le touche.
export function inRect(o, r, partial = false) {
  const b = bbox(o);
  if (!partial) return b.x >= r.x && b.y >= r.y && b.x + b.w <= r.x + r.w && b.y + b.h <= r.y + r.h;
  if (b.x > r.x + r.w || b.x + b.w < r.x || b.y > r.y + r.h || b.y + b.h < r.y) return false;
  return touchesPoly(o, [[r.x, r.y], [r.x + r.w, r.y], [r.x + r.w, r.y + r.h], [r.x, r.y + r.h]]);
}
export function inLasso(o, poly, partial = false) {
  if (partial) return touchesPoly(o, poly);
  const pts = samplePoints(o);
  let inside = 0;
  for (const p of pts) if (pointInPoly(p[0], p[1], poly)) inside++;
  return inside >= Math.max(1, pts.length * 0.8);
}
// Contours d'un objet : liste de [points, fermé]
function outlines(o) {
  switch (o.type) {
    case 'ink': case 'polyline': return [[o.points, false]];
    case 'polygon': return [[o.points, true]];
    case 'measure': return [[o.points, o.kind !== 'distance']];
    case 'line': return [[[[o.x1, o.y1], [o.x2, o.y2]], false]];
    case 'markup': return o.rects.map(r => [[[r[0], r[1]], [r[0] + r[2], r[1]], [r[0] + r[2], r[1] + r[3]], [r[0], r[1] + r[3]]], true]);
    case 'callout': return [[boxCorners(o), true], [[[o.ax, o.ay], calloutAnchor(o)], false]];
    default: return [[boxCorners(o), true]];
  }
}
function segCross(a, b, c, d) {
  const o1 = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const o2 = (b[0] - a[0]) * (d[1] - a[1]) - (b[1] - a[1]) * (d[0] - a[0]);
  const o3 = (d[0] - c[0]) * (a[1] - c[1]) - (d[1] - c[1]) * (a[0] - c[0]);
  const o4 = (d[0] - c[0]) * (b[1] - c[1]) - (d[1] - c[1]) * (b[0] - c[0]);
  return (o1 > 0) !== (o2 > 0) && (o3 > 0) !== (o4 > 0);
}
function touchesPoly(o, poly) {
  const outs = outlines(o);
  for (const [pts] of outs) for (const p of pts) if (pointInPoly(p[0], p[1], poly)) return true;
  // la zone traverse l'objet sans contenir de sommet
  const n = poly.length;
  for (const [pts, closed] of outs) {
    const m = pts.length, last = closed ? m : m - 1;
    for (let i = 0; i < last; i++) {
      const a = pts[i], b = pts[(i + 1) % m];
      for (let j = 0; j < n; j++) if (segCross(a, b, poly[j], poly[(j + 1) % n])) return true;
    }
  }
  // la zone est entièrement à l'intérieur d'une forme fermée
  for (const [pts, closed] of outs) if (closed && pts.length > 2 && pointInPoly(poly[0][0], poly[0][1], pts)) return true;
  return false;
}
function samplePoints(o) {
  switch (o.type) {
    case 'ink': case 'polygon': case 'polyline': case 'measure': return o.points.length > 40 ? o.points.filter((_, i) => i % Math.ceil(o.points.length / 40) === 0) : o.points;
    case 'line': return [[o.x1, o.y1], [o.x2, o.y2], [(o.x1 + o.x2) / 2, (o.y1 + o.y2) / 2]];
    case 'markup': return o.rects.flatMap(r => [[r[0], r[1]], [r[0] + r[2], r[1] + r[3]]]);
    default: { const c = boxCorners(o); return [...c, [o.x + o.w / 2, o.y + o.h / 2]]; }
  }
}

// ---------- Transformations ----------
export function translate(o, dx, dy) {
  switch (o.type) {
    case 'ink': case 'polygon': case 'polyline': case 'measure': o.points = o.points.map(p => [p[0] + dx, p[1] + dy, ...p.slice(2)]); break;
    case 'line': o.x1 += dx; o.y1 += dy; o.x2 += dx; o.y2 += dy; break;
    case 'markup': o.rects = o.rects.map(r => [r[0] + dx, r[1] + dy, r[2], r[3]]); break;
    case 'callout': o.ax += dx; o.ay += dy; o.x += dx; o.y += dy; break;
    default: o.x += dx; o.y += dy;
  }
}
// Mise à l'échelle depuis la boîte « from » vers la boîte « to » (boîtes englobantes de la sélection)
export function scaleTo(o, from, to) {
  const sx = from.w ? to.w / from.w : 1, sy = from.h ? to.h / from.h : 1;
  const X = x => to.x + (x - from.x) * sx, Y = y => to.y + (y - from.y) * sy;
  switch (o.type) {
    case 'ink': case 'polygon': case 'polyline': case 'measure': o.points = o.points.map(p => [X(p[0]), Y(p[1]), ...p.slice(2)]); break;
    case 'line': [o.x1, o.y1, o.x2, o.y2] = [X(o.x1), Y(o.y1), X(o.x2), Y(o.y2)]; break;
    case 'markup': o.rects = o.rects.map(r => [X(r[0]), Y(r[1]), r[2] * sx, r[3] * sy]); break;
    default: {
      // boîte pivotée : on déplace le centre et on met à l'échelle selon l'orientation
      const cx = o.x + o.w / 2, cy = o.y + o.h / 2;
      const ncx = X(cx), ncy = Y(cy);
      const swap = Math.round((o.rot || 0) / 90) % 2 !== 0;
      const kw = swap ? sy : sx, kh = swap ? sx : sy;
      o.w = Math.max(4, o.w * kw); o.h = Math.max(4, o.h * kh);
      if (o.type === 'note' || o.type === 'sound') { o.w = o.h = 22; }
      o.x = ncx - o.w / 2; o.y = ncy - o.h / 2;
      if (o.type === 'callout') { o.ax = X(o.ax); o.ay = Y(o.ay); }
    }
  }
}
// Rotation de la page de « deg » (90, 180, 270) dans le sens horaire. W, H : dimensions AVANT rotation.
export function rotateWithPage(o, deg, W, H) {
  const f = (x, y) => deg === 90 ? [H - y, x] : deg === 180 ? [W - x, H - y] : [y, W - x];
  switch (o.type) {
    case 'ink': case 'polygon': case 'polyline': case 'measure': o.points = o.points.map(p => [...f(p[0], p[1]), ...p.slice(2)]); break;
    case 'line': [o.x1, o.y1] = f(o.x1, o.y1); [o.x2, o.y2] = f(o.x2, o.y2); break;
    case 'markup': o.rects = o.rects.map(r => {
      const a = f(r[0], r[1]), b = f(r[0] + r[2], r[1] + r[3]);
      return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1])];
    }); break;
    default: {
      const [cx, cy] = f(o.x + o.w / 2, o.y + o.h / 2);
      if (['rect', 'ellipse', 'link', 'redact'].includes(o.type)) { if (deg !== 180) [o.w, o.h] = [o.h, o.w]; }
      else if (o.type !== 'note' && o.type !== 'sound') o.rot = ((o.rot || 0) + deg) % 360;
      o.x = cx - o.w / 2; o.y = cy - o.h / 2;
      if (o.type === 'callout') [o.ax, o.ay] = f(o.ax, o.ay);
    }
  }
}

// ---------- Mesures ----------
// Échelle : { ratio: 100 (1:100), unit: 'm' }  → 1 pt papier = 25,4/72 mm × ratio
export const PT_MM = 25.4 / 72;
const UNIT_MM = { mm: 1, cm: 10, m: 1000, km: 1e6, in: 25.4, ft: 304.8 };
export function ptToReal(pt, scale) { return pt * PT_MM * (scale?.ratio || 1) / UNIT_MM[scale?.unit || 'mm']; }
export function fmtNum(n, d = 2) { return n.toLocaleString('fr-FR', { minimumFractionDigits: d, maximumFractionDigits: d }); }
export function measureText(o, scale) {
  const u = scale?.unit || 'mm';
  if (o.kind === 'distance') return `${fmtNum(ptToReal(polyLength(o.points, false), scale))} ${u}`;
  if (o.kind === 'perimeter') return `P = ${fmtNum(ptToReal(polyLength(o.points, true), scale))} ${u}`;
  const k = ptToReal(1, scale);
  return `${fmtNum(polyArea(o.points) * k * k)} ${u}²`;
}
export function measureLabelPos(o) {
  const p = o.points;
  if (o.kind === 'distance') {
    // milieu du plus long segment
    let best = 0, bi = 1;
    for (let i = 1; i < p.length; i++) { const l = Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]); if (l > best) { best = l; bi = i; } }
    return [(p[bi][0] + p[bi - 1][0]) / 2, (p[bi][1] + p[bi - 1][1]) / 2];
  }
  return centroid(p);
}
export function scaleLabel(scale) {
  if (!scale) return 'Échelle non définie';
  const r = Math.abs(scale.ratio - Math.round(scale.ratio)) < 0.05 ? Math.round(scale.ratio) : scale.ratio;
  return `1:${fmtNum(r, r % 1 ? 2 : 0)} (${scale.unit})`;
}

// ---------- Texte ----------
let mctx = null;
export function fontCss(o, size) {
  return `${o.italic ? 'italic ' : ''}${o.bold ? 'bold ' : ''}${size}px ${(FONTS[o.font] || FONTS.sans).css}`;
}
export function layoutText(o) {
  if (!mctx) mctx = document.createElement('canvas').getContext('2d');
  mctx.font = fontCss(o, o.size);
  const maxW = Math.max(10, o.w - 2 * TEXT_PAD);
  const lines = [];
  for (const para of String(o.text || '').split('\n')) {
    if (!para) { lines.push(''); continue; }
    const words = para.split(/(\s+)/);
    let cur = '';
    for (const w of words) {
      if (!w) continue;
      const test = cur + w;
      if (mctx.measureText(test).width <= maxW || !cur.trim()) {
        if (mctx.measureText(test).width > maxW && !cur.trim()) {
          let part = cur;
          for (const ch of w) { if (mctx.measureText(part + ch).width > maxW && part) { lines.push(part); part = ''; } part += ch; }
          cur = part;
        } else cur = test;
      } else { lines.push(cur.replace(/\s+$/, '')); cur = w.replace(/^\s+/, ''); }
    }
    lines.push(cur.replace(/\s+$/, ''));
  }
  return lines;
}
export function textMetrics(o) {
  const lines = layoutText(o);
  const lh = o.size * LINE_H;
  return { lines, lh, h: lines.length * lh + 2 * TEXT_PAD };
}
export function measureWidth(text, o) {
  if (!mctx) mctx = document.createElement('canvas').getContext('2d');
  mctx.font = fontCss(o, o.size);
  return mctx.measureText(text).width;
}
export function calloutAnchor(o) {
  // point d'attache de la flèche sur le bord du cadre le plus proche de la pointe
  const cx = o.x + o.w / 2, cy = o.y + o.h / 2;
  const dx = o.ax - cx, dy = o.ay - cy;
  if (Math.abs(dx) * o.h > Math.abs(dy) * o.w) return [dx > 0 ? o.x + o.w : o.x, cy];
  return [cx, dy > 0 ? o.y + o.h : o.y];
}

// ---------- Tracés ----------
const f2 = n => Math.round(n * 100) / 100;
export function polyPath(pts, closed) {
  if (!pts.length) return '';
  return 'M' + pts.map(p => f2(p[0]) + ' ' + f2(p[1])).join('L') + (closed ? 'Z' : '');
}
export function smoothPath(pts) {
  if (pts.length < 3) return polyPath(pts.length === 1 ? [pts[0], [pts[0][0] + .01, pts[0][1]]] : pts, false);
  let d = `M${f2(pts[0][0])} ${f2(pts[0][1])}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const mx = (pts[i][0] + pts[i + 1][0]) / 2, my = (pts[i][1] + pts[i + 1][1]) / 2;
    d += `Q${f2(pts[i][0])} ${f2(pts[i][1])} ${f2(mx)} ${f2(my)}`;
  }
  const l = pts.at(-1);
  return d + `L${f2(l[0])} ${f2(l[1])}`;
}
// Contour d'un trait à épaisseur variable (pression) → chemin fermé à remplir
// Rééchantillonnage à pas constant (interpole aussi la pression)
function resample(pts, step) {
  const out = [[pts[0][0], pts[0][1], pts[0][2] ?? .5]];
  let a = out[0], acc = 0;
  for (let i = 1; i < pts.length; i++) {
    const b = [pts[i][0], pts[i][1], pts[i][2] ?? .5];
    let seg = Math.hypot(b[0] - a[0], b[1] - a[1]);
    while (seg > 0 && acc + seg >= step) {
      const t = (step - acc) / seg;
      const q = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
      out.push(q); a = q; acc = 0;
      seg = Math.hypot(b[0] - a[0], b[1] - a[1]);
    }
    acc += seg; a = b;
  }
  const last = pts.at(-1), tail = out.at(-1);
  if (Math.hypot(last[0] - tail[0], last[1] - tail[1]) > step * 0.25) out.push([last[0], last[1], last[2] ?? .5]);
  return out;
}
// Moyenne glissante d'une composante (extrémités conservées pour la position)
function blur(P, idx, win, keepEnds) {
  const n = P.length, out = P.map(p => p.slice());
  for (let i = 0; i < n; i++) {
    if (keepEnds && (i === 0 || i === n - 1)) continue;
    let s = 0, w = 0;
    for (let j = -win; j <= win; j++) {
      const k = i + j;
      if (k < 0 || k >= n) continue;
      const wt = win + 1 - Math.abs(j);
      s += P[k][idx] * wt; w += wt;
    }
    out[i][idx] = s / w;
  }
  return out;
}
// Épaisseur selon la pression : variation modérée (60 % à 110 % de l'épaisseur choisie) pour éviter les pâtés
const radius = (width, p) => width * (0.6 + p * 0.5) / 2;

// Lissage d'un trait à main levée, commun aux deux modes (épaisseur constante ou pression) :
// 1. rééchantillonnage à pas régulier ;
// 2. découpe aux angles vifs (rebroussements des lettres : n, r, t, v, accents) pour ne pas les arrondir ni les empâter ;
// 3. dans chaque morceau, les tremblements du Pencil sont gommés (moyenne glissante des positions, extrémités fixes).
// Filtre des points bruts : chaque point est remplacé par la moyenne de ses voisins proches (dans le temps et
// dans l'espace). Les tremblements d'un Pencil lent (points très serrés) disparaissent, la forme des lettres reste.
function despeckle(pts, rho) {
  const n = pts.length, out = new Array(n);
  for (let i = 0; i < n; i++) {
    if (i === 0 || i === n - 1) { out[i] = [pts[i][0], pts[i][1], pts[i][2] ?? .5]; continue; }
    let sx = 0, sy = 0, c = 0;
    for (let j = Math.max(0, i - 10); j <= Math.min(n - 1, i + 10); j++) {
      if (Math.hypot(pts[j][0] - pts[i][0], pts[j][1] - pts[i][1]) > rho) continue;
      sx += pts[j][0]; sy += pts[j][1]; c++;
    }
    out[i] = [sx / c, sy / c, pts[i][2] ?? .5];
  }
  return out;
}
function inkSegments(pts, width) {
  const step = Math.min(0.6, Math.max(0.2, width * 0.15));
  const win = Math.max(2, Math.round(Math.min(2, Math.max(0.6, width * 0.5)) / step)); // portée du lissage ≈ ½ épaisseur
  let P = resample(despeckle(pts, Math.min(1.2, Math.max(0.3, width * 0.4))), step);
  if (P.length < 2) P = [[pts[0][0], pts[0][1], pts[0][2] ?? .5], [pts.at(-1)[0], pts.at(-1)[1], pts.at(-1)[2] ?? .5]];
  P = blur(P, 2, 5, false); // pression lissée sur tout le trait
  const n = P.length;
  // angles vifs : changement de direction de plus de 70° mesuré sur une portée d'environ 1,5 fois l'épaisseur
  const k = Math.max(2, Math.round(width * 0.75 / step));
  const turn = new Float32Array(n);
  for (let i = k; i < n - k; i++) {
    const ax = P[i][0] - P[i - k][0], ay = P[i][1] - P[i - k][1], bx = P[i + k][0] - P[i][0], by = P[i + k][1] - P[i][1];
    const la = Math.hypot(ax, ay), lb = Math.hypot(bx, by);
    if (la < 1e-6 || lb < 1e-6) continue;
    turn[i] = Math.acos(Math.max(-1, Math.min(1, (ax * bx + ay * by) / (la * lb))));
  }
  const cuts = [];
  for (let i = k; i < n - k; i++) {
    if (turn[i] < 1.22) continue; // 70°
    let best = i; while (i + 1 < n - k && turn[i + 1] >= 1.22) { i++; if (turn[i] > turn[best]) best = i; }
    if (!cuts.length || best - cuts.at(-1) > k) cuts.push(best);
  }
  const bounds = [0, ...cuts, n - 1];
  const segs = [];
  for (let s = 0; s < bounds.length - 1; s++) {
    let seg = P.slice(bounds[s], bounds[s + 1] + 1);
    if (seg.length > 2) for (let r = 0; r < 2; r++) seg = blur(blur(seg, 0, win, true), 1, win, true);
    segs.push(seg);
  }
  return segs;
}

// Trait à épaisseur constante (et surligneur) : ligne centrale lissée, angles vifs conservés
export function inkPath(pts, width = 2) {
  if (pts.length < 3) return smoothPath(pts);
  const segs = inkSegments(pts, width);
  return segs.map((s, i) => i === 0 ? smoothPath(s) : smoothPath(s).replace(/^M/, 'L')).join('');
}

// Contour net d'un trait sensible à la pression : un contour fermé par morceau (entre deux angles vifs),
// tous tournant dans le même sens, pour que leur réunion se remplisse sans trou ni tache.
export function pressureOutline(pts, width) {
  if (pts.length < 2 || pts.every(p => Math.hypot(p[0] - pts[0][0], p[1] - pts[0][1]) < 0.05)) {
    const [x, y] = pts[0], r = radius(width, pts[0][2] ?? .5);
    return `M${f2(x - r)} ${f2(y)}a${f2(r)} ${f2(r)} 0 1 0 ${f2(2 * r)} 0a${f2(r)} ${f2(r)} 0 1 0 ${f2(-2 * r)} 0Z`;
  }
  return inkSegments(pts, width).map(P => segmentOutline(P, width)).join('');
}
function segmentOutline(P, width) {
  const n = P.length;
  if (n < 2) { const [x, y] = P[0], r = radius(width, P[0][2]); return `M${f2(x - r)} ${f2(y)}a${f2(r)} ${f2(r)} 0 1 0 ${f2(2 * r)} 0a${f2(r)} ${f2(r)} 0 1 0 ${f2(-2 * r)} 0Z`; }
  const left = [], right = [];
  for (let i = 0; i < n; i++) {
    const a = P[Math.max(0, i - 2)], b = P[Math.min(n - 1, i + 2)];
    let dx = b[0] - a[0], dy = b[1] - a[1];
    const len = Math.hypot(dx, dy) || 1; dx /= len; dy /= len;
    const r = radius(width, P[i][2]);
    left.push([P[i][0] - dy * r, P[i][1] + dx * r]);
    right.push([P[i][0] + dy * r, P[i][1] - dx * r]);
  }
  const rEnd = radius(width, P[n - 1][2]), rStart = radius(width, P[0][2]);
  let d = smoothPath(left);
  d += `A${f2(rEnd)} ${f2(rEnd)} 0 0 0 ${f2(right[n - 1][0])} ${f2(right[n - 1][1])}`;
  d += smoothPath(right.reverse()).replace(/^M[^QL]+/, '');
  d += `A${f2(rStart)} ${f2(rStart)} 0 0 0 ${f2(left[0][0])} ${f2(left[0][1])}Z`;
  return d;
}
// Simplification Ramer-Douglas-Peucker (conserve la pression)
export function simplify(pts, eps = 0.35) {
  if (pts.length < 3) return pts;
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [s, e] = stack.pop();
    let md = 0, mi = -1;
    for (let i = s + 1; i < e; i++) {
      const d = distSeg(pts[i][0], pts[i][1], pts[s][0], pts[s][1], pts[e][0], pts[e][1]);
      if (d > md) { md = d; mi = i; }
    }
    if (md > eps && mi > 0) { keep[mi] = 1; stack.push([s, mi], [mi, e]); }
  }
  return pts.filter((_, i) => keep[i]);
}
// Nuage de révision le long d'un polygone fermé
export function cloudPath(pts, arc = 9) {
  const n = pts.length;
  if (n < 2) return '';
  // sens du polygone pour faire bomber les arcs vers l'extérieur
  let area = 0;
  for (let i = 0, j = n - 1; i < n; j = i++) area += (pts[j][0] - pts[i][0]) * (pts[j][1] + pts[i][1]);
  const sweep = area > 0 ? 1 : 0;
  let d = `M${f2(pts[0][0])} ${f2(pts[0][1])}`;
  for (let i = 0; i < n; i++) {
    const a = pts[i], b = pts[(i + 1) % n];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const k = Math.max(1, Math.round(len / (arc * 2)));
    const r = len / k / 2;
    for (let j = 1; j <= k; j++) {
      const x = a[0] + (b[0] - a[0]) * j / k, y = a[1] + (b[1] - a[1]) * j / k;
      d += `A${f2(r)} ${f2(r)} 0 0 ${sweep} ${f2(x)} ${f2(y)}`;
    }
  }
  return d + 'Z';
}
export function ellipsePath(x, y, w, h) {
  const rx = w / 2, ry = h / 2, cx = x + rx, cy = y + ry;
  return `M${f2(cx - rx)} ${f2(cy)}A${f2(rx)} ${f2(ry)} 0 1 0 ${f2(cx + rx)} ${f2(cy)}A${f2(rx)} ${f2(ry)} 0 1 0 ${f2(cx - rx)} ${f2(cy)}Z`;
}
export function rectPts(o) { return [[o.x, o.y], [o.x + o.w, o.y], [o.x + o.w, o.y + o.h], [o.x, o.y + o.h]]; }
// Pointe de flèche à l'extrémité (x2, y2) venant de (x1, y1)
export function arrowHead(x1, y1, x2, y2, width, style) {
  const ang = Math.atan2(y2 - y1, x2 - x1);
  const L = Math.max(8, width * 4.5), W = Math.PI / 7.5;
  const p1 = [x2 - L * Math.cos(ang - W), y2 - L * Math.sin(ang - W)];
  const p2 = [x2 - L * Math.cos(ang + W), y2 - L * Math.sin(ang + W)];
  return style === 'closed'
    ? { d: `M${f2(p1[0])} ${f2(p1[1])}L${f2(x2)} ${f2(y2)}L${f2(p2[0])} ${f2(p2[1])}Z`, fill: true }
    : { d: `M${f2(p1[0])} ${f2(p1[1])}L${f2(x2)} ${f2(y2)}L${f2(p2[0])} ${f2(p2[1])}`, fill: false };
}
export function dashArray(style, width) {
  const w = Math.max(1, width);
  return { dot: [w * 0.01, w * 2.2], 'dash-s': [w * 2, w * 2], dash: [w * 4, w * 3], 'dash-l': [w * 8, w * 4] }[style] || null;
}
export function squigglePath(x, y, w, amp = 1.5) {
  const step = amp * 2;
  let d = `M${f2(x)} ${f2(y)}`;
  for (let i = 0, cx = x; cx < x + w; i++, cx += step) d += `L${f2(Math.min(cx + step, x + w))} ${f2(y + (i % 2 ? -amp : amp))}`;
  return d;
}

// ---------- Couleurs ----------
export function hexToRgb(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
  if (!m) return [0, 0, 0];
  const n = parseInt(m[1], 16);
  return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255];
}

// ---------- Tampons ----------
export function stampLines(o) {
  return o.sub ? [o.text, o.sub] : [o.text];
}
export function stampFontSizes(o) {
  const lines = stampLines(o);
  const main = lines.length > 1 ? o.h * 0.42 : o.h * 0.56;
  return { main, sub: o.h * 0.2 };
}
export function expandStampSub(sub, author) {
  if (!sub) return '';
  const d = new Date();
  return sub.replace(/\{date\}/g, d.toLocaleDateString('fr-FR')).replace(/\{heure\}/g, d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })).replace(/\{auteur\}/g, author || '');
}
