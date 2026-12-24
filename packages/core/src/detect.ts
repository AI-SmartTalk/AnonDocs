import { FOREIGN, NOT_NAMES } from './names.js';
import { classify, foreigner, plain } from './lexicon.js';
import { CAP, GAP, NAME, PARTICLE, findPeople } from './people.js';
import { Spans } from './spans.js';
import { compact, fold, foldText, occurrences } from './text.js';
import type { Confidence, Detector, Entity, EntityKind, Finding } from './types.js';

// Clés de contrôle --------------------------------------------------------------------------------------------

export function luhn(digits: string) {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) { let d = +digits[digits.length - 1 - i]; if (i % 2) { d *= 2; if (d > 9) d -= 9; } sum += d; }
  return sum % 10 === 0;
}
export function ibanValid(iban: string) {
  const s = iban.replace(/\s/g, '').toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(s)) return false;
  let r = 0;
  for (const ch of s.slice(4) + s.slice(0, 4)) for (const d of /\d/.test(ch) ? ch : String(ch.charCodeAt(0) - 55)) r = (r * 10 + +d) % 97;
  return r === 1;
}
export function nirValid(nir: string) {
  const s = nir.replace(/[\s.]/g, '').toUpperCase();
  if (s.length !== 15) return false;
  const n = Number(s.slice(0, 13).replace('2A', '19').replace('2B', '18'));
  return 97 - (n % 97) === Number(s.slice(13));
}

// Motifs ------------------------------------------------------------------------------------------------------

const DATE = String.raw`(?:\d{1,2}[\/.-]\d{1,2}[\/.-]\d{2,4}|\d{1,2}(?:er)?\s+(?:janvier|février|fevrier|mars|avril|mai|juin|juillet|août|aout|septembre|octobre|novembre|décembre|decembre)\s+\d{4})`;
const WAY = String.raw`(?:rue|avenue|av\.|boulevard|bd\.?|place|chemin|impasse|allées?|route|quai|cours|square|passage|sentier|résidence|lotissement|faubourg|esplanade|lieu-dit)`;

type Rx = { kind: EntityKind; re: RegExp; group?: number; source: string; check?: (v: string) => Confidence | null; trim?: (v: string) => string };

const nameCheck = (base: Confidence) => (v: string): Confidence | null => {
  const words = foldText(v).split(/[ -]/);
  return words.every((w) => NOT_NAMES.has(w)) || compact(v).length < 2 ? null : base;
};

/** « 2 cours de français », « 5 square meters » : ces mots ne font une adresse qu'avec un nom propre ou un code postal. */
const LOOSE_WAY = /^\d+\D{0,10}?\s(?:place|chemin|route|quai|cours|square|passage|sentier|résidence)\s+(.*)$/isu;
const street = (v: string): Confidence => { const m = LOOSE_WAY.exec(v); return !m || /\d{5}/.test(v) || new RegExp(String.raw`^${PARTICLE}{0,3}(?:l['’])?\p{Lu}`, 'u').test(m[1]) ? 'certain' : 'possible'; };

const RULES: Rx[] = [
  { kind: 'email', source: 'format', re: /[\p{L}\p{N}._%+'-]{1,64}@[\p{L}\p{N}](?:[\p{L}\p{N}.-]{0,250}[\p{L}\p{N}])?\.\p{L}{2,24}/gu, check: () => 'certain' },
  { kind: 'iban', source: 'clé de contrôle', re: /(?<![\p{L}\p{N}])[A-Z]{2}\d{2}(?:[ \u00a0]?[A-Z0-9]){11,30}/gu, trim: trimIban, check: (v) => (ibanValid(v) ? 'certain' : /^(?:FR|BE|LU|DE|CH|ES|IT|NL|PT|GB|IE|MC)/.test(v) ? 'probable' : null) },
  { kind: 'nir', source: 'clé de contrôle', re: /(?<!\d)[1-478][ .\u00a0]?\d{2}[ .\u00a0]?(?:0[1-9]|1[0-2]|[2-9]\d)[ .\u00a0]?(?:\d{2}|2[AB])[ .\u00a0]?\d{3}[ .\u00a0]?\d{3}(?:[ .\u00a0/]?\d{2})?(?!\d)/gu, check: (v) => { const n = v.replace(/\D/g, '').length; return nirValid(v) ? 'certain' : n >= 14 ? 'probable' : null; } },
  { kind: 'siret', source: 'clé de contrôle', re: /(?<!\d)\d{3}[ \u00a0]?\d{3}[ \u00a0]?\d{3}[ \u00a0]?\d{5}(?!\d)/gu, check: (v) => (luhn(v.replace(/\D/g, '')) ? 'probable' : null) },
  { kind: 'siren', source: 'mention SIREN', re: /\b(?:SIREN|RCS)\b[^\d\n]{0,30}(\d{3}[ \u00a0]?\d{3}[ \u00a0]?\d{3})(?!\d)/gu, group: 1, check: () => 'probable' },
  { kind: 'card', source: 'clé de contrôle', re: /(?<!\d)[3-6]\d{3}(?:[ \u00a0-]?\d){9,15}(?!\d)/gu, check: (v) => { const d = v.replace(/\D/g, ''); return d.length >= 15 && d.length <= 19 && luhn(d) ? 'certain' : null; } },
  { kind: 'phone', source: 'format', re: /(?<![\d+])(?:(?:\+|00)33[ .\u00a0-]?(?:\(0\)[ .\u00a0-]?)?|0)[1-9](?:[ .\u00a0-]?\d{2}){4}(?!\d)/gu, check: () => 'certain' },
  { kind: 'phone', source: 'format', re: /(?<![\d+])\+(?!33)\d{1,3}(?:[ .\u00a0()-]{0,2}\d){7,12}(?!\d)/gu, check: () => 'probable' },
  { kind: 'birthdate', source: 'mention de naissance', re: new RegExp(String.raw`(?:n[ée]+(?:\(?e\)?)?\s+le|date\s+de\s+naissance|naissance)\s*:?\s*(${DATE})`, 'giu'), group: 1, check: () => 'certain' },
  { kind: 'address', source: 'format', re: new RegExp(String.raw`(?<!\d)\d{1,4}(?:\s?(?:bis|ter|quater|[A-D]))?,?\s+${WAY}\s+[^\n,;:.()]{2,60}(?:[,\s-]*\d{5}\s+\p{Lu}[\p{L}'’-]+(?:[ -]\p{Lu}[\p{L}'’-]+){0,4}(?:\s+cedex(?:\s+\d{1,2})?)?)?`, 'giu'), check: street },
  { kind: 'plate', source: 'format', re: /(?<![\p{L}\p{N}])[A-HJ-NP-TV-Z]{2}[ -]\d{3}[ -][A-HJ-NP-TV-Z]{2}(?![\p{L}\p{N}])/gu, check: () => 'probable' },
  { kind: 'ip', source: 'format', re: /(?<![\d.])(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)(?![\d.])/gu, check: () => 'possible' },
  { kind: 'person', source: 'civilité', re: new RegExp(String.raw`(?<![\p{L}\p{N}])(?:M\.|MM\.|Mr\.?|Mrs\.?|Ms\.?|Miss|Mme\.?|Mlle\.?|Monsieur|Madame|Mademoiselle|Ma[iî]tre|Me|Dr\.?|Docteur|Pr\.?|Professeur)${GAP}((?!l[ae][ \u00a0])${PARTICLE}{0,3}${NAME})`, 'gu'), group: 1, check: nameCheck('certain') },
  { kind: 'person', source: 'en-tête de message', re: new RegExp(String.raw`(?:^|\n|[;,])[ \t]*(?:(?:De|From|À|A|To|Cc|Cci|Bcc|Expéditeur|Destinataires?)[ \t]*:[ \t]*)?["']?(${NAME}|\p{Lu}[\p{L}'’-]+,[ ]*${CAP})["']?[ \t]*[<\[(][^\s<>@]+@`, 'gu'), group: 1, check: nameCheck('certain') },
  { kind: 'person', source: 'libellé', re: new RegExp(String.raw`(?:^|\n)[ \t]*(?:Nom(?:[ \t]+et[ \t]+prénoms?)?|Prénoms?|Prénom[ \t]+et[ \t]+nom|Signataire|Salariée?|Manager|Responsable|Contact|Rédacteur|Témoin|De|À|Cc|From|To)[ \t]*:[ \t]*(${NAME})[ \t]*(?=\n|$|[,;(<])`, 'gu'), group: 1, check: (v) => nameCheck(plain(v) ? 'possible' : 'probable')(v) },
];

function trimIban(v: string) {
  const chars = [...v];
  for (let n = chars.length; n >= 15; n--) { const s = chars.slice(0, n).join('').trimEnd(); if (ibanValid(s)) return s; }
  // Clé fausse (faute de frappe) : on garde les groupes chiffrés.
  return /^FR/.test(v) ? v.match(/^(?:[ \u00a0]?[A-Z0-9]){1,27}/u)![0].trimEnd() : v.trimEnd();
}

/** Suites sans fin (blancs, caractères collés) : neutralisées sans changer les positions, sinon une seule fige la détection. */
const calm = (text: string) => text.replace(/\s{41,}/g, (s) => `${s.slice(0, 20)}${'\u0001'.repeat(s.length - 40)}${s.slice(-20)}`).replace(/[^\s\u0001]{401,}/g, (s) => `${s.slice(0, 200)}${'\u0001'.repeat(s.length - 400)}${s.slice(-200)}`);

export function detect(input: string): Finding[] {
  const text = calm(input), out: Finding[] = [];
  for (const r of RULES) for (const m of text.matchAll(r.re)) {
    let value = r.group ? m[r.group] : m[0];
    let start = r.group ? m.index + m[0].indexOf(value, r.kind === 'person' ? 0 : Math.max(0, m[0].length - value.length - 1)) : m.index;
    if (r.trim) value = r.trim(value);
    const lead = value.length - value.trimStart().length;
    start += lead; value = value.trim();
    const confidence = r.check ? r.check(value) : 'probable';
    if (confidence) out.push({ kind: r.kind, value, start, end: start + value.length, confidence, source: r.source });
  }
  out.push(...findPeople(text));
  return dedupe(out);
}

const RANK: Record<Confidence, number> = { certain: 2, probable: 1, possible: 0 };

/** Deux détections qui se chevauchent : la plus sûre, puis la plus longue. */
function dedupe(list: Finding[]) {
  const kept: Finding[] = [], index = new Spans<Finding>();
  for (const f of [...list].sort((a, b) => RANK[b.confidence] - RANK[a.confidence] || (b.end - b.start) - (a.end - a.start))) {
    const clash = index.over(f.start, f.end)[0];
    if (!clash) kept.push(index.add(f));
    else if (clash.kind === f.kind && f.kind === 'person' && f.confidence !== 'possible' && f.start <= clash.start && f.end >= clash.end) index.add(Object.assign(clash, { value: f.value, start: f.start, end: f.end }));
  }
  return kept.sort((a, b) => a.start - b.start);
}

// Regroupement -------------------------------------------------------------------------------------------------

/** « Monsieur Jean Dupont » et « Jean Dupont » sont la même personne : la civilité n'appartient pas au nom. */
const CIVILITY = /^(?:(?:m|mm|mr|mme|mlle|dr|pr)\.?|me|monsieur|madame|mademoiselle|messieurs|mesdames|ma[iî]tre|docteur|professeur)[ \u00a0]+(?=\p{L})/iu;
const withoutCivility = (v: string) => { let s = v.trim(); while (CIVILITY.test(s)) s = s.replace(CIVILITY, ''); return s; };
const SHARED = 'plusieurs personnes possibles';
const INITIAL = /^\p{L}{1,2}\.$|^\p{L}$/u;
const nameWords = (v: string) => foldText(v.replace(/,/g, ' ')).split(' ').filter(Boolean);
const title = (s: string) => s.replace(/(^|[ -])(\p{L})/gu, (_, a, b) => a + b.toUpperCase());

/** « KERMARREC Soizic », « Morvan Claire » : le nom de famille est écrit en premier. */
function lastNameFirst(value: string) {
  const raw = value.trim().split(/[\s,]+/);
  if (raw.length !== 2) return false;
  const [a, b] = raw, caps = (s: string) => /^[\p{Lu}'’-]{2,}$/u.test(s);
  if (caps(a) !== caps(b)) return caps(a);
  const [x, y] = [classify(a), classify(b)];
  return y.first && !x.first;
}

/** Autres écritures d'un nom : ordre inversé, initiale, nom seul. */
export function personAliases(value: string): string[] {
  const w = lastNameFirst(value) ? (([a, ...b]) => [b.pop()!, a, ...b])(nameWords(value)) : nameWords(value);
  if (w.length < 2 || w.length > 8) return [];
  const first = w[0], last = w.slice(1).join(' '), out = new Set<string>([`${last} ${first}`, `${first} ${last}`, `${first[0]}. ${last}`, `${first[0]} ${last}`, `${last} ${first[0]}.`]);
  const surname = w.slice(1).filter((x) => x.length > 3 || w.length === 2).join(' ') || last;
  if (surname.length >= 3 && !NOT_NAMES.has(surname)) out.add(surname);
  if (w.length === 2 && last.length > 3) out.add(`${first[0]}${last}`); // Identifiant : jdupont.
  out.delete(foldText(value));
  return [...out];
}

/** Nom collé à une particule (« Müllers », « وأحمد ») : c'est le mot entier qu'il faut masquer. */
function whole(text: string, value: string) {
  const f = fold(text), v = foldText(value), at = v.length > 2 ? f.text.indexOf(v) : -1;
  if (at < 0) return null;
  let a = at, b = at + v.length;
  while (a > 0 && /\p{L}/u.test(f.text[a - 1])) a--;
  while (b < f.text.length && /\p{L}/u.test(f.text[b])) b++;
  return at - a > 4 || b - at - v.length > 4 ? null : text.slice(f.map[a], f.end[b - 1]);
}

/**
 * Regroupe les détections de tous les textes d'un dossier. Une même personne écrite « Jean Dupont », « DUPONT Jean »
 * ou « M. Dupont » devient une seule entité : une seule décision à prendre.
 */
export async function analyse(texts: string[], options: { detectors?: Detector[] } = {}): Promise<Entity[]> {
  const found: Omit<Finding, 'start' | 'end'>[] = [];
  for (const t of texts) {
    found.push(...detect(t));
    for (const d of options.detectors ?? []) for (const x of await d(t)) {
      // Un modèle peut inventer : on n'accepte que ce qui figure vraiment dans le texte.
      const value = occurrences(t, x.kind, x.value).length ? x.value.trim() : whole(t, x.value.trim());
      if (value && value.length >= 2) found.push({ kind: x.kind, value, confidence: x.confidence ?? 'possible', source: 'modèle local' });
    }
  }
  // prenom.nom@… révèle un nom : retenu seulement s'il est écrit quelque part.
  const folded = texts.map(fold);
  for (const e of found.filter((f) => f.kind === 'email')) {
    const m = /^(\p{L}{2,})[._-](\p{L}{2,})@/u.exec(e.value);
    if (!m || ['contact', 'info', 'service', 'no', 'ne'].includes(m[1].toLowerCase())) continue;
    const name = title(`${m[1]} ${m[2]}`);
    if (folded.some((f) => occurrences(f, 'person', name).length || occurrences(f, 'person', `${m[2]} ${m[1]}`).length)) found.push({ kind: 'person', value: name, confidence: 'certain', source: 'adresse e-mail' });
  }
  const groups = new Map<string, Entity>();
  const add = (key: string, f: Omit<Finding, 'start' | 'end'>) => {
    const g = groups.get(key);
    if (!g) { groups.set(key, { kind: f.kind, value: f.value.replace(/\s+/g, ' '), aliases: [], confidence: f.confidence, source: f.source }); return; }
    if (RANK[f.confidence] > RANK[g.confidence]) { g.confidence = f.confidence; g.source = f.source; }
  };
  // Une même écriture répétée mille fois ne compte qu'une fois, avec sa meilleure preuve.
  const best = new Map<string, Omit<Finding, 'start' | 'end'>>();
  for (const f of found) if (f.kind === 'person') { const b = best.get(f.value); if (!b || RANK[f.confidence] > RANK[b.confidence]) best.set(f.value, f); }
  const persons = [...best.values()].map((f) => ({ ...f, value: withoutCivility(f.value) })).sort((a, b) => nameWords(b.value).length - nameWords(a.value).length);
  const keys: string[][] = [];
  for (const p of persons) {
    const w = nameWords(p.value);
    if (!w.length) continue;
    if (w.length === 1) { // Nom seul : rattaché s'il ne correspond qu'à une personne connue.
      const match = keys.filter((k) => k.slice(1).includes(w[0]) || k[0] === w[0]);
      if (match.length === 1) { add(match[0].join('|'), p); const g = groups.get(match[0].join('|'))!; if (!g.aliases.includes(w[0]) && foldText(g.value) !== w[0]) g.aliases.push(w[0]); continue; }
      if (match.length > 1) { add(w.join('|'), { ...p, confidence: 'probable', source: SHARED }); continue; }
    }
    if (w.some((x) => INITIAL.test(x)) && w.some((x) => !INITIAL.test(x))) { // « C. Morvan » : Claire Morvan, si elle est la seule possible.
      const fits = keys.filter((k) => { const rest = [...k]; return k.length >= w.length && !k.some((x) => INITIAL.test(x)) && [...w].sort((a, b) => b.length - a.length).every((x) => { const i = rest.findIndex((y) => (INITIAL.test(x) ? y[0] === x[0] : y === x)); if (i < 0) return false; rest.splice(i, 1); return true; }); });
      if (fits.length === 1) { const g = groups.get(fits[0].join('|'))!; add(fits[0].join('|'), p); g.aliases.push(foldText(p.value)); continue; }
      if (fits.length > 1) { add(w.join('|'), { ...p, confidence: 'probable', source: SHARED }); continue; }
    }
    const same = keys.find((k) => k.length === w.length && k.every((x) => w.includes(x)));
    if (!same) keys.push(w);
    add((same ?? w).join('|'), p);
  }
  for (const g of groups.values()) g.aliases = [...new Set([...g.aliases, ...personAliases(g.value)])];
  // Écrit tel quel en minuscules et désigné comme un nom : ce n'est pas le mot courant.
  const lower = new Set([...best.keys()].filter((v) => v === v.toLowerCase()).map(foldText)), abroad = texts.some((t) => foreigner(t)(0));
  for (const g of groups.values()) {
    const words = [foldText(g.value), ...g.aliases].filter((v) => /^\p{L}+$/u.test(v) && !lower.has(v) && (abroad || FOREIGN.has(v) || classify(v).word));
    if (words.length) g.words = words;
  }
  // Une écriture qui peut désigner deux personnes (« Mme Martin » : Alice ou Anne ?) n'appartient à aucune : c'est une question à part.
  const people = [...groups.values()], owners = new Map<string, number>();
  for (const g of people) for (const v of new Set([foldText(g.value), ...g.aliases])) owners.set(v, (owners.get(v) ?? 0) + 1);
  const shared = [...owners].filter(([, n]) => n > 1).map(([v]) => v), several = new Set(shared);
  if (shared.length) {
    const own = new Set(people.map((g) => foldText(g.value))), full = people.flatMap((g) => [g.value, ...g.aliases]).filter((v) => !several.has(foldText(v)));
    for (const g of people) g.aliases = g.aliases.filter((v) => !several.has(v));
    const names = [...new Set(full.map(foldText))], spans = folded.map((f) => { const s = new Spans(); for (const v of names) for (const o of occurrences(f, 'person', v)) s.add(o); return s; });
    for (const v of shared.sort((a, b) => b.length - a.length)) {
      if (own.has(v)) { folded.forEach((f, i) => { for (const o of occurrences(f, 'person', v)) spans[i].add(o); }); continue; }
      const free = folded.flatMap((f, i) => occurrences(f, 'person', v).filter((o) => { if (spans[i].covers(o)) return false; spans[i].add(o); return true; }));
      if (free.length) groups.set(`?${v}`, { kind: 'person', value: title(v), aliases: [], confidence: 'probable', source: SHARED });
    }
  }
  for (const f of found) if (f.kind !== 'person') {
    const c = f.kind === 'phone' ? compact(f.value).replace(/^(?:0033|33)0?/, '').replace(/^0/, '') : compact(f.value);
    add(`${f.kind}:${c}`, f);
  }
  return [...groups.values()];
}
