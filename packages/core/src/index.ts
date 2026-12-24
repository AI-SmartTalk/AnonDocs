import { rawDocxText, readDocx, redactDocx } from './docx.js';
import { rawXlsxText, readXlsx, redactXlsx } from './xlsx.js';
import { htmlText, readEmail, strip, textToPdf } from './email.js';
import { findLeaks } from './leaks.js';
import type { Ocr } from './ocr.js';
import { DocumentError, imageToPdf, readPdf, redactPdf, SEAM } from './pdf.js';
import { redactText } from './ranges.js';
import type { Leak, Rule, Warning } from './types.js';

export * from './types.js';
export { analyse, detect, ibanValid, luhn, nirValid, personAliases } from './detect.js';
export { redactionRanges, redactText } from './ranges.js';
export { findLeaks } from './leaks.js';
export { compact, fold, foldText, matcher, occurrences } from './text.js';
export { DocumentError, imageToPdf, openPdf, pageBoxes, readPdf, redactPdf } from './pdf.js';
export { rawDocxText, readDocx, redactDocx } from './docx.js';
export { rawXlsxText, readXlsx, redactXlsx } from './xlsx.js';
export { unpack, type Packed } from './unpack.js';
export { readEmail, textToPdf } from './email.js';
export { Ocr } from './ocr.js';

export type Format = 'pdf' | 'docx' | 'xlsx' | 'email' | 'text' | 'image' | 'archive';
export const MEDIA = { pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', text: 'text/plain; charset=utf-8' } as const;

/** Le contenu décide, pas l'extension ; elle ne sert qu'à distinguer un e-mail d'un texte. */
export function sniff(bytes: Uint8Array, fileName = ''): Format | null {
  const head = Buffer.from(bytes.subarray(0, 1024)), latin = head.toString('latin1');
  if (latin.includes('%PDF-')) return 'pdf';
  if (head[0] === 0x50 && head[1] === 0x4b) {
    const b = Buffer.from(bytes);
    if (/\.docx$/i.test(fileName) || b.includes('word/document')) return 'docx';
    if (/\.xls[xm]$/i.test(fileName) || b.includes('xl/workbook.xml')) return 'xlsx';
    return b.includes('ppt/presentation.xml') || b.includes('META-INF/manifest.xml') ? null : 'archive';
  }
  // Outlook et les anciens .doc/.xls partagent le même conteneur : seul le premier contient ces flux.
  if (head[0] === 0xd0 && head[1] === 0xcf) return Buffer.from(bytes).includes(Buffer.from('__substg1.0_', 'utf16le')) ? 'email' : null;
  if ((head[0] === 0xff && head[1] === 0xd8) || latin.startsWith('\x89PNG') || (latin.startsWith('RIFF') && latin.slice(8, 12) === 'WEBP')) return 'image';
  if (head.includes(0) || latin.startsWith('{\\rtf')) return null; // Le RTF code ses accents : lu comme un texte, il laisserait passer des noms.
  if (/\.eml$/i.test(fileName) || /^(?:[A-Za-z-]+:.*\r?\n(?:[ \t].*\r?\n)*){3,}/.test(latin) && /^(?:from|received|return-path|message-id|mime-version):/im.test(latin)) return 'email';
  return 'text';
}

/** Un seul octet abîmé ne fait pas changer d'alphabet : on compare ce que chaque lecture sauve. */
function utf8(b: Uint8Array) {
  const s = new TextDecoder().decode(b), bad = s.split('\ufffd').length - 1;
  if (/^\s*(?:<!doctype html|<html)/i.test(s) || (/^\s*</.test(s) && /<\/(?:p|div|span|td|body|a|b)>/i.test(s))) return strip(htmlText(b)).trim();
  // eslint-disable-next-line no-control-regex
  return bad && (s.match(/[^\x00-\x7f\ufffd]/g)?.length ?? 0) < bad ? new TextDecoder('windows-1252').decode(b) : s;
}

export type ReadResult = { format: Format; text: string; pages: number | null; warnings: Warning[]; ocr: boolean };

export async function read(bytes: Uint8Array, options: { fileName?: string; ocr?: Ocr | null; maxPages?: number } = {}): Promise<ReadResult> {
  const format = sniff(bytes, options.fileName);
  if (!format) throw new DocumentError('UNSUPPORTED');
  if (format === 'archive') throw new DocumentError('UNSUPPORTED');
  if (format === 'docx') return { format, ...await readDocx(bytes, options.ocr), pages: null, ocr: false };
  if (format === 'xlsx') return { format, ...readXlsx(bytes), pages: null, ocr: false };
  if (format === 'email') { const m = await readEmail(bytes); return { format, text: m.text, warnings: m.warnings, pages: null, ocr: false }; }
  if (format === 'text') return { format, text: utf8(bytes), warnings: [], pages: null, ocr: false };
  const r = await readPdf(format === 'image' ? await imageToPdf(bytes) : bytes, options);
  return { format, text: r.pages.map((p) => p.text).join('\n'), pages: r.pages.length, warnings: r.warnings, ocr: r.pages.some((p) => p.ocrUsed) };
}

export type RedactResult = { bytes: Uint8Array; mediaType: string; extension: 'pdf' | 'docx' | 'xlsx' | 'txt'; count: number; warnings: Warning[]; leaks: Leak[] };

/** Caviarde un document puis attaque le résultat. Un e-mail et une image ressortent en PDF. */
export async function redact(bytes: Uint8Array, rules: Rule[], options: { fileName?: string; ocr?: Ocr | null; dpi?: number; maxPages?: number; /** `needed` : le contrôle par image ne relit que les pages lues ainsi. Bien plus rapide sur un PDF né numérique. */ imageCheck?: 'all' | 'needed' } = {}): Promise<RedactResult> {
  const format = sniff(bytes, options.fileName);
  if (!format) throw new DocumentError('UNSUPPORTED');
  if (format === 'text') {
    const r = redactText(utf8(bytes), rules);
    return { bytes: new TextEncoder().encode(r.text), mediaType: MEDIA.text, extension: 'txt', count: r.count, warnings: [], leaks: findLeaks([{ where: 'texte', text: r.text }], rules) };
  }
  if (format === 'docx') {
    const r = await redactDocx(bytes, rules, options.ocr);
    return { ...r, mediaType: MEDIA.docx, extension: 'docx', leaks: findLeaks([...rawDocxText(r.bytes), ...r.pictures].map((p) => ({ where: p.name, text: p.text })), rules) };
  }
  if (format === 'xlsx') {
    const r = redactXlsx(bytes, rules);
    return { ...r, mediaType: MEDIA.xlsx, extension: 'xlsx', leaks: findLeaks(rawXlsxText(r.bytes).map((p) => ({ where: p.name, text: p.text })), rules) };
  }
  if (format === 'archive') throw new DocumentError('UNSUPPORTED');
  let source = bytes, extra: Warning[] = [];
  if (format === 'image') source = await imageToPdf(bytes);
  // L'e-mail est masqué dans le texte, avant la mise en page : un nom coupé en fin de ligne ne peut pas échapper.
  let count = 0;
  if (format === 'email') { const m = await readEmail(bytes), r = redactText(m.text, rules); source = await textToPdf(r.text); extra = m.warnings; count = r.count; }
  const r = await redactPdf(source, rules, { ...options, probe: options.ocr ? (options.imageCheck === 'needed' ? 'ocr' : true) : false });
  // Contre-lecture : la couche de texte, et l'image elle-même quand la lecture optique est disponible.
  const checks = [{ pages: (await readPdf(r.bytes, { maxPages: options.maxPages })).pages.map((p, i) => ({ n: i + 1, text: p.text })) }];
  if (r.probe) checks.push({ pages: (await readPdf(r.probe, { ocr: options.ocr, maxPages: options.maxPages })).pages.map((p, i) => ({ n: r.probed[i], text: p.text })) });
  const leaks = findLeaks(checks.flatMap(({ pages }) => pages.flatMap((p, i) => { const before = pages[i - 1]; return [{ where: `page ${p.n}`, text: p.text }, ...(before?.n === p.n - 1 ? [{ where: `pages ${before.n} et ${p.n}`, text: `${before.text.trimEnd().slice(-SEAM)}\n${p.text.trimStart().slice(0, SEAM)}` }] : [])]; })), rules);
  return { bytes: r.bytes, mediaType: MEDIA.pdf, extension: 'pdf', count: count + r.count, warnings: [...extra, ...r.warnings], leaks };
}
