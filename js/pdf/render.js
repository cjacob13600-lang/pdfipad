// Rendu SVG des annotations (affichage et miniatures).
import * as M from './model.js';

const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const n2 = v => Math.round(v * 100) / 100;

function strokeAttrs(o, width = o.width) {
  const da = M.dashArray(o.dash, width);
  return `stroke="${o.color || '#000'}" stroke-width="${n2(width)}" stroke-linecap="round" stroke-linejoin="round"${da ? ` stroke-dasharray="${da.map(n2).join(' ')}"` : ''}`;
}
const op = o => (o.opacity != null && o.opacity < 1 ? ` opacity="${o.opacity}"` : '');
const rotAttr = o => (o.rot ? ` transform="rotate(${o.rot} ${n2(o.x + o.w / 2)} ${n2(o.y + o.h / 2)})"` : '');

// ctx : { assetUrl(id), scaleFor() }
export function objSvg(o, ctx) {
  switch (o.type) {
    case 'ink': {
      if (o.hl) return `<path d="${M.inkPath(o.points, o.width)}" fill="none" stroke="${o.color}" stroke-width="${n2(o.width)}" stroke-linecap="butt" stroke-linejoin="round" opacity="${o.opacity ?? .4}" style="mix-blend-mode:multiply"/>`;
      if (o.pressure) return `<path d="${M.pressureOutline(o.points, o.width)}" fill="${o.color}"${op(o)}/>`;
      return `<path d="${M.inkPath(o.points, o.width)}" fill="none" ${strokeAttrs({ ...o, dash: null })}${op(o)}/>`;
    }
    case 'line': {
      let s = `<line x1="${n2(o.x1)}" y1="${n2(o.y1)}" x2="${n2(o.x2)}" y2="${n2(o.y2)}" ${strokeAttrs(o)}/>`;
      if (o.endArrow && o.endArrow !== 'none') s += head(o.x1, o.y1, o.x2, o.y2, o, o.endArrow);
      if (o.startArrow && o.startArrow !== 'none') s += head(o.x2, o.y2, o.x1, o.y1, o, o.startArrow);
      return `<g${op(o)}>${s}</g>`;
    }
    case 'rect': case 'ellipse': {
      const fill = o.fill ? `fill="${o.fill}" fill-opacity="${o.fillOpacity ?? 1}"` : 'fill="none"';
      let d;
      if (o.cloud) d = M.cloudPath(o.type === 'rect' ? M.rectPts(o) : ellipsePts(o), Math.max(6, o.width * 4));
      else if (o.type === 'rect') d = `M${n2(o.x)} ${n2(o.y)}h${n2(o.w)}v${n2(o.h)}h${n2(-o.w)}Z`;
      else d = M.ellipsePath(o.x, o.y, o.w, o.h);
      return `<path d="${d}" ${fill} ${strokeAttrs(o)}${op(o)}${rotAttr(o)}/>`;
    }
    case 'polygon': case 'polyline': {
      const closed = o.type === 'polygon';
      const d = closed && o.cloud ? M.cloudPath(o.points, Math.max(6, o.width * 4)) : M.polyPath(o.points, closed);
      const fill = closed && o.fill ? `fill="${o.fill}" fill-opacity="${o.fillOpacity ?? 1}"` : 'fill="none"';
      let s = `<path d="${d}" ${fill} ${strokeAttrs(o)}/>`;
      if (!closed && o.points.length > 1) {
        const p = o.points, n = p.length;
        if (o.endArrow && o.endArrow !== 'none') s += head(p[n - 2][0], p[n - 2][1], p[n - 1][0], p[n - 1][1], o, o.endArrow);
        if (o.startArrow && o.startArrow !== 'none') s += head(p[1][0], p[1][1], p[0][0], p[0][1], o, o.startArrow);
      }
      return `<g${op(o)}>${s}</g>`;
    }
    case 'markup': {
      if (o.kind === 'highlight') return `<g fill="${o.color}" opacity="${o.opacity ?? .45}" style="mix-blend-mode:multiply">${o.rects.map(r => `<rect x="${n2(r[0])}" y="${n2(r[1])}" width="${n2(r[2])}" height="${n2(r[3])}"/>`).join('')}</g>`;
      const sw = Math.max(0.8, Math.min(...o.rects.map(r => r[3])) * 0.08);
      return `<g fill="none" stroke="${o.color}" stroke-width="${n2(sw)}"${op(o)}>${o.rects.map(r => {
        if (o.kind === 'underline') return `<line x1="${n2(r[0])}" y1="${n2(r[1] + r[3] - sw)}" x2="${n2(r[0] + r[2])}" y2="${n2(r[1] + r[3] - sw)}"/>`;
        if (o.kind === 'strike') return `<line x1="${n2(r[0])}" y1="${n2(r[1] + r[3] * .55)}" x2="${n2(r[0] + r[2])}" y2="${n2(r[1] + r[3] * .55)}"/>`;
        return `<path d="${M.squigglePath(r[0], r[1] + r[3] - sw * 2, r[2], sw * 1.6)}"/>`;
      }).join('')}</g>`;
    }
    case 'text': case 'callout': return textSvg(o, ctx);
    case 'note': {
      const s = o.w;
      return `<g${rotAttr(o)}><rect x="${n2(o.x)}" y="${n2(o.y)}" width="${s}" height="${s}" rx="3" fill="${o.color || '#fdd835'}" stroke="rgba(0,0,0,.35)" stroke-width=".6"/>
        <path d="M${n2(o.x + s * .22)} ${n2(o.y + s * .32)}h${n2(s * .56)}M${n2(o.x + s * .22)} ${n2(o.y + s * .5)}h${n2(s * .56)}M${n2(o.x + s * .22)} ${n2(o.y + s * .68)}h${n2(s * .36)}" stroke="rgba(0,0,0,.55)" stroke-width="1.2" stroke-linecap="round"/></g>`;
    }
    case 'stamp': return stampSvg(o);
    case 'image': {
      const url = ctx && ctx.assetUrl ? ctx.assetUrl(o.asset) : '';
      return `<image href="${url}" x="${n2(o.x)}" y="${n2(o.y)}" width="${n2(o.w)}" height="${n2(o.h)}" preserveAspectRatio="none"${op(o)}${rotAttr(o)}/>`;
    }
    case 'measure': return measureSvg(o, ctx);
    case 'redact': return `<rect x="${n2(o.x)}" y="${n2(o.y)}" width="${n2(o.w)}" height="${n2(o.h)}" fill="#000"/>`;
    case 'link': return `<rect class="an-link" x="${n2(o.x)}" y="${n2(o.y)}" width="${n2(o.w)}" height="${n2(o.h)}" fill="rgba(30,90,216,.10)" stroke="#1e5ad8" stroke-width=".8" stroke-dasharray="3 2"/>`;
    case 'mark': return `<path d="${markPath(o)}" fill="none" stroke="${o.color}" stroke-width="${n2(o.width || 2)}" stroke-linecap="round" stroke-linejoin="round"${op(o)}${rotAttr(o)}/>`;
    case 'sound': {
      const s = o.w, x = o.x, y = o.y;
      return `<g><rect x="${n2(x)}" y="${n2(y)}" width="${s}" height="${s}" rx="4" fill="#1e5ad8"/>
        <path d="M${n2(x + s * .22)} ${n2(y + s * .4)}h${n2(s * .14)}l${n2(s * .18)} ${n2(-s * .15)}v${n2(s * .5)}l${n2(-s * .18)} ${n2(-s * .15)}h${n2(-s * .14)}z" fill="#fff"/>
        <path d="M${n2(x + s * .66)} ${n2(y + s * .36)}q${n2(s * .1)} ${n2(s * .14)} 0 ${n2(s * .28)}M${n2(x + s * .74)} ${n2(y + s * .28)}q${n2(s * .18)} ${n2(s * .22)} 0 ${n2(s * .44)}" stroke="#fff" stroke-width="1.2" fill="none" stroke-linecap="round"/></g>`;
    }
  }
  return '';
}

export function markPath(o) {
  const { x, y, w, h } = o;
  return o.kind === 'cross'
    ? `M${n2(x + w * .15)} ${n2(y + h * .15)}L${n2(x + w * .85)} ${n2(y + h * .85)}M${n2(x + w * .85)} ${n2(y + h * .15)}L${n2(x + w * .15)} ${n2(y + h * .85)}`
    : `M${n2(x + w * .1)} ${n2(y + h * .55)}L${n2(x + w * .4)} ${n2(y + h * .85)}L${n2(x + w * .9)} ${n2(y + h * .15)}`;
}
function ellipsePts(o) {
  const out = [], n = 24;
  for (let i = 0; i < n; i++) { const a = i / n * Math.PI * 2; out.push([o.x + o.w / 2 + Math.cos(a) * o.w / 2, o.y + o.h / 2 + Math.sin(a) * o.h / 2]); }
  return out;
}
function head(x1, y1, x2, y2, o, style) {
  const a = M.arrowHead(x1, y1, x2, y2, o.width, style);
  return a.fill ? `<path d="${a.d}" fill="${o.color}" stroke="${o.color}" stroke-width="${n2(o.width)}" stroke-linejoin="round"/>`
    : `<path d="${a.d}" fill="none" stroke="${o.color}" stroke-width="${n2(o.width)}" stroke-linecap="round" stroke-linejoin="round"/>`;
}

export function textSvg(o, ctx, { hideText = false } = {}) {
  const { lines, lh, h } = M.textMetrics(o);
  const bh = Math.max(o.h, h);
  let s = '';
  if (o.type === 'callout') {
    const [ax, ay] = M.calloutAnchor({ ...o, h: bh });
    s += `<line x1="${n2(ax)}" y1="${n2(ay)}" x2="${n2(o.ax)}" y2="${n2(o.ay)}" stroke="${o.border || o.color}" stroke-width="${n2(o.borderWidth || 1)}"/>`;
    s += head(ax, ay, o.ax, o.ay, { color: o.border || o.color, width: o.borderWidth || 1 }, 'closed');
  }
  const bw = o.borderWidth ?? 0;
  if (o.fill || (o.border && bw)) s += `<rect x="${n2(o.x)}" y="${n2(o.y)}" width="${n2(o.w)}" height="${n2(bh)}" fill="${o.fill || 'none'}" ${o.border && bw ? `stroke="${o.border}" stroke-width="${n2(bw)}"` : ''}${rotAttr({ ...o, h: bh })}/>`;
  if (!hideText) {
    const anchor = o.align === 'center' ? 'middle' : o.align === 'right' ? 'end' : 'start';
    const tx = o.align === 'center' ? o.x + o.w / 2 : o.align === 'right' ? o.x + o.w - M.TEXT_PAD : o.x + M.TEXT_PAD;
    const deco = [o.underline && 'underline', o.strike && 'line-through'].filter(Boolean).join(' ');
    const fam = (M.FONTS[o.font] || M.FONTS.sans).css.replace(/"/g, "'");
    s += `<text x="${n2(tx)}" font-family="${fam}" font-size="${n2(o.size)}" fill="${o.color}" text-anchor="${anchor}"${o.bold ? ' font-weight="bold"' : ''}${o.italic ? ' font-style="italic"' : ''}${deco ? ` text-decoration="${deco}"` : ''} style="white-space:pre"${rotAttr({ ...o, h: bh })}>`;
    lines.forEach((l, i) => { s += `<tspan x="${n2(tx)}" y="${n2(o.y + M.TEXT_PAD + lh * i + o.size * 0.93)}">${esc(l) || ' '}</tspan>`; });
    s += '</text>';
  }
  return `<g${op(o)}>${s}</g>`;
}

export function stampSvg(o) {
  const lines = M.stampLines(o), fs = M.stampFontSizes(o);
  const bw = Math.max(1.2, o.h * 0.045);
  const r = o.shape === 'rect' ? 0 : Math.min(o.h * .22, 10);
  const cx = o.x + o.w / 2;
  let t = '';
  if (lines.length > 1) {
    t += `<text x="${n2(cx)}" y="${n2(o.y + o.h * .5)}" font-size="${n2(fs.main)}" text-anchor="middle" font-weight="bold" fill="${o.color}" font-family="Arial, Helvetica, sans-serif"${o.italic ? ' font-style="italic"' : ''}>${esc(lines[0])}</text>`;
    t += `<text x="${n2(cx)}" y="${n2(o.y + o.h * .82)}" font-size="${n2(fs.sub)}" text-anchor="middle" fill="${o.color}" font-family="Arial, Helvetica, sans-serif">${esc(lines[1])}</text>`;
  } else t += `<text x="${n2(cx)}" y="${n2(o.y + o.h / 2 + fs.main * .36)}" font-size="${n2(fs.main)}" text-anchor="middle" font-weight="bold" fill="${o.color}" font-family="Arial, Helvetica, sans-serif"${o.italic ? ' font-style="italic"' : ''}>${esc(lines[0])}</text>`;
  const frame = o.shape === 'none' ? '' : `<rect x="${n2(o.x + bw / 2)}" y="${n2(o.y + bw / 2)}" width="${n2(o.w - bw)}" height="${n2(o.h - bw)}" rx="${n2(r)}" fill="${o.fill || 'none'}" ${o.fill ? `fill-opacity="${o.fillOpacity ?? .12}"` : ''} stroke="${o.color}" stroke-width="${n2(bw)}"/>`;
  return `<g opacity="${o.opacity ?? .9}"${rotAttr(o)}>${frame}${t}</g>`;
}

function measureSvg(o, ctx) {
  const scale = ctx && ctx.scaleFor ? ctx.scaleFor() : null;
  const p = o.points, closed = o.kind !== 'distance';
  const sw = o.width || 1.2;
  let s = '';
  if (o.kind === 'area' && p.length > 2) s += `<path d="${M.polyPath(p, true)}" fill="${o.color}" fill-opacity=".14" stroke="none"/>`;
  s += `<path d="${M.polyPath(p, closed && p.length > 2)}" fill="none" ${strokeAttrs({ ...o, width: sw })}/>`;
  // repères aux sommets
  const tick = 4 + sw;
  if (o.kind === 'distance') {
    for (const i of [0, p.length - 1]) {
      const a = p[i], b = p[i === 0 ? 1 : p.length - 2] || a;
      const ang = Math.atan2(b[1] - a[1], b[0] - a[0]) + Math.PI / 2;
      s += `<line x1="${n2(a[0] - Math.cos(ang) * tick)}" y1="${n2(a[1] - Math.sin(ang) * tick)}" x2="${n2(a[0] + Math.cos(ang) * tick)}" y2="${n2(a[1] + Math.sin(ang) * tick)}" stroke="${o.color}" stroke-width="${n2(sw)}"/>`;
    }
  } else for (const q of p) s += `<circle cx="${n2(q[0])}" cy="${n2(q[1])}" r="${n2(sw * 1.4)}" fill="${o.color}"/>`;
  if (p.length > 1) {
    const label = M.measureText(o, scale);
    const [lx, ly] = M.measureLabelPos(o);
    const fsz = o.size || 10;
    const w = label.length * fsz * 0.56 + 8;
    s += `<rect x="${n2(lx - w / 2)}" y="${n2(ly - fsz * .75 - 3)}" width="${n2(w)}" height="${n2(fsz * 1.5)}" rx="3" fill="#fff" fill-opacity=".9" stroke="${o.color}" stroke-width=".6"/>`;
    s += `<text x="${n2(lx)}" y="${n2(ly + fsz * .3)}" font-size="${fsz}" text-anchor="middle" fill="${o.color}" font-family="Arial, Helvetica, sans-serif" font-weight="bold">${esc(label)}</text>`;
  }
  return `<g${op(o)}>${s}</g>`;
}

// Rendu complet d'une page : calques visibles dans l'ordre
export function pageSvg(annots, layers, ctx, { skip } = {}) {
  let out = '';
  for (const L of layers) {
    if (!L.visible) continue;
    let g = '';
    for (const o of annots) if ((o.layer || layers[0].id) === L.id && o !== skip && o.id !== skip) g += objSvg(o, ctx);
    if (g) out += `<g data-layer="${L.id}">${g}</g>`;
  }
  return out;
}
