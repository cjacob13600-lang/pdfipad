// Chargement de PDF.js et pdf-lib, et fonctions PDF partagées.
import { loadScript } from './ui.js';

let pdfjsP = null;
export function pdfjs() {
  if (!pdfjsP) pdfjsP = import('../vendor/pdf.min.mjs').then(m => {
    m.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdf.worker.min.mjs', import.meta.url).href;
    return m;
  });
  return pdfjsP;
}

export async function pdflib() {
  await loadScript('vendor/pdf-lib.min.js');
  return window.PDFLib;
}

export async function openPdf(data) {
  const lib = await pdfjs();
  const bytes = data instanceof Blob ? new Uint8Array(await data.arrayBuffer()) : data;
  // PDF.js transfère le tampon au worker : on lui en donne une copie.
  return lib.getDocument({ data: bytes.slice(0), isEvalSupported: false, useSystemFonts: true }).promise;
}

// Miniature de la première page (data URL JPEG)
export async function pdfThumb(blob, maxW = 240) {
  let doc, c;
  try {
    doc = await openPdf(blob);
    const page = await doc.getPage(1);
    const vp1 = page.getViewport({ scale: 1 });
    const scale = Math.min(maxW / vp1.width, (maxW * 1.4) / vp1.height) * 1.5;
    const vp = page.getViewport({ scale });
    c = document.createElement('canvas');
    c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height);
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    return c.toDataURL('image/jpeg', 0.8);
  } catch (e) {
    console.warn('Miniature PDF impossible', e);
    return null;
  } finally {
    if (doc) doc.destroy();
    if (c) { c.width = 0; c.height = 0; } // libère la mémoire (iPad)
  }
}

// Formats de page (points PDF)
export const PAGE_SIZES = {
  A4: [595.28, 841.89], A3: [841.89, 1190.55], A5: [419.53, 595.28], A2: [1190.55, 1683.78], A1: [1683.78, 2383.94], A0: [2383.94, 3370.39],
  Lettre: [612, 792], Légal: [612, 1008],
};

// Matrice de vue identique à PDF.js (PageViewport) pour une échelle 1.
// view = [x1, y1, x2, y2] (cropBox), rotation en degrés (0/90/180/270).
export function viewportTransform(view, rotation) {
  rotation = ((rotation % 360) + 360) % 360;
  const cx = (view[2] + view[0]) / 2, cy = (view[3] + view[1]) / 2;
  let A, B, C, D;
  switch (rotation) {
    case 180: A = -1; B = 0; C = 0; D = 1; break;
    case 90: A = 0; B = 1; C = 1; D = 0; break;
    case 270: A = 0; B = -1; C = -1; D = 0; break;
    default: A = 1; B = 0; C = 0; D = -1;
  }
  let ox, oy, width, height;
  if (A === 0) {
    ox = Math.abs(cy - view[1]); oy = Math.abs(cx - view[0]);
    width = Math.abs(view[3] - view[1]); height = Math.abs(view[2] - view[0]);
  } else {
    ox = Math.abs(cx - view[0]); oy = Math.abs(cy - view[1]);
    width = Math.abs(view[2] - view[0]); height = Math.abs(view[3] - view[1]);
  }
  return { transform: [A, B, C, D, ox - A * cx - C * cy, oy - B * cx - D * cy], width, height };
}
export function invert(m) {
  const [a, b, c, d, e, f] = m;
  const det = a * d - b * c;
  return [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det];
}
export function mul(m1, m2) { // m1 puis m2 (applique m1 d'abord)
  return [
    m1[0] * m2[0] + m1[1] * m2[2], m1[0] * m2[1] + m1[1] * m2[3],
    m1[2] * m2[0] + m1[3] * m2[2], m1[2] * m2[1] + m1[3] * m2[3],
    m1[4] * m2[0] + m1[5] * m2[2] + m2[4], m1[4] * m2[1] + m1[5] * m2[3] + m2[5],
  ];
}
export function apply(m, x, y) { return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]; }

// Normalise une image (tout format lisible par Safari, dont HEIC) en JPEG/PNG utilisable par pdf-lib.
export async function normalizeImage(blob, { maxDim = 3000, forcePng = false } = {}) {
  const bmp = await loadImage(blob);
  let w = bmp.width, h = bmp.height;
  const k = Math.min(1, maxDim / Math.max(w, h));
  w = Math.round(w * k); h = Math.round(h * k);
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  ctx.drawImage(bmp, 0, 0, w, h);
  if (bmp.close) bmp.close();
  const isPng = forcePng || blob.type === 'image/png' || blob.type === 'image/gif' || blob.type === 'image/webp' || blob.type === 'image/svg+xml';
  const type = isPng && hasAlpha(ctx, w, h) ? 'image/png' : 'image/jpeg';
  const out = await new Promise(r => c.toBlob(r, type, 0.9));
  return { blob: out, width: w, height: h, type, dataUrl: await blobToDataUrl(out) };
}
function hasAlpha(ctx, w, h) {
  try {
    const step = Math.max(1, Math.floor(Math.sqrt(w * h / 40000)));
    const d = ctx.getImageData(0, 0, w, h).data;
    for (let y = 0; y < h; y += step) for (let x = 0; x < w; x += step) if (d[(y * w + x) * 4 + 3] < 250) return true;
  } catch { }
  return false;
}
export async function loadImage(blob) {
  if (window.createImageBitmap && blob.type !== 'image/svg+xml') {
    try { return await createImageBitmap(blob); } catch { }
  }
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
}
export function blobToDataUrl(blob) {
  return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(blob); });
}
export function dataUrlToBytes(url) {
  const b64 = url.slice(url.indexOf(',') + 1);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
