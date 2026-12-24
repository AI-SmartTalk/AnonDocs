import { detect } from './detect.js';
import { Spans } from './spans.js';
import { compact, fold, foldText, occurrences } from './text.js';
import type { Leak, Rule } from './types.js';

const NUMERIC = new Set(['phone', 'iban', 'nir', 'siret', 'siren', 'card']);

/**
 * Attaque le document produit : cherche chaque valeur masquée sous toutes ses écritures, y compris collée ou coupée,
 * puis relance la détection pour signaler toute donnée au format certain que personne n'a examinée.
 */
export function findLeaks(outputs: { where: string; text: string }[], rules: Rule[]): Leak[] {
  const leaks: Leak[] = [], seen = new Set<string>();
  const kept = rules.filter((r) => r.action === 'keep');
  const push = (l: Leak) => { const k = `${l.kind}|${l.label}|${l.where}|${l.reason}|${l.value ?? ''}`; if (!seen.has(k)) { seen.add(k); leaks.push(l); } };
  for (const { where, text } of outputs) {
    const f = fold(text);
    // Les valeurs conservées sont ôtées avant de chercher les morceaux collés : garder une adresse n'aveugle pas le contrôle.
    let flat = compact(text);
    for (const k of kept) { const c = compact(k.value); if (c.length > 3) flat = flat.replaceAll(c, '|'); }
    // Mots collés (« DupontMartin ») ou lettres espacées (« D U P O N T »), remis à plat.
    const spaced = [...text.matchAll(/(?<!\p{L})\p{L}(?:[ \u00a0]+\p{L}){4,}(?!\p{L})/gu)].map((m) => compact(m[0])).join('|');
    const loose = fold(text.replace(/(\p{Ll})(?=\p{Lu})/gu, '$1 ').replace(/(?<!\p{L})\p{L}(?:[ \u00a0]\p{L}){3,}(?!\p{L})/gu, (s) => s.replace(/[ \u00a0]/g, '')));
    const keepRanges = new Spans();
    for (const k of kept) for (const v of [k.value, ...k.aliases]) for (const o of occurrences(f, k.kind, v, k.words)) keepRanges.add(o);
    const covered = (o: { start: number; end: number }) => keepRanges.covers(o);
    for (const r of rules) {
      if (r.action !== 'redact') continue;
      if ([r.value, ...r.aliases].some((v) => occurrences(f, r.kind, v, r.words).some((o) => !covered(o)))) { push({ kind: r.kind, label: r.label, where, reason: 'value' }); continue; }
      if (r.kind === 'person' && [r.value, ...r.aliases].some((v) => foldText(v).length > 3 && (occurrences(loose, 'person', v, r.words).length > occurrences(f, 'person', v, r.words).length || (compact(v).length > 4 && spaced.includes(compact(v)))))) { push({ kind: r.kind, label: r.label, where, reason: 'value' }); continue; }
      const c = r.kind === 'phone' ? compact(r.value).replace(/^(?:00)?33(?=[1-9]\d{8}$)|^0(?=[1-9]\d{8}$)/, '') : compact(r.value);
      if (!r.words?.includes(foldText(r.value)) && c.length >= (NUMERIC.has(r.kind) ? 9 : 8) && flat.includes(c)) push({ kind: r.kind, label: r.label, where, reason: 'value' });
    }
    // Une tabulation est un grand vide (souvent un passage masqué) : on n'enjambe pas ce vide pour former un nom.
    for (const d of detect(text.replace(/\t/g, '\n'))) if (d.confidence === 'certain' && !covered(d) && !/^\W*\[/.test(d.value)) {
      if (!rules.some((r) => [r.value, ...r.aliases].some((v) => compact(v) === compact(d.value)))) push({ kind: d.kind, label: 'non examiné', where, reason: 'pattern', value: d.value });
    }
  }
  return leaks;
}
