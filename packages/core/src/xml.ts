import { redactText } from './ranges.js';
import type { Rule } from './types.js';

/** Entités HTML de U+00A0 à U+00FF, dans l'ordre, puis les plus courantes au-delà. */
const LATIN = 'nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml'.split(' ');
const NAMED: Record<string, string> = { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&', OElig: 'Œ', oelig: 'œ', Scaron: 'Š', scaron: 'š', Yuml: 'Ÿ', ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', sbquo: '‚', ldquo: '“', rdquo: '”', bull: '•', hellip: '…', euro: '€', zwnj: '', zwj: '', ensp: ' ', emsp: ' ', thinsp: ' ', ...Object.fromEntries(LATIN.map((n, i) => [n, String.fromCharCode(0xa0 + i)])) };
const point = (n: number, raw: string) => (n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : raw);
/** Un seul passage : « &amp;eacute; » vaut « &eacute; », pas « é ». */
export const decode = (s: string) => s.replace(/&(?:#x([0-9a-f]+)|#(\d+)|([a-z][a-z0-9]*));/gi, (raw, h, d, name) => (h ? point(parseInt(h, 16), raw) : d ? point(+d, raw) : NAMED[name] ?? raw));
// eslint-disable-next-line no-control-regex
export const encode = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export const unescapeUrl = (s: string) => { try { return decodeURIComponent(s); } catch { return s.replace(/%([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))); } };

/** XML d'un document Office ramené à une seule écriture : UTF-8, guillemets doubles, sans CDATA ni commentaire. */
export function xmlText(bytes: Uint8Array) {
  const label = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : /^\s*<\?xml[^>]*encoding=["']([\w-]+)["']/.exec(Buffer.from(bytes.subarray(0, 200)).toString('latin1'))?.[1] ?? 'utf-8';
  let s: string;
  try { s = new TextDecoder(label).decode(bytes); } catch { s = new TextDecoder().decode(bytes); }
  s = s.replace(/^(\s*<\?xml[^>]*encoding=)["'][\w-]+["']/, '$1"UTF-8"').replace(/<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>/g, (_, t) => (t === undefined ? '' : encode(t)));
  return s.includes("='") || s.includes("= '") ? s.replace(/<[^<>]*'[^<>]*>/g, (tag) => tag.replace(/=\s*(?:"([^"]*)"|'([^']*)')/g, (_, d, q) => `="${d ?? q.replace(/"/g, '&quot;')}"`)) : s;
}
/** Le préfixe d'un espace de noms est libre : on le ramène à celui que l'on connaît (« x:sheet » → « sheet »). */
export function usePrefix(xml: string, space: RegExp, want: string) {
  const from = [...xml.matchAll(/xmlns:([\w.-]+)="([^"]*)"/g)].find((m) => space.test(m[2]))?.[1];
  if (!from || from === want) return xml;
  const to = want ? `${want}:` : '', p = from.replace(/[.\\-]/g, '\\$&');
  return xml.replace(new RegExp(`(</?|\\s)${p}:(?=[\\w.-]+)`, 'g'), `$1${to}`).replace(new RegExp(`xmlns:${p}=`), want ? `xmlns:${want}=` : 'xmlns=');
}

/** Masque une valeur, y compris écrite comme une adresse web (« Jean%20Dupont »). */
export function cleanValue(v: string, rules: Rule[]) {
  const r = redactText(v, rules);
  if (r.count || !v.includes('%')) return r;
  const u = redactText(unescapeUrl(v), rules);
  return u.count ? u : { text: v, count: 0 };
}
