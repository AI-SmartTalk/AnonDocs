import { describe, expect, it } from 'vitest';
import { analyse, detect, ibanValid, nirValid, redactText } from '../src/index.js';
import { rule } from './helpers.js';
const of = (t: string, kind: string) => detect(t).filter((f) => f.kind === kind).map((f) => f.value);

describe('détection', () => {
  it('vérifie les clés de contrôle', () => {
    expect(ibanValid('FR14 2004 1010 0505 0001 3M02 606')).toBe(true);
    expect(ibanValid('FR14 2004 1010 0505 0001 3M02 607')).toBe(false);
    const base = 2850578006084, key = 97 - (base % 97);
    expect(nirValid(`${base}${String(key).padStart(2, '0')}`)).toBe(true);
  });
  it('arrête un IBAN avant le mot suivant', () => { expect(of('IBAN FR14 2004 1010 0505 0001 3M02 606 BIC PSSTFRPP', 'iban')).toEqual(['FR14 2004 1010 0505 0001 3M02 606']); });
  it.each(['06 12 34 56 78', '0612345678', '+33 6 12 34 56 78', '+33 (0)6.12.34.56.78', '06-12-34-56-78'])('téléphone %s', (n) => { expect(of(`Tél. : ${n}.`, 'phone')).toEqual([n]); });
  it('adresse complète', () => { expect(of('Domicilié 12 bis, rue des Lilas 79300 Bressuire, il', 'address')).toEqual(['12 bis, rue des Lilas 79300 Bressuire']); });
  it('date de naissance seule, pas les autres dates', () => { expect(of('Née le 12/03/1985, embauchée le 01/09/2019', 'birthdate')).toEqual(['12/03/1985']); });
  it.each([['Monsieur Yannis Kervadec a dit', 'Yannis Kervadec'], ['Mme DE LA TOUR-MORIN signe', 'DE LA TOUR-MORIN'], ['selon Jean Dupont, hier', 'Jean Dupont'], ['DUPONT Jean est absent', 'DUPONT Jean'], ['M. O’Brien écrit', 'O’Brien']])('nom dans « %s »', (t, name) => { expect(of(t, 'person')).toContain(name); });
  it('ne prend pas les formules pour des noms', () => { expect(of('Bonjour Madame,\nMadame la Directrice\nLe Conseil de Paris du Lundi', 'person')).toEqual([]); });
});

describe('civilités', () => {
  it('une personne reste une seule entité, avec ou sans civilité', async () => {
    const e = await analyse(['Attestation de Monsieur Jean Dupont', 'Entretien avec M. Jean Dupont', 'Avis de Jean Dupont', 'vu par Docteur Jean DUPONT hier'], { detectors: [async () => [{ kind: 'person', value: 'Monsieur Jean Dupont' }]] });
    expect(e.filter((x) => x.kind === 'person').map((x) => x.value)).toEqual(['Jean Dupont']);
  });
});

describe('noms inconnus', () => {
  it('pose la question sans décider', () => { expect(detect('Le rapport remis par Zorblax Kwizatz hier').find((f) => f.kind === 'person')).toMatchObject({ value: 'Zorblax Kwizatz', confidence: 'possible' }); });
  it('rappel sur des noms variés, avec et sans civilité', () => {
    const names = ['Awa Ndiaye', 'Nguyen Thi Lan', 'Maëlys Le Goff', 'Kévin D’Almeida', 'Anne-Sophie Roux', 'Oumar Bâ', 'Jean-Baptiste de la Roche', 'Ximena Quispe', 'Thaïs Lévy', 'Björn Åkesson'];
    const frames = [(n: string) => `Le dossier de ${n} est complet.`, (n: string) => `Madame ${n} est venue.`, (n: string) => `Nom : ${n}\n`, (n: string) => `Vu avec ${n}, puis classé.`];
    const missed = names.flatMap((n) => frames.map((f) => f(n)).filter((t) => redactText(t, detect(t).filter((x) => x.kind === 'person').map((x) => rule('person', x.value))).text.includes(n.split(' ').at(-1)!)));
    expect(missed).toEqual([]);
  });
});

describe('regroupement', () => {
  it('une personne, une décision', async () => {
    const e = await analyse(['De : Claire Morvan <claire.morvan@exemple.fr>\nMme Morvan viendra.', 'MORVAN Claire a signé. C. Morvan aussi.']);
    const persons = e.filter((x) => x.kind === 'person');
    expect(persons).toHaveLength(1);
    const { text } = redactText('Mme Morvan, MORVAN Claire, C. Morvan, Claire\nMorvan, claire  morvan', [rule('person', persons[0].value, persons[0].aliases, 'redact', 'P1')]);
    expect(text.toLowerCase()).not.toContain('morvan');
  });
  it.each([
    ['M. van den Berg et Mme de la Tour ont signé.', ['de la Tour', 'van den Berg']], ['Absents : Fontaine, de Kerdrel et Berger.', ['Berger', 'Fontaine', 'de Kerdrel']], ['Le binôme Awa/Paolo fonctionne.', ['Awa', 'Paolo']],
    ['Capucine n’a pas transmis son arrêt.', ['Capucine']], ['À voir.\nCordialement,\nde Beauregard', ['de Beauregard']], ['Nom\tPrénom\tPoste\nPage\tLubin\tAgent', ['Page Lubin']],
  ])('reconnaît les personnes dans « %s »', async (t, names) => { expect((await analyse([t])).filter((x) => x.kind === 'person').map((x) => x.value).sort()).toEqual(names); });
  it.each(['Monsieur le Directeur, Madame la Présidente du Tribunal', 'Vu par la Direction. Validé par Direction Générale.', 'Présents : Direction, RH, LibreOffice', 'Trajet Nantes/Brest, service RH/Paie, Lundi/Mardi'])('ne voit personne dans « %s »', async (t) => { expect((await analyse([t])).filter((x) => x.kind === 'person')).toEqual([]); });
  it('un nom porté par deux personnes devient une question à part', async () => {
    const e = (await analyse(['Alice Martin a signé. Anne Martin a refusé. Mme Martin conteste.\nA. Martin aussi, puis martin est venu.'])).filter((x) => x.kind === 'person');
    expect(e.map((x) => [x.value, x.source]).sort()).toEqual([['A. Martin', 'plusieurs personnes possibles'], ['Alice Martin', 'prénom connu'], ['Anne Martin', 'prénom connu'], ['Martin', 'plusieurs personnes possibles']]);
    for (const x of e.slice(0, 2)) expect(x.aliases).not.toContain('martin');
  });
  it('reconnaît « NOM Prénom » et ses autres écritures', async () => {
    const [e] = await analyse(['KERMARREC Soizic\nSoizic Kermarrec, S. Kermarrec']);
    expect(e.aliases).toEqual(expect.arrayContaining(['soizic kermarrec', 's. kermarrec', 'kermarrec'])); expect(e.aliases).not.toContain('soizic');
    expect(redactText('Soizic Kermarrec, Kermarrec S., KERMARREC', [rule('person', e.value, e.aliases, 'redact', 'P')]).text).toBe('[P], [P], [P]');
  });
  it('un prénom porté par deux personnes aussi', async () => {
    const e = await analyse(['Claire Morvan et Claire Riou étaient là. Claire est partie.']);
    expect(e.map((x) => x.value).sort()).toEqual(['Claire', 'Claire Morvan', 'Claire Riou']);
  });
  it('ne fusionne pas deux homonymes', async () => {
    const e = await analyse(['Paul Garnier et Sophie Garnier. M. Garnier parle.']);
    expect(e.filter((x) => x.kind === 'person').map((x) => x.value).sort()).toEqual(['Garnier', 'Paul Garnier', 'Sophie Garnier']);
  });
  it('regroupe les écritures d’un même téléphone', async () => { expect((await analyse(['06 12 34 56 78 / +33612345678'])).filter((x) => x.kind === 'phone')).toHaveLength(1); });
  it('refuse ce qu’un modèle invente', async () => {
    const e = await analyse(['Réunion avec Zorblax.'], { detectors: [async () => [{ kind: 'person', value: 'Zorblax' }, { kind: 'person', value: 'Personne Inventée' }]] });
    expect(e.map((x) => x.value)).toEqual(['Zorblax']);
  });
  it('un texte long ne perd aucun mot', () => {
    const t = `Intro courte. ${Array.from({ length: 5000 }, (_, i) => `mot${i}`).join(' ')} Jean Dupont`;
    expect(redactText(t, [rule('person', 'Jean Dupont')]).text).toBe(t.replace('Jean Dupont', '[MASQUÉ]'));
  });
  it('garde la personne concernée tout en masquant son homonyme', () => {
    const r = redactText('Paul Garnier et Sophie Garnier', [rule('person', 'Paul Garnier', ['garnier'], 'keep'), rule('person', 'Sophie Garnier', ['garnier'])]);
    expect(r.text).toBe('Paul Garnier et [MASQUÉ]');
  });
});
