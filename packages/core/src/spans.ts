type Span = { start: number; end: number };

/** Intervalles rangés par tranches de texte : trouver un chevauchement ne demande pas de tout relire. */
export class Spans<T extends Span> {
  private readonly slots = new Map<number, Set<T>>();
  private readonly order = new Map<T, number>();
  /** À rappeler après avoir agrandi un intervalle déjà rangé. */
  add(s: T) {
    if (!this.order.has(s)) this.order.set(s, this.order.size);
    for (let k = s.start >> 6; k <= Math.max(s.start, s.end - 1) >> 6; k++) { let set = this.slots.get(k); if (!set) this.slots.set(k, set = new Set()); set.add(s); }
    return s;
  }
  /** Intervalles qui chevauchent [start, end[, dans l'ordre d'ajout. */
  over(start: number, end: number): T[] {
    const out = new Set<T>();
    for (let k = start >> 6; k <= Math.max(start, end - 1) >> 6; k++) for (const s of this.slots.get(k) ?? []) if (start < s.end && s.start < end) out.add(s);
    return out.size < 2 ? [...out] : [...out].sort((a, b) => this.order.get(a)! - this.order.get(b)!);
  }
  covers(o: Span) { return this.over(o.start, o.end).some((s) => s.start <= o.start && s.end >= o.end); }
}
