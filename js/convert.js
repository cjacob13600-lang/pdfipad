// Conversions vers PDF : images, texte, Word (texte), fusion, PDF vierge.
import { pdflib, normalizeImage, PAGE_SIZES } from './pdfcore.js';
import { loadScript } from './ui.js';

// images : tableau de Blob. mode : 'fit' (taille de l'image) | 'A4' | 'A3' | 'Lettre'
export async function imagesToPdf(images, { mode = 'A4', margin = 20, onProgress } = {}) {
  const { PDFDocument } = await pdflib();
  const pdf = await PDFDocument.create();
  let i = 0;
  for (const blob of images) {
    onProgress && onProgress(++i, images.length);
    const im = await normalizeImage(blob, { maxDim: 3500 });
    const bytes = new Uint8Array(await im.blob.arrayBuffer());
    const img = im.type === 'image/png' ? await pdf.embedPng(bytes) : await pdf.embedJpg(bytes);
    if (mode === 'fit') {
      // 1 px = 0,75 pt (96 dpi), plafonné au format A0
      let w = im.width * 0.75, h = im.height * 0.75;
      const k = Math.min(1, 3370 / Math.max(w, h));
      w *= k; h *= k;
      const page = pdf.addPage([w, h]);
      page.drawImage(img, { x: 0, y: 0, width: w, height: h });
    } else {
      let [pw, ph] = PAGE_SIZES[mode] || PAGE_SIZES.A4;
      if (im.width > im.height) [pw, ph] = [ph, pw];
      const page = pdf.addPage([pw, ph]);
      const k = Math.min((pw - 2 * margin) / im.width, (ph - 2 * margin) / im.height);
      const w = im.width * k, h = im.height * k;
      page.drawImage(img, { x: (pw - w) / 2, y: (ph - h) / 2, width: w, height: h });
    }
  }
  pdf.setProducer('PDFipad'); pdf.setCreator('PDFipad');
  return new Blob([await pdf.save()], { type: 'application/pdf' });
}

export async function mergePdfs(blobs) {
  const { PDFDocument } = await pdflib();
  const out = await PDFDocument.create();
  for (const b of blobs) {
    const src = await PDFDocument.load(await b.arrayBuffer(), { ignoreEncryption: true });
    const pages = await out.copyPages(src, src.getPageIndices());
    pages.forEach(p => out.addPage(p));
  }
  return new Blob([await out.save()], { type: 'application/pdf' });
}

export async function blankPdf(size = 'A4', count = 1, landscape = false) {
  const { PDFDocument } = await pdflib();
  const pdf = await PDFDocument.create();
  let [w, h] = PAGE_SIZES[size] || PAGE_SIZES.A4;
  if (landscape) [w, h] = [h, w];
  for (let i = 0; i < count; i++) pdf.addPage([w, h]);
  return new Blob([await pdf.save()], { type: 'application/pdf' });
}

// Remplace les caractères non encodables en WinAnsi (polices standard PDF)
export function sanitizeWinAnsi(font, text) {
  let out = '';
  for (const ch of text) {
    try { font.encodeText(ch); out += ch; }
    catch {
      const map = { '’': "'", '‘': "'", '“': '"', '”': '"', '–': '-', '—': '-', '…': '...', '→': '->', '←': '<-', '≤': '<=', '≥': '>=', '≈': '~', '×': 'x', '\t': '    ' };
      out += map[ch] ?? '?';
    }
  }
  return out;
}

export function wrapText(font, text, size, maxWidth) {
  const lines = [];
  for (const para of String(text).split(/\r?\n/)) {
    if (!para) { lines.push(''); continue; }
    const words = para.split(/(\s+)/);
    let cur = '';
    for (const w of words) {
      const test = cur + w;
      if (font.widthOfTextAtSize(test, size) <= maxWidth || !cur) {
        if (font.widthOfTextAtSize(test, size) > maxWidth && !cur) {
          // mot trop long : coupe au caractère
          let part = '';
          for (const ch of w) {
            if (font.widthOfTextAtSize(part + ch, size) > maxWidth && part) { lines.push(part); part = ''; }
            part += ch;
          }
          cur = part;
        } else cur = test;
      } else { lines.push(cur.trimEnd()); cur = w.trimStart(); }
    }
    lines.push(cur.trimEnd());
  }
  return lines;
}

export async function textToPdf(text, { size = 11, mono = false, title } = {}) {
  const { PDFDocument, StandardFonts, rgb } = await pdflib();
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(mono ? StandardFonts.Courier : StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const [pw, ph] = PAGE_SIZES.A4, m = 56, lh = size * 1.4;
  let page = pdf.addPage([pw, ph]), y = ph - m;
  if (title) {
    page.drawText(sanitizeWinAnsi(bold, title), { x: m, y: y - 16, size: 16, font: bold, color: rgb(0, 0, 0) });
    y -= 40;
  }
  for (const line of wrapText(font, sanitizeWinAnsi(font, text), size, pw - 2 * m)) {
    if (y - lh < m) { page = pdf.addPage([pw, ph]); y = ph - m; }
    page.drawText(line, { x: m, y: y - size, size, font, color: rgb(0.08, 0.08, 0.1) });
    y -= lh;
  }
  return new Blob([await pdf.save()], { type: 'application/pdf' });
}

// Word (.docx) -> PDF : conserve titres, paragraphes, listes et gras (mise en page simplifiée)
export async function docxToPdf(blob) {
  await loadScript('vendor/mammoth.browser.min.js');
  const { value: html } = await window.mammoth.convertToHtml({ arrayBuffer: await blob.arrayBuffer() });
  const { PDFDocument, StandardFonts, rgb } = await pdflib();
  const pdf = await PDFDocument.create();
  const fonts = {
    r: await pdf.embedFont(StandardFonts.Helvetica), b: await pdf.embedFont(StandardFonts.HelveticaBold),
  };
  const [pw, ph] = PAGE_SIZES.A4, m = 60;
  let page = pdf.addPage([pw, ph]), y = ph - m;
  const doc = new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html');
  const blocks = doc.body.firstElementChild.children;
  const put = (text, { size = 11, bold = false, indent = 0, gap = 6 } = {}) => {
    const font = bold ? fonts.b : fonts.r;
    const lines = wrapText(font, sanitizeWinAnsi(font, text), size, pw - 2 * m - indent);
    const lh = size * 1.35;
    for (const l of lines) {
      if (y - lh < m) { page = pdf.addPage([pw, ph]); y = ph - m; }
      page.drawText(l, { x: m + indent, y: y - size, size, font, color: rgb(0.07, 0.07, 0.09) });
      y -= lh;
    }
    y -= gap;
  };
  for (const el of blocks) {
    const tag = el.tagName.toLowerCase();
    if (/^h[1-6]$/.test(tag)) put(el.textContent, { size: [0, 20, 16, 14, 12.5, 12, 11][+tag[1]], bold: true, gap: 8 });
    else if (tag === 'ul' || tag === 'ol') {
      [...el.children].forEach((li, i) => put((tag === 'ol' ? `${i + 1}. ` : '• ') + li.textContent, { indent: 14, gap: 2 }));
      y -= 4;
    } else if (tag === 'table') {
      for (const tr of el.querySelectorAll('tr')) put([...tr.children].map(td => td.textContent.trim()).join('  |  '), { size: 9.5, gap: 2 });
      y -= 6;
    } else {
      const allBold = el.children.length && [...el.children].every(c => c.tagName === 'STRONG');
      put(el.textContent, { bold: allBold });
    }
  }
  return new Blob([await pdf.save()], { type: 'application/pdf' });
}

// Excel / CSV -> PDF : un tableau par feuille, en paysage
export async function sheetToPdf(blob) {
  await loadScript('vendor/xlsx.full.min.js');
  const wb = window.XLSX.read(await blob.arrayBuffer(), { type: 'array' });
  const { PDFDocument, StandardFonts, rgb } = await pdflib();
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica), bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const [ph, pw] = PAGE_SIZES.A4, m = 36, size = 8, lh = 13;
  for (const name of wb.SheetNames) {
    const rows = window.XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: false, defval: '' });
    if (!rows.length) continue;
    const ncol = Math.max(...rows.map(r => r.length));
    const widths = Array.from({ length: ncol }, (_, c) => Math.min(160, Math.max(30, ...rows.slice(0, 200).map(r => font.widthOfTextAtSize(sanitizeWinAnsi(font, String(r[c] ?? '')), size) + 8))));
    // découpe en bandes de colonnes qui tiennent dans la largeur
    const bands = []; let start = 0;
    while (start < ncol) { let w = 0, end = start; while (end < ncol && w + widths[end] <= pw - 2 * m) { w += widths[end]; end++; } if (end === start) end++; bands.push([start, end]); start = end; }
    for (const [c0, c1] of bands) {
      let page = pdf.addPage([pw, ph]), y = ph - m;
      page.drawText(sanitizeWinAnsi(bold, name), { x: m, y: y - 12, size: 12, font: bold }); y -= 24;
      rows.forEach((r, ri) => {
        if (y - lh < m) { page = pdf.addPage([pw, ph]); y = ph - m; }
        let x = m;
        for (let c = c0; c < c1; c++) {
          let t = sanitizeWinAnsi(font, String(r[c] ?? ''));
          while (t && font.widthOfTextAtSize(t, size) > widths[c] - 6) t = t.slice(0, -1);
          page.drawRectangle({ x, y: y - lh, width: widths[c], height: lh, borderColor: rgb(.8, .8, .82), borderWidth: .4, color: ri === 0 ? rgb(.93, .94, .96) : undefined });
          page.drawText(t, { x: x + 3, y: y - lh + 4, size, font: ri === 0 ? bold : font, color: rgb(.1, .1, .12) });
          x += widths[c];
        }
        y -= lh;
      });
    }
  }
  if (!pdf.getPageCount()) pdf.addPage();
  return new Blob([await pdf.save()], { type: 'application/pdf' });
}
