import { PDFDocument, StandardFonts } from 'pdf-lib';
import MsgReaderModule from '@kenjiuno/msgreader';
import PostalMime from 'postal-mime';
import { DocumentError } from './pdf.js';
import type { Warning } from './types.js';
import { decode } from './xml.js';

const people = (list: { name?: string; address?: string }[] | undefined) => (list ?? []).map((a) => (a.name ? `${a.name} <${a.address ?? ''}>` : a.address ?? '')).join(', ');
export const strip = (html: string) => decode(html.replace(/<(style|script|head|title)\b[\s\S]*?<\/\1>/gi, '').replace(/<!--[\s\S]*?-->/g, '').replace(/\s+/g, ' ').replace(/<br\s*\/?>|<\/(?:p|div|tr|li|h\d|blockquote|table)>/gi, '\n').replace(/<\/t[dh]>/gi, '\t').replace(/<[^>]+>/g, '')).replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n');
/** Le jeu de caractères annoncé par la page ; à défaut UTF-8, puis Windows. */
export function htmlText(b: Uint8Array) {
  const label = /charset=["']?([\w-]+)/i.exec(Buffer.from(b.subarray(0, 2048)).toString('latin1'))?.[1];
  if (label) try { return new TextDecoder(label).decode(b); } catch { /* jeu inconnu */ }
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { return new TextDecoder('windows-1252').decode(b); }
}
/** Une capture collée dans le message compte comme une pièce ; un logo de signature, non. */
const INLINE_MIN = 15_000;

// Paquet CommonJS : selon l'outil, la classe est l'export ou son champ « default ».
const MsgReader = ((MsgReaderModule as unknown as { default?: unknown }).default ?? MsgReaderModule) as typeof MsgReaderModule.default;
type Attachment = { name: string; mediaType: string; bytes: Uint8Array };

/** Mise en page commune aux e-mails, quelle que soit leur origine. */
function render(head: [string, string][], body: string, attachments: Attachment[], lost = 0) {
  const lines = [...head, ['Pièces jointes', attachments.map((a) => a.name).join(', ')]].filter(([, v]) => v);
  const warnings: Warning[] = attachments.length ? [{ code: 'ATTACHMENTS_NOT_INCLUDED', count: attachments.length }] : [];
  if (lost) warnings.push({ code: 'INLINE_IMAGES_REMOVED', count: lost });
  return { text: `${lines.map(([k, v]) => `${k} : ${v}`).join('\n')}\n\n${body.replace(/\r/g, '').trim()}\n`, attachments, warnings };
}

/** Message Outlook (.msg). */
function readMsg(bytes: Uint8Array) {
  try {
    const r = new MsgReader(new Uint8Array(bytes).buffer as ArrayBuffer), m = r.getFileData();
    if (m.error) throw new Error('msg');
    const show = (name?: string, mail?: string) => (name && mail && name !== mail ? `${name} <${mail}>` : name || mail || '');
    const to = (kind: string) => (m.recipients ?? []).filter((x) => (x.recipType ?? 'to') === kind).map((x) => show(x.name, x.smtpAddress ?? x.email)).join(', ');
    const attachments = (m.attachments ?? []).flatMap((a) => { try { const f = r.getAttachment(a); return a.attachmentHidden && f.content.length < INLINE_MIN ? [] : [{ name: f.fileName || 'sans-nom', mediaType: 'application/octet-stream', bytes: f.content }]; } catch { return []; } });
    return render([['De', show(m.senderName, m.senderSmtpAddress ?? m.senderEmail)], ['À', to('to')], ['Cc', to('cc')], ['Date', m.messageDeliveryTime ?? m.clientSubmitTime ?? ''], ['Objet', m.subject ?? '']], m.body?.trim() || strip(m.bodyHtml ?? (m.html ? htmlText(m.html) : '')), attachments);
  } catch { throw new DocumentError('EMAIL_INVALID'); }
}

export async function readEmail(bytes: Uint8Array) {
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf) return readMsg(bytes);
  const m = await PostalMime.parse(bytes);
  const attachments = m.attachments.filter((a) => a.disposition !== 'inline' || !a.related || (a.content as ArrayBuffer).byteLength >= INLINE_MIN).map((a) => ({ name: a.filename ?? 'sans-nom', mediaType: a.mimeType, bytes: new Uint8Array(a.content as ArrayBuffer) }));
  const lost = m.attachments.length - attachments.length;
  return render([['De', people(m.from ? [m.from as never] : [])], ['À', people(m.to as never)], ['Cc', people(m.cc as never)], ['Date', m.date ?? ''], ['Objet', m.subject ?? '']], m.text?.trim() || strip(m.html ?? ''), attachments, lost);
}

/** Met un texte en page (A4). Les caractères hors du jeu latin sont remplacés par « ? » plutôt que perdus. */
export async function textToPdf(text: string) {
  const doc = await PDFDocument.create({ updateMetadata: false }), font = await doc.embedFont(StandardFonts.Helvetica);
  const size = 10, lead = 14, margin = 50, W = 595, H = 842, max = W - 2 * margin;
  const safe = (s: string) => [...s.replace(/\t/g, '    ')].map((c) => { try { font.encodeText(c); return c; } catch { return c.trim() ? '?' : ' '; } }).join('');
  let page = doc.addPage([W, H]), y = H - margin;
  const line = (s: string) => { if (y < margin) { page = doc.addPage([W, H]); y = H - margin; } if (s) page.drawText(s, { x: margin, y, size, font }); y -= lead; };
  for (const raw of text.replace(/\r/g, '').split('\n')) {
    let cur = '';
    for (let word of safe(raw).split(/(?<= )/)) {
      while (font.widthOfTextAtSize(word, size) > max) { let n = word.length; while (font.widthOfTextAtSize(word.slice(0, n), size) > max) n--; if (cur) { line(cur); cur = ''; } line(word.slice(0, n)); word = word.slice(n); }
      if (font.widthOfTextAtSize(cur + word.trimEnd(), size) > max) { line(cur); cur = ''; }
      cur += word;
    }
    line(cur);
  }
  return doc.save();
}
