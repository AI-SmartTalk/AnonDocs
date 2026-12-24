/** Texte replié (sans accents ni casse, espaces réduits) avec la correspondance vers les positions d'origine. */
export type Folded = { text: string; map: number[]; end: number[]; raw: string };

const INVISIBLE = /[\u00ad\u061c\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/;

const chars = new Map<string, string>();
/** Forme repliée d'un caractère : '' pour un accent isolé ou un invisible, ' ' pour un blanc. */
function foldChar(cp: string) {
  let out = chars.get(cp);
  if (out === undefined) {
    out = INVISIBLE.test(cp) ? '' : cp.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[’‘ʼ`´]/g, "'").replace(/[‐‑‒–—−]/g, '-').replace(/œ/g, 'oe').replace(/æ/g, 'ae');
    if (/^\s+$/.test(out)) out = ' ';
    if (chars.size > 20_000) chars.clear();
    chars.set(cp, out);
  }
  return out;
}

export function fold(input: string): Folded {
  const parts: string[] = [], map: number[] = [], end: number[] = [];
  let blank = false;
  for (let i = 0; i < input.length;) {
    const code = input.charCodeAt(i), cp = code >= 0xd800 && code <= 0xdbff ? String.fromCodePoint(input.codePointAt(i)!) : input[i], next = i + cp.length, out = foldChar(cp);
    if (out === ' ' && blank) end[end.length - 1] = next;
    // Un accent combinant isolé appartient au caractère précédent ; un caractère invisible n'appartient à rien.
    else if (!out) { if (end.length && !INVISIBLE.test(cp)) end[end.length - 1] = next; }
    else { parts.push(out); for (let k = 0; k < out.length; k++) { map.push(i); end.push(next); } blank = out.endsWith(' '); }
    i = next;
  }
  return { text: parts.join(''), map, end, raw: input };
}

const short = new Map<string, string>();
export function foldText(s: string) {
  let v = short.get(s);
  if (v === undefined) { v = fold(s).text.trim(); if (s.length <= 60) { if (short.size > 50_000) short.clear(); short.set(s, v); } }
  return v;
}
/** Forme compacte : lettres et chiffres seulement. Sert au contrôle des fuites. */
export const compact = (s: string) => fold(s).text.replace(/[^\p{L}\p{N}]/gu, '');
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const NUMERIC = new Set(['phone', 'iban', 'nir', 'siret', 'siren', 'card']);
const cache = new Map<string, RegExp | null>();
/** Écritures sans espaces entre les mots, ou qui collent leurs particules au nom : chercher un mot isolé n'y trouve rien. */
const JOINED = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}\p{sc=Thai}\p{sc=Lao}\p{sc=Khmer}\p{sc=Myanmar}]/u;

/** Expression retrouvant une valeur malgré la casse, les accents, les séparateurs et les retours à la ligne. */
export function matcher(kind: string, value: string): RegExp | null {
  const key = `${kind}\u0000${value}`;
  if (cache.has(key)) return cache.get(key)!;
  let re: RegExp | null = null;
  if (NUMERIC.has(kind)) {
    let c = compact(value), prefix = '';
    if (kind === 'phone') { const national = c.replace(/^(?:0033|33)0?(?=[1-9]\d{8}$)/, '').replace(/^0(?=[1-9]\d{8}$)/, ''); if (/^[1-9]\d{8}$/.test(national)) { c = national; prefix = '(?:(?:\\+|00)?33[ .()·-]*(?:0[ .()·-]*)?|0)?'; } }
    if (c.length >= 6) re = new RegExp(`(?<![\\p{L}\\p{N}])${prefix}${[...c].map(esc).map((d, i, all) => (kind === 'nir' && all.length === 15 && i === 13 ? `(?:${d}` : d)).join('[ .()·/-]*')}${kind === 'nir' && c.length === 15 ? ')?' : ''}(?![\\p{L}\\p{N}])`, 'gu');
  } else {
    const words = foldText(value).split(/[ -]+/).filter(Boolean);
    // Une césure de fin de ligne peut couper le mot (« Du-⏎pont »). Un appel de note ou une année peut le suivre (« Dupont2 »).
    const word = (w: string) => [...w].map(esc).join('(?:- )?'), person = kind === 'person';
    const around = person ? '\\p{L}' : '\\p{L}\\p{N}', all = words.join('');
    if (all.length >= 2) re = new RegExp(`${JOINED.test(all[0]) ? '' : `(?<![${around}])`}${words.map(word).join(person ? '[ ._-]+' : '[ -]+')}${JOINED.test(all.at(-1)!) ? '' : `(?![${around}])`}`, 'gu');
  }
  if (cache.size > 20_000) cache.clear();
  cache.set(key, re);
  return re;
}

const AFTER_CIVILITY = /(?:^|[^\p{L}])(?:mm?|mr|mrs|ms|mme|mlle|dr|me|pr|monsieur|madame|mademoiselle|maitre|docteur|professeur)\.? $/u;

/** `words` : écritures qui sont aussi des mots courants ; « un petit retard » n'est pas M. Petit. */
export function occurrences(input: string | Folded, kind: string, value: string, words?: string[]): { start: number; end: number }[] {
  const f = typeof input === 'string' ? fold(input) : input;
  const re = matcher(kind, value);
  if (!re) return [];
  const strict = !!words?.length && words.includes(foldText(value));
  return [...f.text.matchAll(re)]
    .filter((m) => !strict || /^\p{Lu}/u.test(f.raw.slice(f.map[m.index], f.map[m.index] + 2)) || AFTER_CIVILITY.test(f.text.slice(Math.max(0, m.index - 16), m.index)))
    .map((m) => ({ start: f.map[m.index], end: f.end[m.index + m[0].length - 1] }));
}
