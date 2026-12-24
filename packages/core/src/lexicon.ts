import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { FIRST_NAMES, FOREIGN, FRENCH, NOT_NAMES } from './names.js';
import { foldText } from './text.js';

type Lexicon = Record<'prenoms' | 'noms' | 'communes' | 'mots', Set<string>>;
let lexicon: Lexicon | null = null;
/** Chargé au premier usage (≈ 0,1 s), puis gardé en mémoire. */
const load = () => (lexicon ??= Object.fromEntries(gunzipSync(readFileSync(new URL('../data/lexique.gz', import.meta.url))).toString().split('\n').map((l) => { const i = l.indexOf(':'); return [l.slice(0, i), new Set(l.slice(i + 1).split(','))]; })) as Lexicon);

export type WordClass = {
  folded: string;
  /** Prénom attesté. */ first: boolean;
  /** Prénom courant, reconnu même s'il est aussi un mot (Rose, Pierre). */ common: boolean;
  /** Nom de famille attesté. */ last: boolean;
  /** Mot du français. */ word: boolean;
  town: boolean;
  /** Jamais un nom : civilités, mois, services, marques courantes. */ never: boolean;
};

export function classify(raw: string): WordClass {
  const l = load(), folded = foldText(raw).replace(/[.]$/, ''), parts = folded.split('-').filter(Boolean), bare = folded.replace(/^(?:[ldjmtscn]|qu)'/, '');
  return {
    folded,
    first: l.prenoms.has(folded) || FIRST_NAMES.has(folded) || (parts.length > 1 && l.prenoms.has(parts[0])),
    common: FIRST_NAMES.has(folded) || (parts.length > 1 && FIRST_NAMES.has(parts[0])),
    last: l.noms.has(folded) || (parts.length > 1 && parts.some((p) => l.noms.has(p) && !l.mots.has(p))),
    word: l.mots.has(bare) || (parts.length > 1 && parts.every((p) => l.mots.has(p))),
    town: l.communes.has(folded) || l.communes.has(folded.replace(/-/g, ' ')),
    never: NOT_NAMES.has(folded) || NOT_NAMES.has(bare),
  };
}

/** Un mot courant, seul, n'est pas la preuve d'un nom : « Responsable : Marketing », « Non ». */
export const plain = (value: string) => value.split(/[ \u00a0-]+/).filter(Boolean).every((w) => { const c = classify(w); return c.never || (c.word && !c.first) || FOREIGN.has(c.folded); });

const lean = (s: string) => { let fr = 0, other = 0; for (const m of s.slice(0, 20_000).matchAll(/\p{L}+/gu)) { const w = foldText(m[0]), a = FRENCH.has(w), b = FOREIGN.has(w); if (a && !b) fr++; else if (b && !a) other++; } return { fr, other }; };
/** Dit si un passage est écrit dans une autre langue que le français, ligne par ligne ; une ligne trop courte suit l'ensemble du texte. */
export function foreigner(text: string): (at: number) => boolean {
  const all = lean(text), whole = all.other > all.fr && all.other > 1, lines = new Map<number, boolean>();
  return (at) => {
    const start = text.lastIndexOf('\n', at - 1) + 1;
    let known = lines.get(start);
    if (known === undefined) {
      const end = text.indexOf('\n', start), { fr, other } = lean(text.slice(start, end < 0 ? undefined : end));
      lines.set(start, known = Math.max(fr, other) < 2 || fr === other ? whole : other > fr);
    }
    return known;
  };
}
