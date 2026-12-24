// Temps d'analyse et de recherche sur un gros dossier. node bench/scale.mjs [documents] [pages par document]
import { analyse, fold, occurrences, redactText } from '../dist/index.js';
const D = Number(process.argv[2] ?? 100), P = Number(process.argv[3] ?? 5), F = 'Alice Karim Soizic Paul Mehmet Claire Yann Fatou Jean Marie Loïc Inès'.split(' '), L = 'Guillou Benali Morvan Garnier Yilmaz Diallo Le-Roux Tran Petit Moreau Riou Keller Nowak Renard'.split(' ');
let k = 0; const who = () => `${F[k++ % F.length]} ${L[(k * 7) % L.length]}`;
const filler = "Conformément au règlement intérieur, la direction rappelle que les plannings sont affichés le vendredi et que toute absence doit être justifiée sous quarante-huit heures. ";
const texts = Array.from({ length: D }, (_, d) => Array.from({ length: P }, (_, p) => `${filler.repeat(9)}\n${who()} a rencontré Mme ${who()} le ${1 + (d % 28)}/03/2026. Contact : u${d}.${p}@exemple.fr, 06 12 34 ${10 + (d % 80)} ${10 + p}.\n`).join('')).map(String);
const time = async (n, f) => { const t = performance.now(), r = await f(); console.log(n.padEnd(28), `${Math.round(performance.now() - t)} ms`); return r; };
console.log(`${D} documents, ${D * P} pages, ${Math.round(texts.join('').length / 1000)} k caractères`);
const es = await time('analyse', () => analyse(texts)); console.log('entités', es.length);
const folded = await time('repli', () => texts.map(fold));
await time('contextes (tout × tout)', () => { let n = 0; for (const e of es) for (const f of folded) for (const v of [e.value, ...e.aliases]) n += occurrences(f, e.kind, v).length; return n; });
const rules = es.map((e) => ({ kind: e.kind, value: e.value, aliases: e.aliases, label: 'X', action: 'redact' }));
await time('caviardage du texte', () => texts.map((t) => redactText(t, rules)));
