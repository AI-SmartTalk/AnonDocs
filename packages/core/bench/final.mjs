/**
 * Jeu final : noms, tournures et textes jamais consultés pendant l'écriture des règles. Il sert à publier un chiffre,
 * pas à régler la détection. Si une règle est un jour modifiée d'après ses résultats, il faut le remplacer.
 */
import { analyse, occurrences } from '../dist/index.js';
let seed = 777001; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648, pick = (a) => a[Math.floor(rnd() * a.length)];
const F = 'Bertille Enguerrand Capucine Tanguy Nolwenn Erwan Annick Josiane Régis Ghislaine Sandrine Ludovic Mégane Jordan Timothée Aïssatou Moussa Khadija Bilal Lina Kenza Burak Elif Linh Tuan Yan Sanjay Anjali Andriy Olena Mihai Zoran Ewa Tomasz João Mariana Matteo Francesca Greta Lars Efua Chidi Tiare Hina Dominique Pascal Lou Ange Iris Jade Mai-Linh Jean-Marc Marie-Hélène'.split(' ');
const L = 'Le Bihan|Le Dantec|Kerboul|Salaün|Gourvennec|Lagadec|Benyahia|Mansouri|Slimani|Bâ|Sow|Konaté|Arslan|Kaplan|Bui|Do|Huang|Zhao|Singh|Ionescu|Jovanović|Zielińska|Carvalho|Moreira|Romano|Gallo|Fischer|Becker|Boateng|Temaru|Texier|Rolland|Brunet|Carpentier|Roussel|Leblanc|Petitjean|Lefort|Marchand|Mercier|Pelletier|Tessier|Vallée|Dupuis|Carré|Royer|de Beauregard|d’Ornano|Van Damme|Da Costa|Le Gall-Morin'.split('|');
const T = [
  (p) => [`Suite à la plainte déposée par ${p.f} ${p.l}, une enquête a été ouverte.`, [p.l]],
  (p) => [`${p.f} n'a pas transmis son arrêt dans les délais.`, [p.f]],
  (p) => [`Mme ${p.l} et M. ${p.m} se sont excusés après la réunion.`, [p.l, p.m]],
  (p) => [`De : ${p.L} ${p.f}
Envoyé : lundi 9 mars 2026 18:02
À : ${p.M} ${p.g}
Objet : RE: horaires`, [p.l, p.m]],
  (p) => [`Coucou ${p.f} !
Tu as vu le message de ${p.g} ? Appelle ${p.h} stp.
Bises
${p.l}`, [p.f, p.g, p.h, p.l]],
  (p) => [`Points à revoir avec ${p.l} avant vendredi.`, [p.l]],
  (p) => [`${p.f} ${p.l}
Technicien de maintenance
Évaluation annuelle 2025`, [p.l]],
  (p) => [`le ${p.f} est encore arrivé à 10h, demande à ${p.g.toLowerCase()}`, [p.f, p.g]],
  (p) => [`Ont participé : ${p.f} ${p.l} (RH), ${p.g} ${p.m} (CSE).`, [p.l, p.m]],
  (p) => [`Collaborateur;Service;Solde
${p.f} ${p.l};Atelier;12
${p.M} ${p.g};Paie;4`, [p.l, p.m]],
  (p) => [`Le contrat conclu entre la société et ${p.f} ${p.l}, né à Lorient, prend fin ce jour.`, [p.l]],
  (p) => [`Nous avons reçu ${p.f} ${p.l} accompagnée de ${p.g} ${p.m}, déléguée syndicale.`, [p.l, p.m]],
  (p) => [`Tuteur : ${p.f} ${p.l}. Remplaçante : ${p.g}.`, [p.l, p.g]],
  (p) => [`D'après ${p.l}, c'est ${p.f} qui a fermé le magasin.`, [p.l, p.f]],
  (p) => [`${p.f} et ${p.g} ne se parlent plus depuis janvier.`, [p.f, p.g]],
];
const CLEAN = [
  "Le règlement intérieur est affiché dans la salle de pause. Toute absence doit être justifiée dans les quarante-huit heures auprès du secrétariat.",
  "Compte rendu du Comité : approbation du procès-verbal, bilan des accidents du travail, questions diverses. Prochaine séance en Mars.",
  "Objet : Avenant n° 2\nLa durée hebdomadaire est portée à 35 heures. Les autres clauses du Contrat demeurent inchangées.",
  "Livraison Rennes, départ 6 h, retour Quimper 17 h. Véhicule : Peugeot Boxer, plein à faire. Prévoir Gilet et Chaussures.",
  "Bonjour,\nVotre demande a bien été enregistrée. Le Support vous répondra sous deux jours.\nCordialement,\nL'équipe Informatique",
  "Grille d'évaluation : Autonomie, Rigueur, Ponctualité, Travail en équipe. Notation de 1 à 5. Commentaire du Responsable obligatoire.",
  "Conseil de prud'hommes de Brest, section Industrie. Audience de conciliation. Code du travail, article L. 1454-1.",
  "Fermeture estivale du 3 au 21 août. Astreinte assurée par la société Securitas. Numéro d'urgence affiché à l'accueil.",
];
const N = Number(process.argv[2] ?? 80), tot = { auto: 0, question: 0, manqué: 0, n: 0 }, miss = new Map();
for (const [k, t] of T.entries()) for (let i = 0; i < N; i++) {
  const l = pick(L), m = pick(L), [text, names] = t({ f: pick(F), g: pick(F), h: pick(F), l, m, L: l.toUpperCase(), M: m.toUpperCase() }), found = await analyse([text]);
  for (const n of names) {
    const hit = found.filter((e) => e.kind === 'person' && [e.value, ...e.aliases].some((v) => occurrences(v, 'person', n).length));
    const r = hit.some((e) => e.confidence !== 'possible') ? 'auto' : hit.length ? 'question' : 'manqué';
    tot[r]++; tot.n++; if (r === 'manqué') miss.set(k, [...(miss.get(k) ?? []), n]);
  }
}
const pc = (v) => `${(v / tot.n * 100).toFixed(1)} %`;
console.log(`${tot.n} mentions : ${pc(tot.auto)} masquées d'office, ${pc(tot.question)} en question, ${pc(tot.manqué)} manquées`);
let noise = 0; for (const t of CLEAN) noise += (await analyse([t])).filter((e) => e.kind === 'person').length;
console.log(`${noise} question(s) inutile(s) pour ${CLEAN.length} textes sans personne`);
if (process.argv.includes('--manques')) for (const [k, v] of miss) console.log(`tournure ${k + 1} : ${[...new Set(v)].join(', ')}`);
