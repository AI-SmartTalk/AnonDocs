// Mesure du rappel sur des écrits RH fictifs. `npm run bench`. Tirage fixe : deux exécutions donnent le même résultat.
// auto = masqué d'office ou proposé avec confiance ; question = au moins posé à une personne ; manqué = jamais signalé.
import { analyse, fold, occurrences } from '../dist/index.js';
let seed = 20261224; const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648), pick = (a) => a[Math.floor(rnd() * a.length)];
const FIRST = 'Aurélie Yann Maëlle Soizic Gwenaël Nolwenn Karim Fatoumata Mamadou Ousmane Aïcha Yasmine Mehmet Elif Nguyen Linh Wei Xiaoming Priya Rajesh Svetlana Dmitri Agnieszka Tomasz João Inês Loïc Enzo Timéo Kenza Sékou Djibril Ibtissem Rachida Thibault Capucine Maximilien Oriane Swann Lubin Zoé Anaëlle Killian Jordan Kelly Brandon Océane Titouan Ewen Rozenn Hadrien Côme Ambre Lilou Noa Eliott Marie-Thérèse Jean-Luc Pierre-Yves Anne-Laure'.split(' ');
const LAST = 'Le Guen|Kermarrec|Quéméneur|Abgrall|Benali|El Amrani|Diallo|Traoré|Coulibaly|Yilmaz|Tran|Zhang|Patel|Ivanova|Kowalczyk|Ferreira|da Silva|de Kerdrel|Petit|Leblanc|Boulanger|Marchand|Rousseau|Garnier|Fontaine|Chevallier|Dos Santos|N’Diaye|O’Connor|Mc Allister|Saint-Martin|Bon|Roy|Page|Blanc|Lefort|Carpentier|Berger|Poisson|Lamour|Van den Berg|Haddad|Schneider|Müller|Lopez|Moreau-Vidal|Prigent|Tanguy|Le Bras|Jaouen'.split('|');
const person = () => { const f = pick(FIRST), l = pick(LAST); return { f, l, U: l.toUpperCase() }; };
// [genre, gabarit, ce qui doit disparaître]
const T = [
  ['civilité', (p) => `Entretien mené par Mme ${p.l} le 12 mars.`, (p) => [p.l]],
  ['civilité', (p) => `Monsieur ${p.f} ${p.l} a été convoqué par courrier recommandé.`, (p) => [p.l]],
  ['prose', (p) => `Le poste a été confié à ${p.f} ${p.l} après réorganisation du service.`, (p) => [p.l]],
  ['prose', (p) => `Selon ${p.f} ${p.l}, les objectifs n'ont jamais été communiqués.`, (p) => [p.l]],
  ['début de phrase', (p) => `La réunion a commencé à 9 h. ${p.f} ${p.l} a rappelé les consignes.`, (p) => [p.l]],
  ['début de phrase', (p) => `${p.f} ${p.l} indique ne pas avoir reçu le planning.`, (p) => [p.l]],
  ['prénom seul', (p) => `Je confirme que ${p.f} était absent mardi matin.`, (p) => [p.f]],
  ['prénom seul', (p) => `${p.f} m'a dit qu'il ne reviendrait pas.`, (p) => [p.f]],
  ['nom en capitales', (p) => `Étaient présents : ${p.U} ${p.f}, responsable d'atelier.`, (p) => [p.l]],
  ['nom en capitales', (p) => `RESPONSABLE HIÉRARCHIQUE\n${p.U}\nService logistique`, (p) => [p.l]],
  ['liste', (p) => `Participants\n- ${p.f} ${p.l}\n- le délégué syndical`, (p) => [p.l]],
  ['liste', (p) => `Copie : ${p.f} ${p.l} ; direction des ressources humaines`, (p) => [p.l]],
  ['tableau', (p) => `Matricule\tNom\tPrénom\tService\n004512\t${p.U}\t${p.f}\tExpédition`, (p) => [p.l, p.f]],
  ['tableau', (p) => `${p.l}\t${p.f}\t35 h\tCDI`, (p) => [p.l, p.f]],
  ['message', (p) => `${p.f.toLowerCase()} ${p.l.toLowerCase()} est encore en retard ce matin`, (p) => [p.l]],
  ['message', (p) => `[14:32] ${p.f}: tu peux me remplacer demain ?`, (p) => [p.f]],
  ['message', (p) => `Salut ${p.f},\nJe te transfère le mail.`, (p) => [p.f]],
  ['signature', (p) => `Cordialement,\n${p.f} ${p.l}\nChargée de paie`, (p) => [p.l]],
  ['signature', (p) => `Bien à vous\n\n${p.f[0]}. ${p.l}`, (p) => [p.l]],
  ['initiales', (p) => `Le manager (${p.f[0]}. ${p.l}) a validé la demande.`, (p) => [p.l]],
];
// Jeu de contrôle : ni ces noms ni ces tournures n'ont servi à régler les règles. Ne pas l'utiliser pour les ajuster.
const FIRST2 = 'Ludivine Gaëtan Bérengère Marcelline Hippolyte Solenne Tugdual Ronan Bleuenn Abdoulaye Mariam Hamza Souleymane Nour Rayan Baris Zeynep Minh Thuy Jun Mei Arjun Deepika Oksana Yevhen Katarzyna Piotr Tiago Beatriz Giulia Lorenzo Heidi Jürgen Kwame Chiamaka Tevita Moana Teiva Eloane Naël Malone Ysée Louison Gabin Léonie Violette Prune Olive Jean-Baptiste Marie-Christine Anne-Sophie Victoire'.split(' ');
const LAST2 = 'Guillou|Riou|Corre|Bodénès|Mescam|Bouzid|Cherif|Ould Ahmed|Keïta|Sissoko|Ndiaye|Demir|Öztürk|Pham|Huynh|Liu|Sharma|Shevchenko|Nowak|Wiśniewski|Pereira|Almeida Costa|Ricci|Esposito|Schmitt|Keller|Mensah|Okonkwo|Tehei|Lemoine|Charpentier|Masson|Meunier|Sauvage|Lebrun|Legrand|Joly|Colin|Vasseur|Renard|Loiseau|Dubois|Forestier|Delacroix|de La Rochefoucauld|du Plessis|Le Roux|Le Floc’h|L’Hostis|Bertrand-Dupuis|Saint-Georges|Bienvenu|Court|Fort|Lallemand'.split('|');
const T2 = [
  ['disciplinaire', (p) => `Le 4 février, vers 15 h, vous avez eu une altercation avec votre collègue ${p.f} ${p.l} devant témoins.`, (p) => [p.l]],
  ['disciplinaire', (p) => `Votre supérieure, Madame ${p.f} ${p.l}, vous a demandé de regagner votre poste.`, (p) => [p.l]],
  ['évaluation', (p) => `Points forts : esprit d'équipe, bonne entente avec ${p.f} et le reste de l'atelier.`, (p) => [p.f]],
  ['évaluation', (p) => `Évaluateur : ${p.U} ${p.f}\nDate : 12/01/2026`, (p) => [p.l]],
  ['courriel', (p) => `Le mar. 3 mars 2026 à 09:12, ${p.f} ${p.l} a écrit :\n> Merci de faire le point.`, (p) => [p.l]],
  ['courriel', (p) => `Hello,\nTu peux voir ça avec ${p.f} ? Sinon je demande à ${p.l}.\nA+`, (p) => [p.f, p.l]],
  ['courriel', (p) => `Merci d'avance\n${p.f}`, (p) => [p.f]],
  ['messagerie', (p) => `${p.f} ${p.l}, 10:41\nok pour moi`, (p) => [p.l]],
  ['messagerie', (p) => `franchement ${p.f.toLowerCase()} abuse, il a encore pris ma place`, (p) => [p.f]],
  ['compte rendu', (p) => `Excusés : ${p.f} ${p.l} (maladie), direction.`, (p) => [p.l]],
  ['compte rendu', (p) => `${p.l} demande si les plannings seront affichés plus tôt.`, (p) => [p.l]],
  ['compte rendu', (p) => `La question de ${p.f} ${p.l} concernant les congés est reportée.`, (p) => [p.l]],
  ['planning', (p) => `Équipe\tLundi\tMardi\n${p.f} ${p.l}\tMatin\tRepos`, (p) => [p.l]],
  ['planning', (p) => `Salarié;Contrat;Heures\n${p.U} ${p.f};CDI;35`, (p) => [p.l]],
  ['juridique', (p) => `ENTRE LES SOUSSIGNÉS : la société et ${p.f} ${p.U}, demeurant à Brest,`, (p) => [p.l]],
  ['juridique', (p) => `Attestation de témoin. Je soussigné(e) ${p.l} ${p.f}, déclare avoir vu les faits.`, (p) => [p.l]],
];
// Texte sans aucune personne : chaque question posée ici est du temps perdu.
const CLEAN2 = ["La Médecine du travail a rendu un Avis d'inaptitude. Le Service Santé au Travail de Lorient propose un aménagement : Télétravail deux jours par semaine.", "Accord d'entreprise du 3 juin relatif au Télétravail. Article 4 - Indemnité. Les Représentants du personnel ont signé.", "Objet : Mise à pied à titre conservatoire\nLettre remise en main propre contre décharge\nNous envisageons une sanction pouvant aller jusqu'au Licenciement pour Faute Grave.", "Entrepôt Nord\tQuai 3\tCamion Renault\nRéception\tPalettes\tContrôle Qualité", "Conformément à l'article L. 1232-2 du Code du travail et à la Loi Travail, le Syndicat CFDT de Loire-Atlantique et la CGT Finistère sont informés.", "Formation Sauveteur Secouriste du Travail à Rennes, Habilitation Électrique, Permis Cariste. Budget : Noël, Pâques, Toussaint."];
const CLEAN = ["La Direction des Ressources Humaines rappelle que le Code du travail impose un entretien préalable. Le Conseil de prud'hommes de Brest a été saisi en Janvier.", "Conformément à la Convention collective de la Métallurgie, la Société Atelier Lumière verse une prime de 200 euros. Le site de Quimper ferme à 18 h.", "Compte rendu du Comité Social et Économique. Ordre du jour : Budget, Sécurité, Questions diverses. Le logiciel Excel sera remplacé par LibreOffice.", "Bulletin de paie\nPériode : Mars 2026\nEmploi : Agent de maîtrise\nCotisations Assurance Maladie, Retraite Complémentaire, URSSAF Bretagne.", "Avertissement. Vous avez quitté votre poste sans autorisation le Lundi 4 mai. Nous vous rappelons les dispositions du Règlement Intérieur."];
const control = process.argv.includes('--controle'), N = Number(process.argv.find((a, i) => /^\d+$/.test(a) && process.argv[i - 1] !== '--seuil') ?? 40), stat = {}, misses = {};
for (const [genre, tpl, targets] of control ? T2 : T) for (let i = 0; i < N; i++) {
  const p = control ? ((f, l) => ({ f, l, U: l.toUpperCase() }))(pick(FIRST2), pick(LAST2)) : person(), text = tpl(p), es = (await analyse([text])).filter((e) => e.kind === 'person'), f = fold(text);
  const cover = (list) => { const c = new Set(); for (const e of list) for (const v of [e.value, ...e.aliases]) for (const o of occurrences(f, 'person', v)) for (let k = o.start; k < o.end; k++) c.add(k); return c; };
  const auto = cover(es.filter((e) => e.confidence !== 'possible')), all = cover(es);
  for (const t of targets(p)) {
    const at = text.toLowerCase().indexOf(t.toLowerCase()), full = (c) => [...t].every((ch, k) => !/\p{L}/u.test(ch) || c.has(at + k));
    const s = (stat[genre] ??= { n: 0, auto: 0, question: 0, manqué: 0 }); s.n++;
    if (full(auto)) s.auto++; else if (full(all)) s.question++; else { s.manqué++; (misses[genre] ??= []).push(text.replace(/\n/g, '⏎').replace(/\t/g, '⇥').slice(0, 90)); }
  }
}
const tot = { n: 0, auto: 0, question: 0, manqué: 0 }; for (const s of Object.values(stat)) for (const k in tot) tot[k] += s[k];
console.table(Object.fromEntries([...Object.entries(stat), ['TOTAL', tot]].map(([k, s]) => [k, { cas: s.n, 'auto %': Math.round(s.auto / s.n * 100), 'question %': Math.round(s.question / s.n * 100), 'manqué %': +(s.manqué / s.n * 100).toFixed(1) }])));
let noise = 0; for (const t of control ? CLEAN2 : CLEAN) { const es = (await analyse([t])).filter((e) => e.kind === 'person'); noise += es.length; if (es.length) console.log('bruit :', es.map((e) => `${e.value} (${e.confidence})`).join(', ')); }
console.log(`Questions inutiles : ${noise} pour ${(control ? CLEAN2 : CLEAN).length} paragraphes sans personne`);
if (process.argv.includes('--manques')) for (const [g, m] of Object.entries(misses)) console.log(g, '\n  ' + [...new Set(m)].slice(0, 6).join('\n  '));

// Garde-fou : --seuil 4 échoue si plus de 4 % des mentions sont manquées.
const k = process.argv.indexOf('--seuil'); if (k > 0 && tot.manqué / tot.n * 100 > Number(process.argv[k + 1])) { console.error('Rappel insuffisant'); process.exit(1); }
