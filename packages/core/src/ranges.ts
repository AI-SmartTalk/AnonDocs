import { Spans } from './spans.js';
import { fold, occurrences, type Folded } from './text.js';
import type { Range, Rule } from './types.js';

/**
 * Passages à masquer dans un texte. Une valeur conservée volontairement protège le passage qu'elle couvre ; en cas de
 * chevauchement, l'écriture la plus longue gagne (« Jean Dupont » conservé, « Dupont » masqué ailleurs).
 */
export function redactionRanges(input: string | Folded, rules: Rule[]): Range[] {
  const f = typeof input === 'string' ? fold(input) : input;
  const all: (Range & { action: Rule['action'] })[] = [];
  for (const r of rules) for (const v of [r.value, ...r.aliases]) for (const o of occurrences(f, r.kind, v, r.words)) all.push({ ...o, label: r.label, action: r.action });
  all.sort((a, b) => (b.end - b.start) - (a.end - a.start) || (a.action === 'redact' ? -1 : 1));
  const taken: typeof all = [], index = new Spans<(typeof all)[number]>();
  for (const o of all) {
    const over = index.over(o.start, o.end);
    if (!over.length) taken.push(index.add(o));
    else if (o.action === 'redact') { // Reste d'un passage à masquer qui dépasse d'un autre passage masqué.
      if (over.every((t) => t.action === 'redact')) { const t = over[0]; t.start = Math.min(t.start, o.start); t.end = Math.max(t.end, o.end); index.add(t); }
    }
  }
  return taken.filter((t) => t.action === 'redact').sort((a, b) => a.start - b.start).reduce<Range[]>((acc, t) => {
    const last = acc.at(-1);
    if (last && t.start < last.end) last.end = Math.max(last.end, t.end); else acc.push({ start: t.start, end: t.end, label: t.label });
    return acc;
  }, []);
}

export function redactText(text: string, rules: Rule[]) {
  let out = '', at = 0;
  const ranges = redactionRanges(text, rules);
  for (const r of ranges) { out += `${text.slice(at, r.start)}[${r.label}]`; at = r.end; }
  return { text: out + text.slice(at), count: ranges.length };
}
