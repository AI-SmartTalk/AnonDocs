import { classify, foreigner, plain, type WordClass } from './lexicon.js';
import { FOREIGN } from './names.js';
import { foldText } from './text.js';
import type { Confidence, Finding } from './types.js';

/** Un mot capitalisé, composé ou en capitales : Anne-Laure, O'Connor, D’Almeida, KERMARREC. */
export const CAP = String.raw`(?:\p{Lu}['’]\p{Lu}?|Mc|Mac)?\p{Lu}[\p{L}\p{M}'’]*(?:-\p{Lu}?[\p{L}\p{M}'’]+)*`;
export const PARTICLE = String.raw`(?:(?:de|du|des|la|le|van|von|der|den|di|da|do|dos|el|al|ben|bin|d['’])[ \u00a0]*)`;
export const GAP = String.raw`[ \u00a0]+`;
export const NAME = String.raw`${CAP}(?:${GAP}${PARTICLE}{0,3}${CAP}){0,3}`;

const LINKS = new Set(['de', 'du', 'des', 'la', 'le', 'van', 'von', 'der', 'den', 'di', 'da', 'do', 'dos', 'el', 'al', 'ben', 'bin', "d'"]);
const DETERMINERS = /(?:^|[^\p{L}])(?:le|la|les|l['’]|du|des|au|aux|un|une|ce|cet|cette|ces|notre|votre|nos|vos|leur|leurs|mon|ma|mes|son|sa|ses|chaque|tout|toute|dudit|ladite|ledit)[ \u00a0]*$/iu;
const PLACE_BEFORE = /(?:^|[^\p{L}])(?:à|a|de|d['’]|en|sur|vers|depuis|rue|avenue|place|site|ville|commune|agence)[ \u00a0]*$/iu;
const PLACE_AFTER = /^[ \u00a0]*(?:\(?\d{2,5}\)?|cedex)/iu;

const SUBJECT = /^[ \u00a0]+(?:(?:ne |n['’]|se |s['’]|me |m['’]|nous |vous |lui |leur |y |en )?)(?:a|est|était|avait|sera|aura|va|dit|demande|indique|précise|répond|confirme|refuse|accepte|propose|signale|rappelle|explique|souhaite|déclare|estime|pense|doit|peut|veut|prend|quitte|arrive|revient|remplace|travaille|semble|manque|commence|termine|reprend|assure|assurera|confirmera)(?![\p{L}])/u;

type Tok = { raw: string; start: number; end: number; link: boolean; c: WordClass };
const isCaps = (s: string) => /^[\p{Lu}'’-]{2,}$/u.test(s);
/** LibreOffice, SharePoint : une majuscule au milieu d'un mot trahit une marque (hors McDonald, D’Almeida, LeBlanc). */
const isBrand = (s: string) => !isCaps(s) && /\p{Ll}\p{Lu}/u.test(s.replace(/^(?:Mc|Mac|Le|De|La|Du)(?=\p{Lu})/u, '')) && !s.includes('-');

/** Noms de personnes sans indice explicite (civilité, libellé…). Un nom sûr est « probable », un doute est une question. */
export function findPeople(text: string): Finding[] {
  const out: Finding[] = [], foreign = foreigner(text);
  // Le lexique est français : dans une autre langue, un mot seul n'est plus qu'une question.
  const push = (start: number, end: number, confidence: Confidence, source: string) => { if (end > start) { const value = text.slice(start, end); out.push({ kind: 'person', value, start, end, confidence: !/\s/.test(value) && foreign(start) ? 'possible' : confidence, source }); } };
  const run = new RegExp(String.raw`(?<![\p{L}\p{N}@._/\\-])${CAP}(?:${GAP}${PARTICLE}{0,3}${CAP})*(?![\p{L}\p{N}@])`, 'gu');
  const known = (w: string, at: number) => { const c = classify(w); return FOREIGN.has(c.folded) && foreign(at) ? { ...c, never: true } : c; };
  for (const m of text.matchAll(run)) {
    const toks: Tok[] = [...m[0].matchAll(/d['’](?=\p{Lu})|[^\s]+/gu)].map((w) => ({ raw: w[0], start: m.index + w.index, end: m.index + w.index + w[0].length, link: LINKS.has(foldText(w[0])) && /^\p{Ll}/u.test(w[0]), c: known(w[0], m.index) }));
    // Découpe aux mots qui ne peuvent pas faire partie d'un nom ; le mot qui suit un prénom est gardé (« Capucine Page »).
    let seg: Tok[] = [];
    const flush = () => { while (seg.length && seg[seg.length - 1].link) seg.pop(); while (seg.length && seg[0].link) seg.shift(); if (seg.length) judge(seg); seg = []; };
    for (const [i, t] of toks.entries()) {
      if (t.link) { if (seg.length) seg.push(t); continue; }
      const prev = seg.findLast((x) => !x.link), afterFirst = !!prev && prev.c.first, next = toks[i + 1];
      // « Le Guen », « LE BRAS », « DE KERDREL » : particule en majuscule, gardée si la suite est un nom, ou suit un prénom.
      if (next && !next.link && LINKS.has(t.c.folded)) {
        const whole = classify(`${t.raw} ${next.raw}`);
        if (whole.last || afterFirst || (seg.length && seg[seg.length - 1].link) || (next.c.last && !next.c.word) || (isCaps(t.raw) && isCaps(next.raw) && !next.c.word)) { seg.push({ ...t, c: { ...t.c, never: false, word: false, last: whole.last } }, next.c.never || next.c.word ? { ...next, c: { ...next.c, never: false, last: true } } : next); toks[i + 1] = { ...next, link: false, c: { ...next.c, never: true }, raw: '' }; continue; }
      }
      if (!t.raw) continue;
      // « Capucine Page » : après un prénom, un mot courant est un nom, sauf civilité ou marque.
      if ((t.c.never && !(afterFirst && t.c.folded === 'page')) || isBrand(t.raw) || (t.c.word && !t.c.first && !t.c.last && !afterFirst)) { flush(); continue; }
      seg.push(t);
    }
    flush();
  }

  function judge(seg: Tok[]) {
    const names = seg.filter((t) => !t.link), start = seg[0].start, end = seg[seg.length - 1].end;
    const before = text.slice(Math.max(0, start - 24), start), opens = /(?:^|[\n\t.!?:;•·"«“(\[*>|–—-])[ \u00a0]*$/u.test(before) || start === 0;
    const pureFirst = names.some((t) => t.c.first && !t.c.word), first = names.some((t) => t.c.first), common = names.some((t) => t.c.common);
    const pureLast = names.some((t) => t.c.last && !t.c.word), unknown = names.some((t) => !t.c.first && !t.c.last && !t.c.word && !t.c.town && (!isCaps(t.raw) || t.raw.length > 6));
    const place = names.every((t) => t.c.town) && (PLACE_BEFORE.test(before) || PLACE_AFTER.test(text.slice(end, end + 8)));
    if (names.length > 1) {
      if ((pureFirst || common) && names.some((t) => !t.c.town || t.c.last || t.c.first)) return push(start, end, 'probable', 'prénom connu');
      if (place) return;
      // « Maire de Brest », « Syndicat du Finistère » : une fonction et un lieu.
      const lastTok = seg[seg.length - 1], link = seg[seg.length - 2];
      if (!first && link?.link && /^(?:de|du|d['’])$/.test(link.raw) && lastTok.c.town && names[0].c.word) return;
      if (first || pureLast || unknown) return push(start, end, 'possible', 'nom probable');
      if (!opens && !DETERMINERS.test(before)) return push(start, end, 'possible', 'mots capitalisés');
      return;
    }
    const c = names[0].c, caps = isCaps(names[0].raw);
    if (names[0].raw.length < 2 || (caps && names[0].raw.length < 3)) return;
    // Seul sur sa ligne ou dans sa cellule, en capitales : « RESPONSABLE⏎FONTAINE ».
    const alone = /(?:^|[\n\t|;])[ \u00a0]*$/.test(before) && /^[ \u00a0]*(?:[\n\t|;]|$)/.test(text.slice(end, end + 8));
    if (place && !c.common) return;
    if (c.first && !c.word) return push(start, end, caps && !c.common ? 'possible' : 'probable', 'prénom connu');
    if (c.common) { if (!DETERMINERS.test(before)) push(start, end, 'possible', 'prénom ou mot'); return; }
    if ((c.last && !c.word) || unknown) { if (!(c.town && !c.last)) push(start, end, 'possible', 'nom inconnu'); return; }
    // « Page demande si… » : en français, un nom commun sans article n'ouvre pas une phrase suivi d'un verbe.
    if (opens && !caps && (c.last || c.first) && (SUBJECT.test(text.slice(end, end + 24)) || /^[ \u00a0]+et[ \u00a0]+\p{Lu}\p{Ll}/u.test(text.slice(end, end + 8)))) return push(start, end, 'possible', 'sujet de la phrase');
    if (alone && c.last && (caps || /[\t|;]/.test(before + text.slice(end, end + 4)))) return push(start, end, 'possible', 'nom ou mot');
    if ((c.last || c.first) && !opens && !caps && !DETERMINERS.test(before) && !c.town) push(start, end, 'possible', 'mot capitalisé');
  }

  const rule = (re: RegExp, sure: Confidence, source: string, ok: (v: string) => boolean = () => true) => {
    for (const m of text.matchAll(re)) { const at = m.index + m[0].lastIndexOf(m[1]); if (!m[1].split(/\s+/).every((w) => classify(w).never) && ok(m[1])) push(at, at + m[1].length, plain(m[1]) ? 'possible' : sure, source); }
  };
  // J. Dupont, J.-P. Le Guen. « L. 1232-1 » et « C. trav. » ne sont pas suivis d'un nom capitalisé.
  rule(new RegExp(String.raw`(?<![\p{L}\p{N}.])(\p{Lu}[\p{Ll}]?\.(?:[ \u00a0]?-?\p{Lu}\.)*[ \u00a0]*${PARTICLE}{0,3}${CAP}(?:${GAP}${PARTICLE}{0,3}${CAP}){0,2})`, 'gu'), 'probable', 'initiale', (v) => !/^(?:M|MM|Mr|Dr|Pr|Me)\./.test(v) && !/^\p{Lu}\.[ \u00a0]*(?:Code|Article|Annexe|Section|Chapitre|Titre|Partie|Point)\b/u.test(v));
  rule(new RegExp(String.raw`(?:^|\n|[.!?][ ])[ \t]*(?:Bonjour|Bonsoir|Salut|Hello|Hi|Dear|Coucou|Ch[eè]re?s?|Merci|Hey|Re)[ ,]+(${NAME})(?=[ \t]*(?:[,!.\n]|$))`, 'gu'), 'probable', 'salutation');
  // Signature : la ligne qui suit la formule de politesse.
  rule(new RegExp(String.raw`(?:^|\n)[^\n]{0,40}(?:[Cc]ordialement|[Ss]alutations|[Bb]ien à (?:vous|toi)|[Mm]erci(?: d['’]avance| par avance)?|[Bb]onne (?:journée|soirée|réception)|[Àà] (?:bientôt|demain|plus)|[Bb]ises|A\+)[ ,.!]*\n+[ \t]*(${PARTICLE}{0,3}${NAME})[ \t]*(?=\n|$)`, 'gu'), 'probable', 'signature');
  // « Absents : Fontaine, de Kerdrel et Berger. », « Validé par Rivière » : l'intitulé dit qu'il s'agit de personnes, même si le nom est un mot.
  const ONE = String.raw`${PARTICLE}{0,3}${NAME}`, SEP = String.raw`(?:[ \u00a0]*[,;/][ \u00a0]*|[ \u00a0]+et[ \u00a0]+)`;
  const roll = new RegExp(String.raw`(?<![\p{L}])(?:(?:[Pp]résente?s?|[Aa]bsente?s?|[Ee]xcusée?s?|[Pp]articipante?s?|[Tt]émoi(?:ns?|gnages?)(?: recueillis)?|[Ii]nvitée?s?|[Dd]estinataires?|[Ss]ignataires?|[Rr]édact(?:eur|rice)|[Ii]nterlocut(?:eur|rice)s?)[ \u00a0]*:[ \u00a0]*|(?:[Vv]alidée?|[Rr]édigée?|[Ss]ignée?|[Éé]tablie?|[Aa]pprouvée?|[Vv]ue?|[Tt]ransmise?|[Rr]emplacée?|[Ss]ignalée?|[Éé]crite?) par[ \u00a0]+)(${ONE}(?:${SEP}${ONE})*)`, 'gu');
  for (const m of text.matchAll(roll)) {
    let at = m.index + m[0].length - m[1].length;
    for (const part of m[1].split(new RegExp(`(${SEP})`, 'u'))) {
      const words = part.split(/[ \u00a0]+/).filter((w) => /^\p{Lu}/u.test(w)).map(classify);
      if (words.length && part.length > 1 && !words.some((c) => c.never) && !part.split(/[ \u00a0]+/).some((w) => isBrand(w) || (isCaps(w) && w.length < 4)) && words.some((c) => c.last || c.first || c.common || (!c.word && !c.town))) push(at, at + part.length, words.some((c) => c.first && !c.word) ? 'probable' : 'possible', 'liste de personnes');
      at += part.length;
    }
  }
  // « le binôme Awa/Paolo » : deux prénoms ou noms séparés par une barre. « Nantes/Brest » et « RH/Paie » n'en sont pas.
  for (const m of text.matchAll(new RegExp(String.raw`(?<![\p{L}\p{N}@._/\\-])(${CAP})[ ]?/[ ]?(${CAP})(?![\p{L}\p{N}@./])`, 'gu'))) {
    const a = classify(m[1]), b = classify(m[2]), human = (c: WordClass) => !c.never && (c.first || c.common || (c.last && !c.word)), sure = (c: WordClass) => c.first && !c.word;
    // Un prénom sûr suffit : « Kofi/Rajesh », l'autre peut être inconnu du lexique.
    const fits = (c: WordClass) => human(c) || (!c.never && !c.word && !c.town);
    if (!((human(a) && fits(b)) || (human(b) && fits(a))) || (a.town && b.town) || isBrand(m[1]) || isBrand(m[2])) continue;
    const s2 = m.index + m[0].length - m[2].length, level: Confidence = sure(a) || sure(b) ? 'probable' : 'possible';
    push(m.index, m.index + m[1].length, level, 'prénoms accolés'); push(s2, s2 + m[2].length, level, 'prénoms accolés');
  }
  // [14:32] Karim: … ou « 12/03/2026, 14:32 - Karim Benali : … »
  rule(new RegExp(String.raw`(?:^|\n)[ \t]*\[?(?=[\d/.,: h-]{0,18}(?:\d{1,2}[:h]\d{2}|\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}))[\d/.,: h-]{4,24}\]?[ \t-]*(${NAME})[ \t]*:`, 'gu'), 'certain', 'auteur de message');

  // Messages écrits sans majuscules : « kelly kowalczyk est en retard », « demande à karim ».
  const low = /(?<![\p{L}\p{N}@._/'’-])(\p{Ll}[\p{Ll}'’-]{2,})(?![\p{L}\p{N}@_])/gu;
  const lows = [...text.matchAll(low)];
  for (let i = 0; i < lows.length; i++) {
    const m = lows[i], c = classify(m[1]);
    if (!c.first || c.never || (c.word && !c.last) || (FOREIGN.has(c.folded) && foreign(m.index))) continue;
    const s = m.index, tail = new RegExp(String.raw`^[ \u00a0]+((?:${PARTICLE}){0,3}\p{Ll}[\p{Ll}'’-]+)`, 'u').exec(text.slice(s + m[1].length, s + m[1].length + 48));
    const next = tail ? classify(tail[1].split(/[ \u00a0]+/).at(-1)!) : null;
    const named = !!next && !next.never && ((next.last && !next.word) || (!next.word && !next.town) || (next.last && !c.word && /^[ \u00a0]+(?:est|a|n['’]|ne|m['’]|dit|sera|était|va|doit|veut|peut|,)/u.test(text.slice(s + m[1].length + tail![0].length))));
    if (named) push(s, s + m[1].length + tail![0].length, 'possible', 'nom sans majuscule');
    else if (!c.word) push(s, s + m[1].length, 'possible', 'prénom sans majuscule');
  }
  return [...out, ...columns(text)];
}

const HEAD_LAST = /^(?:nom|noms|nom de famille|nom d'usage|nom usuel|patronyme|nom salarie|nom du salarie)$/, HEAD_FIRST = /^(?:prenom|prenoms|prenom usuel)$/;
const HEAD_FULL = /^(?:nom (?:et|&|\/)? ?prenoms?|nom prenoms?|prenom (?:et )?nom|salaries?|collaborateurs?|employes?|participants?|manager|responsable|superieur hierarchique|n\+1|interlocuteur|beneficiaire|titulaire|signataire|temoin|auteur|expediteur|destinataires?|redacteur|evaluateur)$/;

/** Tableaux : l'intitulé de la colonne dit ce que contient chaque cellule. Séparateurs : tabulation ou point-virgule. */
function columns(text: string): Finding[] {
  const out: Finding[] = [];
  for (const sep of ['\t', ';']) {
    let heads: ('last' | 'first' | 'full' | null)[] | null = null, offset = 0;
    for (const line of text.split('\n')) {
      const cells: { v: string; at: number }[] = []; let at = offset;
      for (const c of line.split(sep)) { const lead = c.length - c.trimStart().length; cells.push({ v: c.trim().replace(/^"|"$/g, ''), at: at + lead + (/^\s*"/.test(c) ? 1 : 0) }); at += c.length + 1; }
      offset += line.length + 1;
      if (cells.length < 2) { heads = null; continue; }
      const kinds = cells.map(({ v }) => { const f = foldText(v); return HEAD_LAST.test(f) ? 'last' as const : HEAD_FIRST.test(f) ? 'first' as const : HEAD_FULL.test(f) ? 'full' as const : null; });
      if (kinds.some(Boolean)) { heads = kinds; continue; }
      if (!heads) continue;
      for (let i = 0; i < cells.length; i++) {
        const kind = heads[i], { v, at: s } = cells[i];
        if (!kind || !/\p{L}{2}/u.test(v) || /\d/.test(v) || v.length > 60) continue;
        const pair = kind !== 'full' && heads[i + 1] && heads[i + 1] !== kind && heads[i + 1] !== 'full' && /\p{L}{2}/u.test(cells[i + 1]?.v ?? '');
        // « Page » est un vrai nom dès que le prénom est dans la colonne voisine ; seul, un mot de service est ignoré.
        if (!pair && v.split(/[ -]/).every((w) => classify(w).never)) continue;
        const end = pair ? cells[i + 1].at + cells[i + 1].v.length : s + v.length;
        out.push({ kind: 'person', value: text.slice(s, end), start: s, end, confidence: kind === 'full' && !pair && plain(v) ? 'possible' : 'certain', source: 'colonne du tableau' });
        if (pair) i++;
      }
    }
  }
  return out;
}
