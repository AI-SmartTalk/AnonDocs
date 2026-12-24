import { strToU8, zipSync } from 'fflate';
import type { Rule } from '../src/index.js';

/** Toutes les personnes et tous les numéros de ces tests sont inventés. */
export const rule = (kind: Rule['kind'], value: string, aliases: string[] = [], action: Rule['action'] = 'redact', label = 'MASQUÉ'): Rule => ({ kind, value, aliases, action, label });
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
export function docx(body: string, extra: Record<string, string> = {}) {
  const base: Record<string, string> = {
    '[Content_Types].xml': '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/comments.xml" ContentType="application/x"/><Override PartName="/docProps/core.xml" ContentType="application/x"/></Types>',
    '_rels/.rels': '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="t/officeDocument" Target="word/document.xml"/><Relationship Id="r2" Type="t/core" Target="docProps/core.xml"/></Relationships>',
    'word/document.xml': `<w:document ${W}><w:body>${body}</w:body></w:document>`, ...extra,
  };
  return zipSync(Object.fromEntries(Object.entries(base).map(([k, v]) => [k, strToU8(v)])));
}
export const p = (...runs: string[]) => `<w:p>${runs.map((r) => `<w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">${r}</w:t></w:r>`).join('')}</w:p>`;
