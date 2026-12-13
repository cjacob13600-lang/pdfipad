// Accrochage aux objets (façon AutoCAD) : extrémité, milieu, centre, centre géométrique, quadrant,
// intersection, perpendiculaire, tangente, proche.
// Les points accrochables viennent du dessin vectoriel du plan PDF et des annotations des calques visibles.
// Toutes les coordonnées sont celles des annotations (points PDF de la page affichée, rotation comprise).

import { pdfjs, viewportTransform, mul, apply } from '../pdfcore.js';

export const SNAP_MODES = [
  ['end', 'Extrémité'],
  ['mid', 'Milieu'],
  ['cen', 'Centre'],
  ['gce', 'Centre géométrique'],
  ['qua', 'Quadrant'],
  ['int', 'Intersection'],
  ['per', 'Perpendiculaire'],
  ['tan', 'Tangente'],
  ['nea', 'Proche'],
];
export const SNAP_LABEL = Object.fromEntries(SNAP_MODES);
export const DEFAULT_SNAP = { on: false, modes: { end: true, mid: true, cen: true, gce: false, qua: true, int: true, per: true, tan: true, nea: false }, pdf: true, annots: true };

// Drapeaux d'un segment
const F_START = 1, F_END = 2, F_MID = 4; // début / fin = vraies extrémités ; milieu = vrai segment de droite

// ---------------------------------------------------------------------------
//  Géométrie : stockage compact + grille d'indexation spatiale
// ---------------------------------------------------------------------------
class Geo {
  constructor() {
    this.seg = new Float32Array(4096); this.fl = new Uint8Array(1024); this.ns = 0;
    this.arcs = []; // { cx, cy, r, a0, a1 } (a0 → a1 dans le sens croissant, en radians)
    this.gce = [];  // centres géométriques [x, y]
    this.cens = []; this.quads = []; // centres et quadrants d.ellipses (annotations)
  }
  addSeg(x1, y1, x2, y2, f) {
    if (!(Number.isFinite(x1) && Number.isFinite(y1) && Number.isFinite(x2) && Number.isFinite(y2))) return;
    if (x1 === x2 && y1 === y2) return;
    if (this.ns >= 1500000) return; // plan extrêmement chargé : on s'arrête là (mémoire)
    if (this.ns * 4 + 4 > this.seg.length) {
      const s = new Float32Array(this.seg.length * 2); s.set(this.seg); this.seg = s;
      const fl = new Uint8Array(this.fl.length * 2); fl.set(this.fl); this.fl = fl;
    }
    const i = this.ns++, k = i * 4;
    this.seg[k] = x1; this.seg[k + 1] = y1; this.seg[k + 2] = x2; this.seg[k + 3] = y2; this.fl[i] = f;
  }
  addArc(cx, cy, r, a0, a1) { if (r > 0.05 && Number.isFinite(cx) && Number.isFinite(cy)) this.arcs.push({ cx, cy, r, a0, a1 }); }
  // Grille : chaque cellule liste les segments et arcs qui la traversent
  // Les cercles PDF sont faits de 4 arcs : on les regroupe en un cercle complet (sinon leurs jonctions passeraient pour des extrémités)
  mergeArcs() {
    const groups = new Map();
    for (const a of this.arcs) {
      const k = Math.round(a.cx * 10) + ':' + Math.round(a.cy * 10) + ':' + Math.round(a.r * 10);
      let g = groups.get(k); if (!g) groups.set(k, g = []);
      g.push(a);
    }
    const out = [];
    for (const g of groups.values()) {
      const span = g.reduce((s, a) => s + (a.a1 - a.a0), 0);
      if (g.length > 1 && span >= 2 * Math.PI * 0.995) {
        const n = g.length;
        out.push({ cx: g.reduce((s, a) => s + a.cx, 0) / n, cy: g.reduce((s, a) => s + a.cy, 0) / n, r: g.reduce((s, a) => s + a.r, 0) / n, a0: 0, a1: 2 * Math.PI });
      } else out.push(...g);
    }
    this.arcs = out;
  }
  index(w, h) {
    this.mergeArcs();
    const cell = this.cell = Math.max(8, Math.max(w, h) / 220);
    this.gx = Math.ceil(w / cell) + 1; this.gy = Math.ceil(h / cell) + 1;
    const cells = this.cells = new Map();
    const put = (cx, cy, v) => {
      if (cx < 0 || cy < 0 || cx >= this.gx || cy >= this.gy) return;
      const key = cy * this.gx + cx;
      let a = cells.get(key); if (!a) cells.set(key, a = []);
      if (a[a.length - 1] !== v) a.push(v);
    };
    for (let i = 0; i < this.ns; i++) {
      const k = i * 4, x1 = this.seg[k], y1 = this.seg[k + 1], x2 = this.seg[k + 2], y2 = this.seg[k + 3];
      const len = Math.hypot(x2 - x1, y2 - y1), n = Math.max(1, Math.ceil(len / (cell * 0.5)));
      let lx = -1, ly = -1;
      for (let j = 0; j <= n; j++) {
        const cx = Math.floor((x1 + (x2 - x1) * j / n) / cell), cy = Math.floor((y1 + (y2 - y1) * j / n) / cell);
        if (cx !== lx || cy !== ly) { put(cx, cy, i); lx = cx; ly = cy; }
      }
    }
    // arcs : indexés par leur tracé et par leur centre (accroche « centre » en visant le centre)
    this.arcs.forEach((a, j) => {
      const v = -1 - j;
      const span = a.a1 - a.a0, n = Math.max(4, Math.ceil(a.r * span / (cell * 0.5)));
      for (let s = 0; s <= n; s++) { const t = a.a0 + span * s / n; put(Math.floor((a.cx + a.r * Math.cos(t)) / cell), Math.floor((a.cy + a.r * Math.sin(t)) / cell), v); }
      put(Math.floor(a.cx / cell), Math.floor(a.cy / cell), v);
    });
    this.gceCells = new Map();
    this.gce.forEach((p, j) => { const key = Math.floor(p[1] / cell) * this.gx + Math.floor(p[0] / cell); let a = this.gceCells.get(key); if (!a) this.gceCells.set(key, a = []); a.push(j); });
    this.stamp = new Uint32Array(this.ns); this.astamp = new Uint32Array(this.arcs.length); this.tick = 0;
    return this;
  }
  // Segments et arcs proches du point (x, y) dans le rayon R
  near(x, y, R) {
    const out = { segs: [], arcs: [], gce: [] };
    if (!this.cells) return out;
    const t = ++this.tick, c = this.cell;
    const x0 = Math.floor((x - R) / c), x1 = Math.floor((x + R) / c), y0 = Math.floor((y - R) / c), y1 = Math.floor((y + R) / c);
    for (let cy = y0; cy <= y1; cy++) for (let cx = x0; cx <= x1; cx++) {
      if (cx < 0 || cy < 0 || cx >= this.gx || cy >= this.gy) continue;
      const key = cy * this.gx + cx;
      const a = this.cells.get(key);
      if (a) for (const v of a) {
        if (v >= 0) { if (this.stamp[v] !== t) { this.stamp[v] = t; out.segs.push(v); } }
        else { const j = -1 - v; if (this.astamp[j] !== t) { this.astamp[j] = t; out.arcs.push(j); } }
      }
      const g = this.gceCells.get(key); if (g) out.gce.push(...g);
    }
    return out;
  }
}

// ---------------------------------------------------------------------------
//  Lecture du dessin vectoriel d'une page PDF (traits, rectangles, courbes)
// ---------------------------------------------------------------------------
export async function pdfGeometry(page, pg, w, h) {
  const lib = await pdfjs();
  const O = lib.OPS;
  const ops = await page.getOperatorList({ annotationMode: lib.AnnotationMode ? lib.AnnotationMode.ENABLE : 1 });
  const vt = viewportTransform(pg.view, pg.rot).transform;
  const geo = new Geo();
  let ctm = [1, 0, 0, 1, 0, 0];
  const stack = [];
  let pending = null; // chemin en attente : conservé s'il est tracé ou rempli, ignoré s'il ne sert qu'au découpage (clip)
  const paint = new Set([O.stroke, O.closeStroke, O.fill, O.eoFill, O.fillStroke, O.eoFillStroke, O.closeFillStroke, O.closeEOFillStroke]);
  const { fnArray: fn, argsArray: args } = ops;
  for (let i = 0; i < fn.length; i++) {
    const f = fn[i], a = args[i];
    switch (f) {
      case O.save: stack.push(ctm); break;
      case O.restore: if (stack.length) ctm = stack.pop(); break;
      case O.transform: ctm = mul(a, ctm); break;
      case O.paintFormXObjectBegin: stack.push(ctm); if (a && a[0]) ctm = mul(a[0], ctm); break;
      case O.paintFormXObjectEnd: if (stack.length) ctm = stack.pop(); break;
      case O.beginAnnotation: stack.push(ctm); ctm = mul(a[3] || [1, 0, 0, 1, 0, 0], a[2] || [1, 0, 0, 1, 0, 0]); break;
      case O.endAnnotation: if (stack.length) ctm = stack.pop(); break;
      case O.constructPath: (pending ||= []).push({ ops: a[0], c: a[1], m: mul(ctm, vt) }); break;
      case O.endPath: pending = null; break; // chemin de découpage seul : pas de dessin
      default:
        if (paint.has(f)) { if (pending) for (const p of pending) addPath(geo, O, p.ops, p.c, p.m); pending = null; }
    }
  }
  return geo.index(w, h);
}

// Transforme un chemin PDF en segments + arcs
function addPath(geo, O, ops, c, m) {
  const P = (x, y) => apply(m, x, y);
  let u = 0, cur = null, start = null, sub = []; // sub : sommets du sous-chemin courant (centre géométrique)
  const line = (p, q) => geo.addSeg(p[0], p[1], q[0], q[1], F_START | F_END | F_MID); // sommet de polyligne = extrémité

  // centre géométrique : seulement pour un contour fermé
  const closeSub = (closed) => {
    const f = sub[0], l = sub[sub.length - 1];
    if (sub.length >= 3 && sub.length < 400 && (closed || Math.hypot(f[0] - l[0], f[1] - l[1]) < 0.01)) { const g = centroid(sub); if (g) geo.gce.push(g); }
    sub = [];
  };
  for (let i = 0; i < ops.length; i++) {
    switch (ops[i] | 0) {
      case O.rectangle: {
        closeSub();
        const x = c[u++], y = c[u++], w = c[u++], h = c[u++];
        const q = [P(x, y), P(x + w, y), P(x + w, y + h), P(x, y + h)];
        for (let k = 0; k < 4; k++) geo.addSeg(q[k][0], q[k][1], q[(k + 1) % 4][0], q[(k + 1) % 4][1], F_START | F_END | F_MID);
        if (w && h) geo.gce.push(centroid(q));
        cur = start = q[0];
        break;
      }
      case O.moveTo: closeSub(); cur = start = P(c[u++], c[u++]); sub.push(cur); break;
      case O.lineTo: { const p = P(c[u++], c[u++]); if (cur) line(cur, p); cur = p; sub.push(p); break; }
      case O.curveTo: { const p1 = P(c[u], c[u + 1]), p2 = P(c[u + 2], c[u + 3]), p3 = P(c[u + 4], c[u + 5]); u += 6; if (cur) bez(geo, cur, p1, p2, p3); cur = p3; sub.push(p3); break; }
      case O.curveTo2: { const p2 = P(c[u], c[u + 1]), p3 = P(c[u + 2], c[u + 3]); u += 4; if (cur) bez(geo, cur, cur, p2, p3); cur = p3; sub.push(p3); break; }
      case O.curveTo3: { const p1 = P(c[u], c[u + 1]), p3 = P(c[u + 2], c[u + 3]); u += 4; if (cur) bez(geo, cur, p1, p3, p3); cur = p3; sub.push(p3); break; }
      case O.closePath:
        if (cur && start && (cur[0] !== start[0] || cur[1] !== start[1])) line(cur, start);
        closeSub(true); cur = start;
        break;
    }
  }
  closeSub();
}

// Courbe de Bézier : reconnue comme arc de cercle si possible (centre, quadrants, tangentes), sinon découpée en segments
function bez(geo, p0, p1, p2, p3) {
  const B = (t) => { const s = 1 - t; return [s * s * s * p0[0] + 3 * s * s * t * p1[0] + 3 * s * t * t * p2[0] + t * t * t * p3[0], s * s * s * p0[1] + 3 * s * s * t * p1[1] + 3 * s * t * t * p2[1] + t * t * t * p3[1]]; };
  const pm = B(0.5);
  const circ = circle3(p0, pm, p3);
  if (circ && circ.r < 1e5) {
    const ok = [0.25, 0.75].every(t => { const q = B(t); return Math.abs(Math.hypot(q[0] - circ.cx, q[1] - circ.cy) - circ.r) < Math.max(0.02, circ.r * 0.01); });
    if (ok) {
      let a0 = Math.atan2(p0[1] - circ.cy, p0[0] - circ.cx), am = Math.atan2(pm[1] - circ.cy, pm[0] - circ.cx), a1 = Math.atan2(p3[1] - circ.cy, p3[0] - circ.cx);
      // sens de parcours : on range l'arc de a0 à a1 en passant par am
      const norm = (a) => { while (a < a0) a += 2 * Math.PI; while (a >= a0 + 2 * Math.PI) a -= 2 * Math.PI; return a; };
      am = norm(am); a1 = norm(a1);
      if (am > a1) { const t = a0; a0 = a1; a1 = t; a1 = norm2(a1, a0); }
      geo.addArc(circ.cx, circ.cy, circ.r, a0, a1);
      return;
    }
  }
  const n = 8;
  let prev = p0;
  for (let k = 1; k <= n; k++) { const q = B(k / n); geo.addSeg(prev[0], prev[1], q[0], q[1], (k === 1 ? F_START : 0) | (k === n ? F_END : 0)); prev = q; }
}
function norm2(a, ref) { while (a < ref) a += 2 * Math.PI; while (a >= ref + 2 * Math.PI) a -= 2 * Math.PI; return a; }
function circle3(a, b, c) {
  const d = 2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]));
  if (Math.abs(d) < 1e-9) return null;
  const a2 = a[0] * a[0] + a[1] * a[1], b2 = b[0] * b[0] + b[1] * b[1], c2 = c[0] * c[0] + c[1] * c[1];
  const cx = (a2 * (b[1] - c[1]) + b2 * (c[1] - a[1]) + c2 * (a[1] - b[1])) / d;
  const cy = (a2 * (c[0] - b[0]) + b2 * (a[0] - c[0]) + c2 * (b[0] - a[0])) / d;
  return { cx, cy, r: Math.hypot(a[0] - cx, a[1] - cy) };
}
function centroid(pts) {
  let A = 0, cx = 0, cy = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i], [x2, y2] = pts[(i + 1) % pts.length];
    const k = x1 * y2 - x2 * y1; A += k; cx += (x1 + x2) * k; cy += (y1 + y2) * k;
  }
  if (Math.abs(A) < 1e-6) return null;
  return [cx / (3 * A), cy / (3 * A)];
}

// ---------------------------------------------------------------------------
//  Géométrie des annotations (calques visibles)
// ---------------------------------------------------------------------------
export function annotGeometry(objs, w, h) {
  const geo = new Geo();
  const poly = (pts, closed, mid = true) => {
    const n = pts.length; if (n < 2) return;
    const last = closed ? n : n - 1;
    for (let i = 0; i < last; i++) { const p = pts[i], q = pts[(i + 1) % n]; geo.addSeg(p[0], p[1], q[0], q[1], F_START | F_END | (mid ? F_MID : 0)); }
    if (closed && n >= 3) { const g = centroid(pts); if (g) geo.gce.push(g); }
  };
  for (const o of objs) {
    switch (o.type) {
      case 'line': poly([[o.x1, o.y1], [o.x2, o.y2]], false); break;
      case 'polyline': poly(o.points, false); break;
      case 'polygon': poly(o.points, true); break;
      case 'measure': poly(o.points, o.kind !== 'distance' && o.points.length > 2); break;
      case 'rect': case 'redact': poly([[o.x, o.y], [o.x + o.w, o.y], [o.x + o.w, o.y + o.h], [o.x, o.y + o.h]], true); break;
      case 'ellipse': {
        const cx = o.x + o.w / 2, cy = o.y + o.h / 2, rx = o.w / 2, ry = o.h / 2;
        if (Math.abs(rx - ry) < Math.max(0.5, rx * 0.01)) geo.addArc(cx, cy, (rx + ry) / 2, 0, 2 * Math.PI);
        else {
          // ellipse : centre, quadrants et contour approché
          const n = 64, pts = [];
          for (let k = 0; k < n; k++) { const t = k / n * 2 * Math.PI; pts.push([cx + rx * Math.cos(t), cy + ry * Math.sin(t)]); }
          for (let k = 0; k < n; k++) { const p = pts[k], q = pts[(k + 1) % n]; geo.addSeg(p[0], p[1], q[0], q[1], 0); }
          geo.cens.push([cx, cy]);
          geo.quads.push([cx + rx, cy], [cx, cy + ry], [cx - rx, cy], [cx, cy - ry]);
        }
        break;
      }
      case 'ink': {
        const p = o.points; if (!p || p.length < 2) break;
        for (let i = 0; i < p.length - 1; i++) geo.addSeg(p[i][0], p[i][1], p[i + 1][0], p[i + 1][1], (i === 0 ? F_START : 0) | (i === p.length - 2 ? F_END : 0));
        break;
      }
    }
  }
  return geo.index(w, h);
}

// ---------------------------------------------------------------------------
//  Recherche du meilleur point d'accroche
// ---------------------------------------------------------------------------
// geos : liste de Geo ; p : point visé ; R : rayon de capture (unités page) ; base : point précédent (perpendiculaire, tangente)
export function findSnap(geos, p, R, modes, base) {
  const [x, y] = p;
  let best = null;
  const offer = (mode, px, py, score) => {
    if (!Number.isFinite(px) || !Number.isFinite(py)) return;
    if (!best || score < best.score) best = { mode, x: px, y: py, score };
  };
  const segs = [], arcs = [];
  for (const g of geos) {
    if (!g) continue;
    const n = g.near(x, y, R);
    for (const i of n.segs) {
      const k = i * 4, s = g.seg;
      const x1 = s[k], y1 = s[k + 1], x2 = s[k + 2], y2 = s[k + 3], f = g.fl[i];
      const pr = project(x, y, x1, y1, x2, y2);
      if (pr.d > R) continue;
      segs.push({ x1, y1, x2, y2, f, d: pr.d, px: pr.x, py: pr.y });
    }
    for (const j of n.arcs) {
      const a = g.arcs[j];
      const da = Math.hypot(x - a.cx, y - a.cy);
      const onCurve = a.r > 0.01 && Math.abs(da - a.r) <= R && inArc(a, Math.atan2(y - a.cy, x - a.cx));
      arcs.push({ a, d: onCurve ? Math.abs(da - a.r) : Infinity, dc: da });
    }
    if (modes.gce) for (const j of n.gce) { const q = g.gce[j]; const d = Math.hypot(q[0] - x, q[1] - y); if (d <= R) offer('gce', q[0], q[1], d); }
    if (modes.qua && g.quads) for (const q of g.quads) { const d = Math.hypot(q[0] - x, q[1] - y); if (d <= R) offer('qua', q[0], q[1], d); }
    if (modes.cen) for (const q of g.cens) { const d = Math.hypot(q[0] - x, q[1] - y); if (d <= R) offer('cen', q[0], q[1], d); }
  }
  // points « précis » : le plus proche du curseur l'emporte
  for (const s of segs) {
    if (modes.end) {
      if (s.f & F_START) { const d = Math.hypot(s.x1 - x, s.y1 - y); if (d <= R) offer('end', s.x1, s.y1, d); }
      if (s.f & F_END) { const d = Math.hypot(s.x2 - x, s.y2 - y); if (d <= R) offer('end', s.x2, s.y2, d); }
    }
    if (modes.mid && (s.f & F_MID)) { const mx = (s.x1 + s.x2) / 2, my = (s.y1 + s.y2) / 2, d = Math.hypot(mx - x, my - y); if (d <= R) offer('mid', mx, my, d); }
  }
  for (const { a, d, dc } of arcs) {
    if (modes.end && a.a1 - a.a0 < 2 * Math.PI - 1e-6 && a.r > 0.01) {
      for (const t of [a.a0, a.a1]) { const ex = a.cx + a.r * Math.cos(t), ey = a.cy + a.r * Math.sin(t), de = Math.hypot(ex - x, ey - y); if (de <= R) offer('end', ex, ey, de); }
    }
    if (modes.cen) {
      if (dc <= R) offer('cen', a.cx, a.cy, dc);
    }
    if (modes.qua && a.r > 0.01) for (let k = 0; k < 4; k++) {
      const t = k * Math.PI / 2; if (!inArc(a, t)) continue;
      const qx = a.cx + a.r * Math.cos(t), qy = a.cy + a.r * Math.sin(t), dq = Math.hypot(qx - x, qy - y);
      if (dq <= R) offer('qua', qx, qy, dq);
    }
  }
  if (modes.int) {
    // intersections entre les objets proches (limité aux plus proches pour rester fluide)
    const S = segs.sort((a, b) => a.d - b.d).slice(0, 60);
    for (let i = 0; i < S.length; i++) {
      for (let j = i + 1; j < S.length; j++) {
        const q = segInter(S[i], S[j]); if (!q) continue;
        const d = Math.hypot(q[0] - x, q[1] - y); if (d <= R) offer('int', q[0], q[1], d);
      }
      for (const { a, d: dArc } of arcs) {
        if (dArc === Infinity) continue;
        for (const q of segArcInter(S[i], a)) { const d = Math.hypot(q[0] - x, q[1] - y); if (d <= R) offer('int', q[0], q[1], d); }
      }
    }
    const A = arcs.filter(a => a.d !== Infinity);
    for (let i = 0; i < A.length; i++) for (let j = i + 1; j < A.length; j++) {
      for (const q of arcArcInter(A[i].a, A[j].a)) { const d = Math.hypot(q[0] - x, q[1] - y); if (d <= R) offer('int', q[0], q[1], d); }
    }
  }
  if (best) return best;
  // accroches « sur l'objet » : perpendiculaire, tangente (depuis le point précédent), proche
  if (base && modes.per) {
    for (const s of segs) {
      const f = project(base[0], base[1], s.x1, s.y1, s.x2, s.y2, true);
      if (f.t < -1e-6 || f.t > 1 + 1e-6) continue;
      if (Math.hypot(f.x - base[0], f.y - base[1]) < 1e-6) continue;
      offer('per', f.x, f.y, R + s.d);
    }
    for (const { a, d } of arcs) {
      if (d === Infinity) continue;
      const t = Math.atan2(base[1] - a.cy, base[0] - a.cx);
      for (const tt of [t, t + Math.PI]) if (inArc(a, tt)) { const px = a.cx + a.r * Math.cos(tt), py = a.cy + a.r * Math.sin(tt); offer('per', px, py, R + Math.hypot(px - x, py - y) * 0.5); }
    }
  }
  if (base && modes.tan) {
    for (const { a, d } of arcs) {
      if (d === Infinity) continue;
      const dx = base[0] - a.cx, dy = base[1] - a.cy, L = Math.hypot(dx, dy);
      if (L <= a.r) continue;
      const t0 = Math.atan2(dy, dx), dt = Math.acos(a.r / L);
      for (const tt of [t0 + dt, t0 - dt]) if (inArc(a, tt)) { const px = a.cx + a.r * Math.cos(tt), py = a.cy + a.r * Math.sin(tt); offer('tan', px, py, R * 0.9 + Math.hypot(px - x, py - y) * 0.5); }
    }
  }
  if (best) return best;
  // en survolant un cercle ou un arc (sans viser un point précis) : son centre, comme AutoCAD
  if (modes.cen) for (const { a, d } of arcs) if (d !== Infinity && a.r > 0.01) offer('cen', a.cx, a.cy, d);
  if (best) return best;
  if (modes.nea) {
    for (const s of segs) offer('nea', s.px, s.py, 2 * R + s.d);
    for (const { a, d } of arcs) if (d !== Infinity) { const t = Math.atan2(y - a.cy, x - a.cx); offer('nea', a.cx + a.r * Math.cos(t), a.cy + a.r * Math.sin(t), 2 * R + d); }
  }
  return best;
}

function project(x, y, x1, y1, x2, y2, infinite = false) {
  const dx = x2 - x1, dy = y2 - y1, L = dx * dx + dy * dy;
  let t = L ? ((x - x1) * dx + (y - y1) * dy) / L : 0;
  const tt = infinite ? t : Math.max(0, Math.min(1, t));
  const px = x1 + dx * tt, py = y1 + dy * tt;
  return { x: px, y: py, t, d: Math.hypot(x - px, y - py) };
}
function segInter(a, b) {
  const r1 = a.x2 - a.x1, s1 = a.y2 - a.y1, r2 = b.x2 - b.x1, s2 = b.y2 - b.y1;
  const den = r1 * s2 - s1 * r2;
  if (Math.abs(den) < 1e-9 * (Math.hypot(r1, s1) * Math.hypot(r2, s2) + 1e-12)) return null;
  const t = ((b.x1 - a.x1) * s2 - (b.y1 - a.y1) * r2) / den, u = ((b.x1 - a.x1) * s1 - (b.y1 - a.y1) * r1) / den;
  const e = 1e-6;
  if (t < -e || t > 1 + e || u < -e || u > 1 + e) return null;
  return [a.x1 + r1 * t, a.y1 + s1 * t];
}
function inArc(a, t) {
  if (a.a1 - a.a0 >= 2 * Math.PI - 1e-6) return true;
  return norm2(t, a.a0) <= a.a1 + 1e-6;
}
function segArcInter(s, a) {
  if (a.r <= 0.01) return [];
  const dx = s.x2 - s.x1, dy = s.y2 - s.y1, fx = s.x1 - a.cx, fy = s.y1 - a.cy;
  const A = dx * dx + dy * dy, B = 2 * (fx * dx + fy * dy), C = fx * fx + fy * fy - a.r * a.r;
  const D = B * B - 4 * A * C; if (D < 0 || !A) return [];
  const out = [];
  for (const t of [(-B - Math.sqrt(D)) / (2 * A), (-B + Math.sqrt(D)) / (2 * A)]) {
    if (t < -1e-6 || t > 1 + 1e-6) continue;
    const px = s.x1 + dx * t, py = s.y1 + dy * t;
    if (inArc(a, Math.atan2(py - a.cy, px - a.cx))) out.push([px, py]);
  }
  return out;
}
function arcArcInter(a, b) {
  if (a.r <= 0.01 || b.r <= 0.01) return [];
  const dx = b.cx - a.cx, dy = b.cy - a.cy, d = Math.hypot(dx, dy);
  if (d < 1e-9 || d > a.r + b.r || d < Math.abs(a.r - b.r)) return [];
  const l = (a.r * a.r - b.r * b.r + d * d) / (2 * d), hh = Math.sqrt(Math.max(0, a.r * a.r - l * l));
  const mx = a.cx + dx * l / d, my = a.cy + dy * l / d;
  return [[mx + hh * dy / d, my - hh * dx / d], [mx - hh * dy / d, my + hh * dx / d]]
    .filter(([px, py]) => inArc(a, Math.atan2(py - a.cy, px - a.cx)) && inArc(b, Math.atan2(py - b.cy, px - b.cx)));
}

// ---------------------------------------------------------------------------
//  Repère visuel (symboles AutoCAD), en coordonnées page ; s = taille d'un pixel écran
// ---------------------------------------------------------------------------
export function markerSvg(m, s, withLabel = true) {
  const r = 7 * s, x = m.x, y = m.y;
  let d; // tracé du symbole
  switch (m.mode) {
    case 'end': d = `M${x - r} ${y - r}h${2 * r}v${2 * r}h${-2 * r}Z`; break;
    case 'mid': d = `M${x} ${y - r * 1.1}L${x + r * 1.1} ${y + r * 0.8}L${x - r * 1.1} ${y + r * 0.8}Z`; break;
    case 'cen': d = circ(x, y, r); break;
    case 'gce': d = circ(x, y, r) + `M${x - r * .6} ${y}h${r * 1.2}M${x} ${y - r * .6}v${r * 1.2}`; break;
    case 'qua': d = `M${x} ${y - r}L${x + r} ${y}L${x} ${y + r}L${x - r} ${y}Z`; break;
    case 'int': d = `M${x - r} ${y - r}L${x + r} ${y + r}M${x + r} ${y - r}L${x - r} ${y + r}`; break;
    case 'per': d = `M${x - r} ${y - r}V${y + r}H${x + r}M${x - r} ${y}H${x}V${y + r}`; break;
    case 'tan': d = circ(x, y + r * .2, r * .75) + `M${x - r} ${y - r * .55}H${x + r}`; break;
    default: d = `M${x - r} ${y - r}H${x + r}L${x - r} ${y + r}H${x + r}Z`; // proche : sablier
  }
  const label = withLabel ? SNAP_LABEL[m.mode] || '' : '';
  const fs = 11 * s;
  // symbole orange cerclé de blanc : lisible sur un plan blanc comme sur une zone sombre
  return `<g class="snap-mark" pointer-events="none" fill="none" stroke-linejoin="round" stroke-linecap="round">` +
    `<path d="${d}" stroke="#fff" stroke-width="${4.5 * s}"/><path d="${d}" stroke="#ef7d00" stroke-width="${2.2 * s}"/>` +
    `<circle cx="${x}" cy="${y}" r="${1.6 * s}" fill="#ef7d00" stroke="none"/>` +
    (label ? `<text x="${x + r + 4 * s}" y="${y + r + fs}" font-size="${fs}" font-family="-apple-system,Segoe UI,Arial,sans-serif" fill="#7a3d00" stroke="#fff" stroke-width="${3 * s}" paint-order="stroke">${label}</text>` : '') + '</g>';
}
const circ = (x, y, r) => `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`;
