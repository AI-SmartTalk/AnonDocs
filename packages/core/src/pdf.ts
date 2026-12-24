import { createRequire } from 'node:module';
import path from 'node:path';
import { createCanvas, GlobalFonts, loadImage, type Canvas } from '@napi-rs/canvas';
import { PDFDocument, StandardFonts, TextRenderingMode, beginText, endText, setFontAndSize, setTextMatrix, setTextRenderingMode, showText, setCharacterSqueeze } from 'pdf-lib';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { Ocr } from './ocr.js';
import { compact } from './text.js';
import { redactionRanges } from './ranges.js';
import type { Range, Rule, Warning } from './types.js';

const require = createRequire(import.meta.url);
const ROOT = path.dirname(require.resolve('pdfjs-dist/package.json'));
const FONT = 'AnonDocs Label';
let fontReady = false;
const O = pdfjs.OPS as Record<string, number>;

/** Un caractère peint sur la page, avec son cadre en points (origine en haut à gauche). */
export type Glyph = { u: string; x0: number; y0: number; x1: number; y1: number; size: number; ocr?: boolean; /** Lecture optique qui contredit le texte du fichier au même endroit. */ again?: boolean };
export type PageText = { width: number; height: number; glyphs: Glyph[]; text: string; map: number[]; ocrUsed: boolean };
export type PdfText = { pages: PageText[]; warnings: Warning[] };

export class DocumentError extends Error { constructor(readonly code: 'PDF_PASSWORD' | 'PDF_INVALID' | 'TOO_MANY_PAGES' | 'PAGE_TOO_LARGE' | 'DOCX_INVALID' | 'XLSX_INVALID' | 'EMAIL_INVALID' | 'ARCHIVE_INVALID' | 'ARCHIVE_TOO_LARGE' | 'UNSUPPORTED') { super(code); } }

type M = [number, number, number, number, number, number];
const mul = (a: M, b: M): M => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
const at = (m: M, x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
const matrix = (v: ArrayLike<number>): M => [v[0], v[1], v[2], v[3], v[4], v[5]];

export async function openPdf(bytes: Uint8Array, maxPages = 500) {
  try {
    const doc = await pdfjs.getDocument({
      data: new Uint8Array(bytes), verbosity: 0, disableFontFace: true, useSystemFonts: false, enableXfa: false, stopAtErrors: false,
      standardFontDataUrl: `${ROOT}/standard_fonts/`, cMapUrl: `${ROOT}/cmaps/`, cMapPacked: true, wasmUrl: `${ROOT}/wasm/`, iccUrl: `${ROOT}/iccs/`,
    }).promise;
    if (doc.numPages > maxPages) { await doc.loadingTask.destroy(); throw new DocumentError('TOO_MANY_PAGES'); }
    return doc;
  } catch (e) {
    if (e instanceof DocumentError) throw e;
    throw new DocumentError((e as { name?: string }).name === 'PasswordException' ? 'PDF_PASSWORD' : 'PDF_INVALID');
  }
}
type Doc = Awaited<ReturnType<typeof openPdf>>;
type Page = Awaited<ReturnType<Doc['getPage']>>;

const FILLS = new Set<number>([O.fill, O.eoFill, O.fillStroke, O.eoFillStroke, O.closeFillStroke, O.closeEOFillStroke]);
/** Rejoue les instructions de texte de la page (annotations et champs compris) pour situer chaque caractère peint. */
async function paintedGlyphs(page: Page) {
  const list = await page.getOperatorList({ annotationMode: pdfjs.AnnotationMode.ENABLE });
  const base = matrix(page.getViewport({ scale: 1 }).transform);
  const glyphs: Glyph[] = [];
  let images = 0, shapes = 0;
  type State = { ctm: M; font: string; size: number; dir: number; char: number; word: number; h: number; lead: number; rise: number };
  let s: State = { ctm: base, font: '', size: 0, dir: 1, char: 0, word: 0, h: 1, lead: 0, rise: 0 };
  const stack: State[] = [];
  let tm: M = [1, 0, 0, 1, 0, 0], x = 0, y = 0, lx = 0, ly = 0;
  const move = (dx: number, dy: number) => { x = lx += dx; y = ly += dy; };
  const fontInfo = (id: string) => { try { return page.commonObjs.get(id) as { ascent?: number; descent?: number; fontMatrix?: number[]; vertical?: boolean } | null; } catch { return null; } };
  const show = (items: unknown[]) => {
    const info = fontInfo(s.font), unit = info?.fontMatrix?.[0] ?? 0.001;
    const up = Math.min(1.3, Math.max(0.75, info?.ascent || 0.95)), down = Math.max(-0.5, Math.min(-0.2, info?.descent || -0.25));
    for (const g of items) {
      if (typeof g === 'number') { x -= (g / 1000) * s.size * s.h * s.dir; continue; }
      if (!g || typeof g !== 'object') continue;
      const { unicode = '', width = 0, isSpace } = g as { unicode?: string; width?: number; isSpace?: boolean };
      const w = width * unit * s.size;
      const m = mul(s.ctm, tm);
      const p = [at(m, x, y + s.rise + down * s.size), at(m, x + w * s.h * s.dir, y + s.rise + down * s.size), at(m, x, y + s.rise + up * s.size), at(m, x + w * s.h * s.dir, y + s.rise + up * s.size)];
      const xs = p.map((q) => q[0]), ys = p.map((q) => q[1]);
      if (unicode) glyphs.push({ u: unicode, x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys), size: Math.hypot(m[2], m[3]) * s.size });
      x += (w + s.char + (isSpace ? s.word : 0)) * s.h * s.dir;
    }
  };
  list.fnArray.forEach((fn, i) => {
    const a = list.argsArray[i] as never[] ?? [];
    switch (fn) {
      case O.save: stack.push({ ...s }); break;
      case O.restore: s = stack.pop() ?? s; break;
      case O.transform: s.ctm = mul(s.ctm, matrix(a)); break;
      case O.paintFormXObjectBegin: stack.push({ ...s }); if (a[0]) s.ctm = mul(s.ctm, matrix(a[0])); break;
      case O.paintFormXObjectEnd: s = stack.pop() ?? s; break;
      case O.beginAnnotation: { stack.push({ ...s }); s = { ...s, ctm: base }; if (a[2]) s.ctm = mul(s.ctm, matrix(a[2])); if (a[3]) s.ctm = mul(s.ctm, matrix(a[3])); break; }
      case O.endAnnotation: s = stack.pop() ?? s; break;
      case O.beginText: tm = [1, 0, 0, 1, 0, 0]; x = y = lx = ly = 0; break;
      case O.setFont: s.font = a[0]; s.size = Math.abs(a[1]); s.dir = (a[1] as number) < 0 ? -1 : 1; break;
      case O.setCharSpacing: s.char = a[0]; break;
      case O.setWordSpacing: s.word = a[0]; break;
      case O.setHScale: s.h = (a[0] as number) / 100; break;
      case O.setLeading: s.lead = -(a[0] as number); break;
      case O.setTextRise: s.rise = a[0]; break;
      case O.moveText: move(a[0], a[1]); break;
      case O.setLeadingMoveText: s.lead = a[1]; move(a[0], a[1]); break;
      case O.setTextMatrix: tm = matrix((a[0] as ArrayLike<number>)?.length !== undefined || typeof a[0] === 'object' ? a[0] : a); x = y = lx = ly = 0; break;
      case O.nextLine: move(0, s.lead); break;
      case O.showText: show(a[0]); break;
      case O.showSpacedText: show(a[0]); break;
      case O.nextLineShowText: move(0, s.lead); show(a[0]); break;
      case O.nextLineSetSpacingShowText: s.word = a[0]; s.char = a[1]; move(0, s.lead); show(a[2]); break;
      default: if (fn === O.paintImageXObject || fn === O.paintInlineImageXObject || fn === O.paintImageXObjectRepeat || fn === O.paintImageMaskXObject || fn === O.paintInlineImageXObjectGroup) images++;
      // Lettres converties en tracés : de petites formes pleines, hautes comme du texte.
      else if (fn === O.constructPath && FILLS.has((a as unknown[])[0] as number)) {
        const b = (a as unknown[])[2] as ArrayLike<number> | undefined;
        if (b && b.length >= 4) { const h = Math.abs(b[3] - b[1]) * Math.hypot(s.ctm[2], s.ctm[3]), w = Math.abs(b[2] - b[0]) * Math.hypot(s.ctm[0], s.ctm[1]); if (h > 3 && h < 60 && w > 0.5 && w < 600) shapes++; }
      }
    }
  });
  // Quelques puces ou cases ne comptent pas.
  return { glyphs, images: images || (shapes >= 8 ? 1 : 0) };
}

/** Lignes reconstruites géométriquement ; `map` relie chaque caractère du texte à son glyphe (-1 : espace ajouté). */
function layout(glyphs: Glyph[], again: boolean) {
  const seen = new Set<string>(), idx: number[] = [];
  glyphs.forEach((g, i) => { if (!g.u.trim() || !!g.again !== again) return; const k = `${g.u}|${Math.round(g.x0)}|${Math.round(g.y0)}`; if (!seen.has(k)) { seen.add(k); idx.push(i); } });
  // Le texte pivoté (hauteur du cadre incohérente) est lu dans l'ordre du flux.
  const lines: { y: number; h: number; items: number[] }[] = [];
  for (const i of idx) {
    const g = glyphs[i], mid = (g.y0 + g.y1) / 2, h = g.y1 - g.y0;
    const line = lines.findLast((l) => Math.abs(l.y - mid) < Math.min(l.h, h) * 0.4);
    if (line) line.items.push(i); else lines.push({ y: mid, h, items: [i] });
  }
  lines.sort((a, b) => a.y - b.y);
  let text = '';
  const map: number[] = [];
  const push = (s: string, g: number) => { text += s; for (let k = 0; k < s.length; k++) map.push(g); };
  for (const l of lines) {
    l.items.sort((a, b) => glyphs[a].x0 - glyphs[b].x0);
    let prev: Glyph | undefined;
    for (const i of l.items) {
      const g = glyphs[i];
      if (prev) { const gap = g.x0 - prev.x1, em = Math.max(prev.size, g.size, 1); if (gap > em * 1.6) push('\t', -1); else if (gap > em * 0.16 || (gap > em * 0.04 && i > 0 && !glyphs[i - 1].u.trim())) push(' ', -1); }
      push(g.u, i); prev = g;
    }
    push('\n', -1);
  }
  return { text, map };
}

/** Texte vertical ou pivoté : mêmes glyphes, dans l'ordre du flux. Évite de perdre une valeur que les lignes couperaient. */
function streamOrder(glyphs: Glyph[]) {
  let text = '';
  const map: number[] = [];
  let prev: Glyph | undefined;
  glyphs.forEach((g, i) => {
    if (prev && g.u.trim()) { const dx = Math.max(g.x0 - prev.x1, prev.x0 - g.x1, 0), dy = Math.max(g.y0 - prev.y1, prev.y0 - g.y1, 0), em = Math.max(prev.size, g.size, 1); if (Math.hypot(dx, dy) > em * 0.16) { text += Math.hypot(dx, dy) > em * 1.6 ? '\n' : ' '; map.push(-1); } }
    text += g.u; for (let k = 0; k < g.u.length; k++) map.push(i);
    if (g.u.trim()) prev = g;
  });
  return { text, map };
}

const MAX_SIDE = 7000;
async function raster(page: Page, dpi: number): Promise<{ canvas: Canvas; scale: number }> {
  const v1 = page.getViewport({ scale: 1 });
  const scale = Math.min(dpi / 72, MAX_SIDE / Math.max(v1.width, v1.height));
  const viewport = page.getViewport({ scale });
  const canvas = createCanvas(Math.max(1, Math.ceil(viewport.width)), Math.max(1, Math.ceil(viewport.height)));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvas: canvas as never, canvasContext: ctx as never, viewport, annotationMode: pdfjs.AnnotationMode.ENABLE }).promise;
  return { canvas, scale };
}

/**
 * Une page dessinée et ses pixels pèsent près de 20 Mo, que Node ne libère qu'en reprenant la main : sans cette pause,
 * un PDF de 30 pages dépasse 500 Mo. Le serveur qui l'appelle peut aussi répondre entre deux pages.
 */
const release = (c: Canvas) => { c.width = c.height = 1; return new Promise<void>((next) => setImmediate(next)); };

/** Faux gras : la même lettre peinte deux fois, à peine décalée, ne se lit qu'une fois (« DDuuppoonntt »). */
function withoutDoubles(glyphs: Glyph[]) {
  const seen = new Map<string, Glyph[]>();
  return glyphs.filter((g) => {
    if (!g.u.trim()) return true;
    const near = (g.x1 - g.x0) * 0.35, kx = Math.floor(g.x0 / 8), ky = Math.floor(g.y0 / 8);
    for (let a = kx - 1; a <= kx + 1; a++) for (let b = ky - 1; b <= ky + 1; b++) for (const o of seen.get(`${g.u}${a}:${b}`) ?? []) if (Math.abs(o.x0 - g.x0) < near && Math.abs(o.y0 - g.y0) < g.size * 0.15) return false;
    const k = `${g.u}${kx}:${ky}`; seen.set(k, [...(seen.get(k) ?? []), g]);
    return true;
  });
}

async function readPage(page: Page, n: number, ocr: Ocr | null, warnings: Warning[]): Promise<PageText> {
  const { width, height } = page.getViewport({ scale: 1 });
  const { glyphs: painted, images } = await paintedGlyphs(page), glyphs = withoutDoubles(painted);
  const chars = glyphs.reduce((k, g) => k + (g.u.trim() ? 1 : 0), 0);
  let ocrUsed = false;
  if (images || chars < 16) {
    if (!ocr) { if (images) warnings.push({ code: 'IMAGES_NOT_READ', where: `page ${n}` }); }
    else {
      const { canvas, scale } = await raster(page, 200);
      const words = await ocr.words(canvas.toBuffer('image/png'));
      await release(canvas);
      ocrUsed = true;
      for (const w of words.items) {
        const box = { x0: w.x0 / scale, y0: w.y0 / scale, x1: w.x1 / scale, y1: w.y1 / scale };
        const cx = (box.x0 + box.x1) / 2, cy = (box.y0 + box.y1) / 2;
        let again = false;
        if (glyphs.some((g) => !g.ocr && g.u.trim() && cx >= g.x0 - 1 && cx <= g.x1 + 1 && cy >= g.y0 && cy <= g.y1)) {
          // Un copieur a pu glisser sous l'image un texte mal lu (« Jcan Dup0rit ») : si les deux lectures diffèrent, on garde les deux.
          const under = glyphs.filter((g) => !g.ocr && g.u.trim() && (g.x0 + g.x1) / 2 >= box.x0 - 2 && (g.x0 + g.x1) / 2 <= box.x1 + 2 && (g.y0 + g.y1) / 2 >= box.y0 - 3 && (g.y0 + g.y1) / 2 <= box.y1 + 3).map((g) => g.u).join('');
          if (compact(w.text).length < 2 || compact(under).includes(compact(w.text))) continue;
          again = true;
        }
        const letters = [...w.text], step = (box.x1 - box.x0) / letters.length;
        letters.forEach((u, k) => glyphs.push({ u, x0: box.x0 + k * step, x1: box.x0 + (k + 1) * step, y0: box.y0, y1: box.y1, size: box.y1 - box.y0, ocr: true, again }));
        glyphs.push({ u: ' ', x0: box.x1, x1: box.x1, y0: box.y0, y1: box.y1, size: box.y1 - box.y0, ocr: true, again });
      }
      if (words.items.length && words.confidence < 70) warnings.push({ code: 'OCR_LOW_CONFIDENCE', where: `page ${n}` });
    }
  }
  const first = layout(glyphs, false), second = glyphs.some((g) => g.again) ? layout(glyphs, true) : null;
  return { width, height, glyphs, text: first.text + (second?.text ?? ''), map: [...first.map, ...(second?.map ?? [])], ocrUsed };
}

export async function readPdf(bytes: Uint8Array, options: { ocr?: Ocr | null; maxPages?: number } = {}): Promise<PdfText> {
  const doc = await openPdf(bytes, options.maxPages);
  const warnings: Warning[] = [], pages: PageText[] = [];
  try {
    for (let n = 1; n <= doc.numPages; n++) { const page = await doc.getPage(n); pages.push(await readPage(page, n, options.ocr ?? null, warnings)); page.cleanup(); await new Promise((next) => setImmediate(next)); }
  } finally { await doc.loadingTask.destroy(); }
  return { pages, warnings };
}

type Box = { x0: number; y0: number; x1: number; y1: number; label: string };

/** Cadres noirs d'une page : un par ligne et par passage. Un mot lu par OCR est couvert en entier. */
export function pageBoxes(p: PageText, rules: Rule[], seams: Range[] = []): { boxes: Box[]; hidden: Set<number> } {
  const boxes: Box[] = [], hidden = new Set<number>();
  for (const view of [{ text: p.text, map: p.map }, streamOrder(p.glyphs)]) {
    for (const r of [...redactionRanges(view.text, rules), ...(view.text === p.text ? seams : [])]) {
      let { start, end } = r;
      if (view.map.slice(start, end).some((g) => g >= 0 && p.glyphs[g].ocr)) { while (start > 0 && /\S/.test(view.text[start - 1])) start--; while (end < view.text.length && /\S/.test(view.text[end])) end++; }
      let box: Box | null = null;
      for (let i = start; i < end; i++) {
        const gi = view.map[i];
        if (gi === undefined || gi < 0 || hidden.has(gi)) continue;
        hidden.add(gi);
        const g = p.glyphs[gi];
        if (box && g.y0 < box.y1 && g.y1 > box.y0 && g.x0 - box.x1 < g.size * 2) { box.x0 = Math.min(box.x0, g.x0); box.x1 = Math.max(box.x1, g.x1); box.y0 = Math.min(box.y0, g.y0); box.y1 = Math.max(box.y1, g.y1); }
        else { box = { x0: g.x0, y0: g.y0, x1: g.x1, y1: g.y1, label: r.label }; boxes.push(box); }
      }
    }
  }
  // Un caractère imprimé deux fois au même endroit (faux gras) disparaît avec son double.
  p.glyphs.forEach((g, i) => { const cx = (g.x0 + g.x1) / 2, cy = (g.y0 + g.y1) / 2; if (!hidden.has(i) && boxes.some((b) => cx > b.x0 && cx < b.x1 && cy > b.y0 && cy < b.y1)) hidden.add(i); });
  return { boxes, hidden };
}

/** Longueur relue de part et d'autre d'un saut de page. */
export const SEAM = 300;
/** Passages à cheval sur deux pages (« 06 12 34 » puis « 56 78 »), rendus à chacune. */
function pageSeams(pages: PageText[], rules: Rule[]) {
  const out: Range[][] = pages.map(() => []);
  for (let i = 1; i < pages.length; i++) {
    const a = pages[i - 1].text.trimEnd(), b = pages[i].text, from = Math.max(0, a.length - SEAM), lead = b.length - b.trimStart().length, tail = a.slice(from), cut = tail.length + 1;
    for (const r of redactionRanges(`${tail}\n${b.slice(lead, lead + SEAM)}`, rules)) if (r.start < cut - 1 && r.end > cut) {
      out[i - 1].push({ start: from + r.start, end: a.length, label: r.label });
      out[i].push({ start: lead, end: lead + r.end - cut, label: r.label });
    }
  }
  return out;
}

/** Vrai si rien n'est visible à cet endroit : texte sous un cache posé par quelqu'un d'autre, blanc sur blanc ou hors page. */
function unseen(g: Glyph, px: Uint8ClampedArray, W: number, H: number, scale: number) {
  const x0 = Math.max(0, Math.floor(g.x0 * scale)), x1 = Math.min(W, Math.ceil(g.x1 * scale)), y0 = Math.max(0, Math.floor(g.y0 * scale)), y1 = Math.min(H, Math.ceil(g.y1 * scale));
  if (x0 >= x1 || y0 >= y1) return true;
  const o = (y0 * W + x0) * 4;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const i = (y * W + x) * 4; if (Math.abs(px[i] - px[o]) + Math.abs(px[i + 1] - px[o + 1]) + Math.abs(px[i + 2] - px[o + 2]) > 6) return false; }
  return true;
}

/**
 * Reconstruit un PDF neuf : chaque page devient une image où les passages masqués sont peints en noir, plus une couche
 * de texte invisible qui ne contient que les mots visibles. Rien de l'original (texte, métadonnées, pièces jointes,
 * historique) n'est recopié : il n'y a rien à retrouver sous les caches.
 */
/** Les mots d'un même passage, sur une même ligne, forment un seul cadre et comptent pour un. */
function mergeBoxes<B extends { x0: number; y0: number; x1: number; y1: number; label: string }>(boxes: B[]): B[] {
  const out = boxes.map((b) => ({ ...b }));
  const joined = (a: B, b: B) => {
    const h = Math.max(a.y1 - a.y0, b.y1 - b.y0);
    return a.label === b.label && Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) > Math.min(a.y1 - a.y0, b.y1 - b.y0) * 0.6 && b.x0 - a.x1 < h * 0.8 && a.x0 - b.x1 < h * 0.8;
  };
  for (let i = 0; i < out.length; i++) for (let k = i + 1; k < out.length; k++) if (joined(out[i], out[k])) {
    const [b] = out.splice(k, 1), a = out[i];
    Object.assign(a, { x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) });
    k = i;
  }
  return out;
}

export async function redactPdf(bytes: Uint8Array, rules: Rule[], options: { ocr?: Ocr | null; dpi?: number; read?: PdfText; maxPages?: number; /** `ocr` : prépare le contrôle par image des seules pages lues ainsi. */ probe?: boolean | 'ocr' } = {}) {
  if (!fontReady) { GlobalFonts.registerFromPath(`${ROOT}/standard_fonts/LiberationSans-Bold.ttf`, FONT); fontReady = true; }
  const read = options.read ?? await readPdf(bytes, options);
  const doc = await openPdf(bytes, options.maxPages);
  const out = await PDFDocument.create({ updateMetadata: false });
  // Même rendu, cadres vidés et sans étiquettes : c'est lui que la lecture optique contrôle, sinon elle relirait nos étiquettes.
  const probe = options.probe && (options.probe !== 'ocr' || read.pages.some((p) => p.ocrUsed)) ? await PDFDocument.create({ updateMetadata: false }) : null;
  const helv = await out.embedFont(StandardFonts.Helvetica);
  const seams = pageSeams(read.pages, rules);
  const probed: number[] = [];
  let count = 0;
  try {
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n), p = read.pages[n - 1];
      const { canvas, scale } = await raster(page, options.dpi ?? 150);
      const ctx = canvas.getContext('2d');
      const { boxes: parts, hidden } = pageBoxes(p, rules, seams[n - 1]), boxes = mergeBoxes(parts), px = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      count += boxes.length;
      const area = (b: (typeof boxes)[number]) => { const pad = 1.2 * scale; return { x: b.x0 * scale - pad, y: b.y0 * scale - pad / 2, w: (b.x1 - b.x0) * scale + 2 * pad, h: (b.y1 - b.y0) * scale + pad }; };
      if (probe && (options.probe !== 'ocr' || p.ocrUsed)) {
        probed.push(n);
        ctx.fillStyle = '#fff';
        for (const b of boxes) { const { x, y, w, h } = area(b); ctx.fillRect(x, y, w, h); }
        probe.addPage([p.width, p.height]).drawImage(await probe.embedJpg(canvas.toBuffer('image/jpeg', 84)), { x: 0, y: 0, width: p.width, height: p.height });
      }
      // Tous les cadres d'abord : aucun ne doit recouvrir l'étiquette d'un autre.
      ctx.fillStyle = '#000';
      for (const b of boxes) { const { x, y, w, h } = area(b); ctx.fillRect(x, y, w, h); }
      for (const b of boxes) {
        const { x, y, w, h } = area(b);
        let size = h * 0.62; ctx.font = `${size}px "${FONT}"`;
        const tw = ctx.measureText(b.label).width;
        if (tw > w - 4) { size *= (w - 4) / tw; ctx.font = `${size}px "${FONT}"`; }
        if (size >= 5) { ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(b.label, x + w / 2, y + h / 2); }
      }
      const jpg = await out.embedJpg(canvas.toBuffer('image/jpeg', 84));
      const target = out.addPage([p.width, p.height]);
      target.drawImage(jpg, { x: 0, y: 0, width: p.width, height: p.height });
      const key = target.node.newFontDictionary('F', helv.ref);
      // Couche de texte invisible, mot par mot.
      let word = '', seen = false, first: Glyph | null = null, last: Glyph | null = null;
      const flush = () => {
        if (first && last && word && seen) {
          const safe = [...word].filter((c) => { try { helv.encodeText(c); return true; } catch { return false; } }).join('');
          const size = Math.max(1, (first.y1 - first.y0) * 0.8), natural = safe ? helv.widthOfTextAtSize(safe, size) : 0;
          if (natural > 0) target.pushOperators(beginText(), setFontAndSize(key, size), setTextRenderingMode(TextRenderingMode.Invisible), setCharacterSqueeze(Math.max(1, ((last.x1 - first.x0) / natural) * 100)), setTextMatrix(1, 0, 0, 1, first.x0, p.height - first.y1 + size * 0.22), showText(helv.encodeText(`${safe} `)), endText());
        }
        word = ''; seen = false; first = last = null;
      };
      for (let i = 0; i < p.text.length; i++) {
        const gi = p.map[i];
        if (gi < 0 || hidden.has(gi) || p.glyphs[gi].again) { flush(); continue; }
        if (gi === p.map[i - 1]) continue;
        first ??= p.glyphs[gi]; last = p.glyphs[gi]; word += p.glyphs[gi].u; seen ||= p.glyphs[gi].ocr === true || !unseen(p.glyphs[gi], px, canvas.width, canvas.height, scale);
      }
      flush();
      await release(canvas);
      page.cleanup();
    }
  } finally { await doc.loadingTask.destroy(); }
  out.setProducer('AnonDocs'); out.setCreator('AnonDocs');
  return { bytes: await out.save(), probe: probe ? await probe.save() : null, /** Page d'origine de chaque page de `probe`. */ probed, count, warnings: read.warnings };
}

/** Transforme une image en PDF d'une page, pour suivre le même chemin que les scans. */
export async function imageToPdf(bytes: Uint8Array) {
  const img = await loadImage(Buffer.from(bytes));
  if (img.width * img.height > 60_000_000) throw new DocumentError('PAGE_TOO_LARGE');
  const c = createCanvas(img.width, img.height), x = c.getContext('2d');
  x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0);
  const doc = await PDFDocument.create({ updateMetadata: false }), jpg = await doc.embedJpg(c.toBuffer('image/jpeg', 92));
  await release(c);
  const k = 842 / Math.max(img.width, img.height), page = doc.addPage([img.width * k, img.height * k]);
  page.drawImage(jpg, { x: 0, y: 0, width: img.width * k, height: img.height * k });
  return doc.save();
}

/** Remplace une image illisible. */
export const blankImage = () => new Uint8Array(createCanvas(8, 8).toBuffer('image/png'));

/** Texte d'une image isolée (illustration d'un Word). null : format non lisible (EMF, WMF, SVG…). */
export async function readImage(bytes: Uint8Array, ocr: Ocr): Promise<PageText | null> {
  let pdf: Uint8Array;
  try { const img = await loadImage(Buffer.from(bytes)); if (img.width < 60 || img.height < 20) return { width: 1, height: 1, glyphs: [], text: '', map: [], ocrUsed: true }; pdf = await imageToPdf(bytes); } catch { return null; }
  return (await readPdf(pdf, { ocr })).pages[0];
}

/** Masque dans l'image elle-même et la réencode : ses métadonnées (lieu, appareil, auteur) disparaissent toujours. */
export async function redactImage(bytes: Uint8Array, rules: Rule[], ocr: Ocr | null) {
  const png = bytes[0] === 0x89, img = await loadImage(Buffer.from(bytes)), c = createCanvas(img.width, img.height), x = c.getContext('2d');
  x.drawImage(img, 0, 0);
  // Pour le contrôle : la même image, cadres vides. Un cadre noir se relit parfois comme une lettre.
  const probe = createCanvas(img.width, img.height), y = probe.getContext('2d');
  y.drawImage(img, 0, 0); y.fillStyle = '#fff';
  const page = ocr ? await readImage(bytes, ocr) : null, boxes = page ? mergeBoxes(pageBoxes(page, rules).boxes) : [];
  x.fillStyle = '#000';
  if (page) { const k = img.width / page.width, pad = 2; for (const b of boxes) for (const g of [x, y]) g.fillRect(b.x0 * k - pad, b.y0 * k - pad, (b.x1 - b.x0) * k + 2 * pad, (b.y1 - b.y0) * k + 2 * pad); }
  return { bytes: new Uint8Array(png ? c.toBuffer('image/png') : c.toBuffer('image/jpeg', 88)), count: boxes.length, probe: new Uint8Array(probe.toBuffer('image/png')) };
}
