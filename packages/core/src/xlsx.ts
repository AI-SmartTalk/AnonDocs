import { strToU8, unzipSync, zipSync } from 'fflate';
import { DocumentError } from './pdf.js';
import { redactionRanges, redactText } from './ranges.js';
import { Spans } from './spans.js';
import { foldText } from './text.js';
import type { Range, Rule, Warning } from './types.js';
import { cleanValue, decode, encode, usePrefix, xmlText } from './xml.js';

const strFromU8 = (b: Uint8Array) => usePrefix(xmlText(b), /spreadsheetml\/(?:2006\/)?main$/, '');

const MAX_UNZIPPED = 300 * 1024 * 1024;
const attr = (tag: string, name: string) => { const m = new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(tag); return m ? decode(m[1]) : null; };

type Cell = { ref: string; style: string | null; text: string; number: string | null; at: number };
type Sheet = { name: string; cols: string; merges: string; rows: { r: number; height: string; cells: Cell[] }[]; text: string };

function open(bytes: Uint8Array) {
  let total = 0;
  try {
    const files = unzipSync(bytes, { filter: (f) => { total += f.originalSize; if (total > MAX_UNZIPPED) throw new Error('too large'); return true; } });
    if (!files['xl/workbook.xml'] || !sheets(files).length) throw new Error('not a workbook');
    return files;
  } catch { throw new DocumentError('XLSX_INVALID'); }
}

/** Numéro de série Excel → date lisible. Le calendrier 1904 des anciens Mac est pris en compte. */
const serial = (v: number, y1904: boolean) => { const d = new Date(Math.round((v + (y1904 ? 1462 : 0) - 25569) * 86400_000)); return Number.isNaN(+d) ? String(v) : `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${d.getUTCFullYear()}`; };

function sheets(files: Record<string, Uint8Array>): Sheet[] {
  const xml = (n: string) => (files[n] ? strFromU8(files[n]) : '');
  const strings = [...xml('xl/sharedStrings.xml').matchAll(/<si\b[^>]*?(?:\/>|>([\s\S]*?)<\/si>)/g)].map((m) => plain(m[1] ?? ''));
  const styles = xml('xl/styles.xml'), custom = new Map([...styles.matchAll(/<numFmt\b([^>]*)\/>/g)].map((m) => [attr(m[1], 'numFmtId'), attr(m[1], 'formatCode') ?? '']));
  const isDate = [...(/<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(styles)?.[1] ?? '').matchAll(/<xf\b([^>]*)/g)].map((m) => { const id = Number(attr(m[1], 'numFmtId') ?? 0), code = custom.get(String(id)); return (id >= 14 && id <= 17) || id === 22 || (!!code && /[dy]/i.test(code.replace(/"[^"]*"|\[[^\]]*\]|\\./g, ''))); });
  const book = xml('xl/workbook.xml'), y1904 = /<workbookPr\b[^>]*date1904="(?:1|true)"/.test(book);
  const rels = new Map([...xml('xl/_rels/workbook.xml.rels').matchAll(/<Relationship\b([^>]*)\/>/g)].map((m) => [attr(m[1], 'Id'), attr(m[1], 'Target') ?? '']));
  return [...book.matchAll(/<sheet\b([^>]*)\/>/g)].flatMap((m) => {
    const target = rels.get(attr(m[1], 'r:id')) ?? '', path = target.startsWith('/') ? target.slice(1) : `xl/${target}`, src = xml(path);
    if (!src || !/<worksheet/.test(src)) return [];
    const phone = new Set<string>(), rows: Sheet['rows'] = [];
    let text = '', row = 0;
    for (const r of src.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
      row = Number(attr(r[1], 'r') ?? row + 1);
      const cells: Cell[] = [];
      let col = 0;
      for (const c of (r[2] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const ref = attr(c[1], 'r') ?? `${letters(++col)}${row}`, column = ref.replace(/\d+/g, ''), type = attr(c[1], 't'), style = attr(c[1], 's'), v = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(c[2] ?? '')?.[1];
        let t = '', number: string | null = null;
        if (type === 's') t = strings[Number(v)] ?? '';
        else if (type === 'inlineStr') t = plain(c[2] ?? '');
        else if (type === 'str' || type === 'e' || type === 'd') t = decode(v ?? '');
        else if (type === 'b') t = v === '1' ? 'VRAI' : 'FAUX';
        else if (v !== undefined) {
          number = v; const n = Number(v);
          t = isDate[Number(style ?? 0)] && n > 0 && n < 2_958_466 ? serial(n, y1904) : /e/i.test(v) && Number.isSafeInteger(n) ? n.toFixed(0) : v;
          // Un numéro de téléphone saisi comme un nombre a perdu son zéro.
          if (phone.has(column) && /^[1-9]\d{8}$/.test(t)) t = `0${t}`;
        }
        if (number === null && /^(?:tel|telephone|portable|mobile|gsm|phone|n° de tel)/.test(foldText(t)) && t.length < 40) phone.add(column);
        if (cells.length) text += '\t';
        cells.push({ ref, style, text: t, number, at: text.length }); text += t.replace(/[\t\r\n]/g, ' ');
      }
      text += '\n';
      rows.push({ r: row, height: /customHeight="(?:1|true)"/.test(r[1]) && attr(r[1], 'ht') ? ` ht="${encode(attr(r[1], 'ht')!)}" customHeight="1"` : '', cells });
    }
    // Colonnes, lignes et feuilles masquées redeviennent visibles : personne ne doit remettre un contenu qu'il n'a pas vu.
    const cols = (/<cols>[\s\S]*?<\/cols>/.exec(src)?.[0] ?? '').replace(/ hidden="[^"]*"/g, '');
    return [{ name: attr(m[1], 'name') ?? 'Feuille', cols, merges: /<mergeCells\b[\s\S]*?<\/mergeCells>/.exec(src)?.[0] ?? '', rows, text }];
  });
}
const plain = (xml: string) => [...xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '').matchAll(/<t\b[^>]*?(?:\/>|>([\s\S]*?)<\/t>)/g)].map((m) => decode(m[1] ?? '')).join('');
const letters = (n: number): string => (n > 26 ? letters(Math.floor((n - 1) / 26)) : '') + String.fromCharCode(65 + ((n - 1) % 26));

export function readXlsx(bytes: Uint8Array) {
  const files = open(bytes), list = sheets(files), warnings: Warning[] = [];
  const lost = Object.keys(files).filter((n) => /^xl\/(?:media|charts|drawings|pivotTables|comments|threadedComments|embeddings)|^xl\/comments/.test(n) && !n.endsWith('.rels')).length;
  if (lost) warnings.push({ code: 'SPREADSHEET_SIMPLIFIED', count: lost });
  return { text: list.map((s) => `${s.name}\n${s.text}`).join('\n'), warnings };
}

/**
 * Reconstruit un classeur neuf : valeurs, mises en forme, largeurs et fusions. Formules, commentaires, tableaux croisés
 * (qui embarquent une copie des données), graphiques, images et propriétés ne sont pas recopiés.
 */
export function redactXlsx(bytes: Uint8Array, rules: Rule[]) {
  const files = open(bytes), list = sheets(files), { warnings } = readXlsx(bytes), out: Record<string, Uint8Array> = {}, names = new Set<string>();
  let count = 0;
  const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n', MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main', REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const titles = list.map((s, i) => {
    const r = redactText(s.name, rules); count += r.count;
    const base = r.text.replace(/[[\]:*?/\\]/g, '').trim().slice(0, 31) || `Feuille ${i + 1}`;
    let n = base; for (let k = 2; names.has(n.toLowerCase()); k++) n = `${base.slice(0, 27)} ${k}`;
    names.add(n.toLowerCase()); return n;
  });
  list.forEach((s, i) => {
    const ranges = redactionRanges(s.text, rules), index = new Spans<Range>(); count += ranges.length;
    for (const r of ranges) index.add(r);
    const data = s.rows.map((row) => `<row r="${row.r}"${row.height}>${row.cells.map((c) => {
      const end = c.at + c.text.length, hits = index.over(c.at, end), style = c.style ? ` s="${encode(c.style)}"` : '';
      if (!hits.length) return c.number !== null ? `<c r="${c.ref}"${style}><v>${encode(c.number)}</v></c>` : c.text ? `<c r="${c.ref}"${style} t="inlineStr"><is><t xml:space="preserve">${encode(c.text)}</t></is></c>` : `<c r="${c.ref}"${style}/>`;
      let t = '', p = c.at;
      for (const r of hits) { t += `${c.text.slice(p - c.at, Math.max(p, r.start) - c.at)}[${r.label}]`; p = Math.min(end, r.end); }
      return `<c r="${c.ref}"${style} t="inlineStr"><is><t xml:space="preserve">${encode(t + c.text.slice(p - c.at))}</t></is></c>`;
    }).join('')}</row>`).join('');
    out[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(`${HEAD}<worksheet xmlns="${MAIN}">${s.cols}<sheetData>${data}</sheetData>${s.merges}</worksheet>`);
  });
  const kept = ['xl/styles.xml', 'xl/theme/theme1.xml'].filter((n) => files[n]);
  // Un format de nombre peut contenir du texte affiché (« "Dossier Dupont n° "0 ») ; un style peut porter un nom.
  for (const n of kept) out[n] = n.includes('theme') ? files[n] : strToU8(strFromU8(files[n]).replace(/ (formatCode|name)="([^"]*)"/g, (all, k, v) => { const r = cleanValue(decode(v), rules); return r.count ? ` ${k}="${k === 'formatCode' ? 'General' : encode(r.text)}"` : all; }));
  out['xl/workbook.xml'] = strToU8(`${HEAD}<workbook xmlns="${MAIN}" xmlns:r="${REL}">${/<workbookPr\b[^>]*date1904="(?:1|true)"/.test(strFromU8(files['xl/workbook.xml'])) ? '<workbookPr date1904="1"/>' : ''}<sheets>${titles.map((n, i) => `<sheet name="${encode(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`);
  out['xl/_rels/workbook.xml.rels'] = strToU8(`${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}${kept.map((n, i) => `<Relationship Id="rIdS${i}" Type="${REL}/${n.includes('theme') ? 'theme' : 'styles'}" Target="${n.slice(3)}"/>`).join('')}</Relationships>`);
  out['_rels/.rels'] = strToU8(`${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
  const type = 'application/vnd.openxmlformats-officedocument';
  out['[Content_Types].xml'] = strToU8(`${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${type}.spreadsheetml.sheet.main+xml"/>${list.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${type}.spreadsheetml.worksheet+xml"/>`).join('')}${kept.map((n) => `<Override PartName="/${n}" ContentType="${n.includes('theme') ? `${type}.theme+xml` : `${type}.spreadsheetml.styles+xml`}"/>`).join('')}</Types>`);
  return { bytes: zipSync(out, { level: 6 }), count, warnings };
}

export const rawXlsxText = (bytes: Uint8Array) => { const files = open(bytes); return [...sheets(files).map((s) => ({ name: s.name, text: `${s.name}\n${s.text}` })), ...Object.entries(files).filter(([n]) => /\.(?:xml|rels)$/.test(n) && !/theme|worksheets\/sheet|Content_Types/.test(n)).map(([name, d]) => ({ name, text: decode(`${strFromU8(d).replace(/<[^>]+>/g, ' ')}\n${[...strFromU8(d).matchAll(/ (?:formatCode|name|Target|displayName|location)="([^"]*)"/g)].map((m) => m[1]).join('\n')}`) }))]; };
