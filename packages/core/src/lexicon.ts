import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { FIRST_NAMES, NOT_NAMES } from './names.js';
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
