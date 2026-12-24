import { strToU8, unzipSync, zipSync } from 'fflate';
import type { Ocr } from './ocr.js';
import { blankImage, DocumentError, readImage, redactImage } from './pdf.js';
import { redactionRanges } from './ranges.js';
import type { Rule, Warning } from './types.js';
import { cleanValue, decode, encode, unescapeUrl, usePrefix, xmlText } from './xml.js';

const MAX_UNZIPPED = 300 * 1024 * 1024;
/**
 * Liste blanche : une partie inconnue n'est jamais recopiée. Disparaissent donc commentaires, auteurs, propriétés,
 * macros, signatures, tâches, extensions, objets et documents incorporés.
 */
const KEEP = /^(?:\[Content_Types\]\.xml|_rels\/\.rels|word\/(?:glossary\/)?(?:document\d*|header\d*|footer\d*|footnotes|endnotes|styles|stylesWithEffects|numbering|settings|webSettings|fontTable)\.xml|word\/theme\/[^/]+\.xml|word\/fonts\/[^/]+|(?:word\/)?(?:glossary\/)?media\/[^/]+|word\/(?:charts|diagrams|drawings)\/[^/]+\.xml|word\/(?:(?:glossary|charts|diagrams|drawings|theme)\/)?_rels\/[^/]+\.rels)$/;
const MAIN = /^word\/document\d*\.xml$/;
const TEXT_PART = /^word\/(?:(?:glossary\/)?(?:document\d*|header\d*|footer\d*|footnotes|endnotes)|charts\/chart[^/]*|diagrams\/[^/]+|drawings\/[^/]+)\.xml$/;
/** Pièces dont le contenu est perdu pour le lecteur : à signaler. */
const EMBEDDED = /^word\/embeddings\/.|\.(?:html?|mht|rtf|txt|docx?|xlsx?|bin)$/i;
const MEDIA = /(?:^|\/)media\/.+/;
const picture = (b: Uint8Array) => (b[0] === 0x89 && b[1] === 0x50) || (b[0] === 0xff && b[1] === 0xd8) || (b[0] === 0x52 && b[1] === 0x49 && b[8] === 0x57 && b[9] === 0x45);

function open(bytes: Uint8Array) {
  let total = 0;
  try {
    const files = unzipSync(bytes, { filter: (f) => { total += f.originalSize; if (total > MAX_UNZIPPED) throw new Error('too large'); return true; } });
    const main = Object.keys(files).find((n) => MAIN.test(n));
    if (!main || !xmlOf(files[main]).includes('<w:document')) throw new Error('not a docx');
    return files;
  } catch { throw new DocumentError('DOCX_INVALID'); }
}
const xmlOf = (b: Uint8Array) => [[/wordprocessingml\/(?:2006\/)?main$/, 'w'], [/drawingml\/(?:2006\/)?main$/, 'a'], [/drawingml\/(?:2006\/)?chart$/, 'c'], [/drawing\/2014\/chartex$/, 'cx'], [/officeDocument\/(?:2006\/)?math$/, 'm']].reduce((x, [space, want]) => usePrefix(x, space as RegExp, want as string), xmlText(b));

/** Balises actives et calendriers : le nom ou la date y est répété dans un attribut que Word n'affiche pas. */
const dropHidden = (xml: string) => xml.replace(/<w:(smartTagPr|customXmlPr)(?:\s[^>]*)?(?:\/>|>[\s\S]*?<\/w:\1>)/g, '').replace(/(<w:date\b[^>]*?)\s+w:fullDate="[^"]*"/g, '$1');
/** Texte supprimé en suivi des modifications : retiré du fichier, car il reste lisible dans Word. */
const dropDeleted = (xml: string) => xml.replace(/<w:(del|moveFrom)(?:\s[^>]*)?(?<!\/)>[\s\S]*?<\/w:\1>/g, '');

const TOKEN = /<(w:t|a:t|m:t|c:v|c:f|cx:v|cx:f|cx:pt)(?:\s[^>]*)?(?<!\/)>([\s\S]*?)<\/\1>|<(?:w:(?:tab|ptab|br|cr)|a:br)(?:\s[^>]*)?\/>|<w:noBreakHyphen\/>|<\/?m:oMath>|<w:txbxContent(?:\s[^>]*)?>|<\/w:txbxContent>|<\/(?:w:tr|w:p|a:p|c:pt)>/g;
type Node = { text: string; at: number; length: number; start: number; tag: string | null };

/**
 * Texte d'une partie, avec la place de chaque fragment. Le contenu d'une zone de texte est lu à part : ancrée au milieu
 * d'une phrase, elle ne doit pas la couper. Une cellule finit par une tabulation, une ligne par un retour.
 */
function nodes(xml: string) {
  const streams: Node[][] = [[]], stack = [0], list: Node[] = [];
  for (const m of xml.matchAll(TOKEN)) {
    const raw = m[0];
    if (raw.startsWith('<w:txbxContent')) { stack.push(streams.push([]) - 1); continue; }
    if (raw === '</w:txbxContent>') { if (stack.length > 1) stack.pop(); continue; }
    const text = m[1] ? decode(m[2]) : raw === '</w:p>' ? (/^\s*<\/w:tc>/.test(xml.slice(m.index + 6, m.index + 40)) ? '\t' : '\n') : raw.startsWith('</') && !raw.includes('oMath') ? '\n' : raw.includes('noBreakHyphen') ? '-' : raw.includes('oMath') ? ' ' : '\t';
    const n: Node = { text, at: m.index, length: raw.length, start: 0, tag: m[1] ?? null };
    list.push(n); streams[stack.at(-1)!].push(n);
    // Graphiques récents : chaque étiquette est un élément à elle seule.
    if (m[1]?.startsWith('cx:')) { const cut: Node = { text: '\n', at: m.index + raw.length, length: 0, start: 0, tag: null }; list.push(cut); streams[stack.at(-1)!].push(cut); }
  }
  let text = '';
  for (const s of streams) { for (const n of s) { n.start = text.length; text += n.text; } text += '\n'; }
  return { list, text };
}

// Attributs qui contiennent du texte libre : filigrane, info-bulle, nom d'image, liste déroulante, lien…
const FREE = /^(?:(?:\w+:)?(?:descr|title|alt|string|tooltip|displayText|instr|caption|userName|href)|name|w:anchor)$/;
const FREE_VAL = /^<w:(?:listItem|listEntry|tag|alias|lvlText|name|default|statusText|helpText|docPart|bookmarkStart|aliases)\b/;
const IDENTIFIER = /^<w:(?:bookmarkStart|hyperlink)\b/;
const ATTR = /(\s)([\w:.-]+)="([^"]*)"/g;
const isFree = (tag: string, name: string) => FREE.test(name) || (/^w:(?:val|value|name)$/.test(name) && FREE_VAL.test(tag));

function redactAttributes(xml: string, rules: Rule[]) {
  return xml.replace(/<[a-z][^<>]*="[^<>]*>/gi, (tag) => tag.replace(ATTR, (all, gap, name, value) => {
    if (/^w:(?:author|initials)$/.test(name)) return `${gap}${name}=""`;
    if (!value || !isFree(tag, name)) return all;
    const r = cleanValue(decode(value), rules);
    if (!r.count) return all;
    // Un signet n'accepte que lettres, chiffres et soulignés.
    return `${gap}${name}="${encode(IDENTIFIER.test(tag) && /^w:(?:name|anchor)$/.test(name) ? r.text.replace(/[^\p{L}\p{N}_]/gu, '_') : r.text)}"`;
  }));
}
/** Valeurs d'attributs à relire. En contrôle, on y ajoute toute valeur qui ressemble à du texte ou à une adresse. */
function attributes(xml: string, all: boolean) {
  const out: string[] = [];
  for (const t of xml.matchAll(/<[a-z][^<>]*="[^<>]*>/gi)) for (const a of t[0].matchAll(ATTR)) if (!a[2].startsWith('xmlns') && (isFree(t[0], a[2]) ? all || !/^(?:name|w:(?:name|anchor|val))$/.test(a[2]) || /^<w:l(?:vlText|istEntry)/.test(t[0]) : all && (/[\s@%]/.test(a[3]) || /^<w:(?:attr|date)\b/.test(t[0])))) { const v = decode(a[3]); out.push(v.includes('%') ? unescapeUrl(v) : v); }
  return out;
}
/** Champs et liens (« HYPERLINK mailto:… ») : invisibles à l'écran, lisibles dans le fichier. */
const instructions = (xml: string) => [...xml.matchAll(/<w:instrText(?:\s[^>]*)?(?<!\/)>([\s\S]*?)<\/w:instrText>/g)].map((m) => decode(m[1])).join('');

export async function readDocx(bytes: Uint8Array, ocr: Ocr | null = null) {
  const files = open(bytes), warnings: Warning[] = [], parts: string[] = [];
  const names = Object.keys(files);
  let deleted = 0;
  for (const n of names.filter((x) => TEXT_PART.test(x))) {
    const xml = xmlOf(files[n]), clean = dropDeleted(xml);
    if (clean.length !== xml.length) deleted++;
    parts.push(nodes(clean).text, instructions(clean), attributes(clean, false).join('\n'));
  }
  if (files['word/numbering.xml']) parts.push(attributes(xmlOf(files['word/numbering.xml']), false).join('\n'));
  for (const n of names.filter((x) => KEEP.test(x) && x.endsWith('.rels'))) parts.push([...xmlText(files[n]).matchAll(/Target="((?:mailto|https?|file):[^"]*)"/g)].map((m) => unescapeUrl(decode(m[1]))).join('\n'));
  if (deleted) warnings.push({ code: 'DELETED_TEXT_REMOVED' });
  if (names.some((n) => /^word\/comments/.test(n))) warnings.push({ code: 'COMMENTS_REMOVED' });
  const embedded = names.filter((n) => !KEEP.test(n) && EMBEDDED.test(n) && !/vbaProject|activeX/.test(n)).length, media = names.filter((n) => KEEP.test(n) && MEDIA.test(n));
  if (embedded) warnings.push({ code: 'EMBEDDED_FILES_REMOVED', count: embedded });
  // Les images lisibles passent à la reconnaissance de texte ; les autres (EMF, SVG…) sont signalées pour un contrôle à l'œil.
  let unread = media.length;
  if (ocr) for (const n of media.filter((x) => picture(files[x]))) { const p = await readImage(files[n], ocr); if (!p) continue; unread--; if (p.text.trim()) parts.push(p.text); }
  if (unread) warnings.push({ code: 'EMBEDDED_IMAGES', count: unread });
  return { text: parts.filter((p) => p.trim()).join('\n'), warnings };
}

function redactPart(xml: string, rules: Rule[]) {
  const { list, text } = nodes(xml), ranges = redactionRanges(text, rules);
  let out = '', cursor = 0;
  for (const n of list) {
    if (!n.tag) continue;
    const s = n.start, e = s + n.text.length;
    let t = '', p = s;
    for (const r of ranges) {
      if (r.end <= s || r.start >= e) continue;
      t += text.slice(p, Math.max(p, r.start));
      if (r.start >= s) t += `[${r.label}]`; // L'étiquette n'est écrite que dans le premier fragment.
      p = Math.min(e, r.end);
    }
    t += text.slice(p, e);
    if (t === n.text) continue;
    out += `${xml.slice(cursor, n.at)}<${n.tag}${n.tag === 'w:t' ? ' xml:space="preserve"' : ''}>${encode(t)}</${n.tag}>`; cursor = n.at + n.length;
  }
  return { xml: out + xml.slice(cursor), count: ranges.length };
}

/** Champ coupé en plusieurs morceaux : si l'ensemble contient une valeur masquée, il est réécrit dans le premier. */
function redactFields(xml: string, rules: Rule[]) {
  const RUN = /(<w:instrText(?:\s[^>]*)?(?<!\/)>)([\s\S]*?)(<\/w:instrText>)/g;
  return xml.replace(/<w:instrText(?:\s[^>]*)?(?<!\/)>(?:(?!<w:fldChar)[\s\S])*<\/w:instrText>/g, (block) => {
    const r = cleanValue(decode([...block.matchAll(RUN)].map((m) => m[2]).join('')), rules);
    let first = true;
    return r.count ? block.replace(RUN, (_, a, _t, z) => { const t = first ? encode(r.text) : ''; first = false; return a + t + z; }) : block;
  });
}

export async function redactDocx(bytes: Uint8Array, rules: Rule[], ocr: Ocr | null = null) {
  const files = open(bytes), { warnings } = await readDocx(bytes, ocr), out: Record<string, Uint8Array> = {};
  const pictures: { name: string; text: string }[] = [];
  let count = 0, failed = 0;
  for (const [name, data] of Object.entries(files)) {
    if (!KEEP.test(name)) continue;
    if (MEDIA.test(name) && picture(data)) {
      try { const r = await redactImage(data, rules, ocr); out[name] = r.bytes; count += r.count; if (ocr) pictures.push({ name, text: (await readImage(r.probe, ocr))?.text ?? '' }); } catch { out[name] ??= blankImage(); failed++; } // Jamais l'image d'origine en cas d'échec.
      continue;
    }
    if (!/\.(?:xml|rels)$/.test(name)) { out[name] = data; continue; }
    let xml = xmlOf(data);
    if (TEXT_PART.test(name)) {
      xml = dropHidden(dropDeleted(xml)).replace(/<w:comment(?:RangeStart|RangeEnd|Reference)(?:\s[^>]*)?\/>/g, '').replace(/<w:object(?:\s[^>]*)?>[\s\S]*?<\/w:object>/g, '')
        .replace(/<w:(altChunk|fldData)(?:\s[^>]*)?(?:\/>|>[\s\S]*?<\/w:\1>)/g, '').replace(/<c:externalData(?:\s[^>]*)?(?:\/>|>[\s\S]*?<\/c:externalData>)/g, '');
      const r = redactPart(xml, rules); count += r.count;
      xml = redactAttributes(redactFields(r.xml, rules), rules);
    } else if (/\/(?:styles|stylesWithEffects|numbering)\.xml$/.test(name)) xml = redactAttributes(xml, rules);
    else if (name.endsWith('.rels')) {
      xml = xml.replace(/<Relationship\b[^>]*\/>/g, (rel) => {
        const target = decode(/Target="([^"]*)"/.exec(rel)?.[1] ?? '');
        const full = target.startsWith('/') ? target.slice(1) : `${name.replace(/_rels\/[^/]*$/, '')}${target}`.replace(/[^/]+\/\.\.\//g, '');
        if (!/TargetMode="External"/.test(rel)) return KEEP.test(full) ? rel : '';
        // Un lien vers une valeur masquée est neutralisé en entier.
        return cleanValue(target.replace(/^mailto:/, ' '), rules).count ? rel.replace(/Target="[^"]*"/, 'Target="about:blank"') : rel;
      });
    } else if (name === '[Content_Types].xml') xml = xml.replace(/<Override\b[^>]*PartName="\/([^"]+)"[^>]*\/>/g, (o, p) => (KEEP.test(p) ? o : '')).replace(/application\/vnd\.ms-word\.document\.macroEnabled\.main\+xml/g, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml');
    else if (name.endsWith('settings.xml')) xml = xml.replace(/<w:(rsids|docVars|mailMerge)>[\s\S]*?<\/w:\1>/g, '').replace(/<w:attachedTemplate\b[^>]*\/>/g, '');
    out[name] = strToU8(xml);
  }
  if (failed) { const w = warnings.find((x) => x.code === 'EMBEDDED_IMAGES'); if (w) w.count = Math.max(w.count ?? 0, failed); else warnings.push({ code: 'EMBEDDED_IMAGES', count: failed }); }
  return { bytes: zipSync(out, { level: 6 }), count, warnings, /** Texte relu dans les images caviardées, pour le contrôle. */ pictures };
}

/** Tout ce qu'un Word contient de lisible, parties techniques comprises : utilisé par le contrôle des fuites. */
export function rawDocxText(bytes: Uint8Array) {
  const files = open(bytes);
  return Object.entries(files).filter(([n]) => /\.(xml|rels)$/.test(n) && !/theme|fontTable|webSettings|\[Content/.test(n)).map(([name, data]) => {
    const xml = xmlText(data), plain = xml.replace(/<\/(?:\w+:)?(?:p|tr|tc|v|pt|f|oMath)>|<(?:\w+:)?(?:br|tab|ptab|cr|oMath)\b[^>]*>/g, '\n').replace(/<[^>]+>/g, '');
    return { name, text: `${decode(plain)}\n${attributes(xml, true).join('\n')}` };
  });
}
