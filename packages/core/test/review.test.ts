import { createCanvas } from '@napi-rs/canvas';
import { strToU8, unzipSync, zipSync } from 'fflate';
import { PDFDocument, rgb, StandardFonts } from 'pdf-lib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { analyse, detect, Ocr, read, redact, redactText, type Entity, type Rule } from '../src/index.js';
import { docx, p, rule } from './helpers.js';

/** Défauts trouvés par la revue de décembre 2026 : textes abîmés, noms oubliés, lenteurs. */
const rules = (list: Entity[]): Rule[] => list.filter((e) => e.confidence !== 'possible').map((e) => ({ kind: e.kind, value: e.value, aliases: e.aliases, words: e.words, action: 'redact', label: e.kind }));
const clean = async (t: string, named: string[] = []) => redactText(t, rules(await analyse([t], { detectors: [async () => named.map((value) => ({ kind: 'person' as const, value, confidence: 'probable' as const }))] }))).text;
const raw = (b: Uint8Array) => Object.entries(unzipSync(b)).map(([n, x]) => `${n} ${Buffer.from(x).toString()}`).join('\n');

describe('mots courants', () => {
  it.each([
    ['My name is John Smith and my email is john@example.com', ['John Smith'], 'My name is [person] and my email is [email]'],
    ['You can reach me tomorrow. I will call you if you want.', [], 'You can reach me tomorrow. I will call you if you want.'],
    ['Mme Petit a un petit retard. Voir mme petit.', [], 'Mme [person] a un petit retard. Voir mme [person].'],
    ['Marie Blanc a signé. Le mur blanc est repeint. Blanc est là.', [], '[person] a signé. Le mur blanc est repeint. [person] est là.'],
    ['1.2. Objectifs : réduire. Ces objectifs sont clairs.', [], '1.2. Objectifs : réduire. Ces objectifs sont clairs.'],
    ['Responsable : Marketing\nLe marketing suit.', [], 'Responsable : Marketing\nLe marketing suit.'],
    ['Tâche\tResponsable\nA\tNon\nCeci est non négociable', [], 'Tâche\tResponsable\nA\tNon\nCeci est non négociable'],
    ['Elle suit 2 cours de français par semaine.', [], 'Elle suit 2 cours de français par semaine.'],
    ['The 5 square meters of the room are empty.', [], 'The 5 square meters of the room are empty.'],
    ['Il habite 4 cours Dajot.', [], 'Il habite [address].'],
    ['martin est venu, dit Paul Martin.', [], '[person] est venu, dit [person].'],
    ['12/03/2026, 14:33 - Karim : ok', [], '12/03/2026, 14:33 - [person] : ok'],
  ])('%s', async (t, named, want) => expect(await clean(t, named)).toBe(want));
});

describe('autres écritures', () => {
  it.each([
    ['我叫王小明，住在北京。', '王小明', '我叫[person]，住在北京。'], ['田中太郎さんは東京に住んでいます。', '田中太郎', '[person]さんは東京に住んでいます。'],
    ['김철수는 서울에 있다', '김철수', '[person]는 서울에 있다'], ['Das ist Müllers Haus und wir sind da', 'Müller', 'Das ist [person] und wir sind da'],
  ])('%s', async (t, name, want) => expect(await clean(t, [name])).toBe(want));
});

it('un texte sans fin ne fige pas la détection', () => {
  for (const u of ['a', 'A', ' ', '1', 'A.', "d'", 'a-', 'a@', 'né  ', '1 rue ', 'De ']) { const s = Date.now(); detect(u.repeat(100_000 / u.length)); expect(Date.now() - s, JSON.stringify(u)).toBeLessThan(3000); }
  expect(detect(`${'.'.repeat(5000)}jean@exemple.fr`).map((f) => f.kind)).toContain('email');
});

describe('Word', () => {
  it('attributs cachés et graphiques récents', async () => {
    const body = `<w:smartTag><w:smartTagPr><w:attr w:name="ProductID" w:val="Dupont"/></w:smartTagPr>${p('Jean Dupont')}</w:smartTag><w:sdt><w:sdtPr><w:date w:fullDate="1980-03-12T00:00:00Z"><w:lid w:val="fr-FR"/></w:date></w:sdtPr>${p('Né le 12/03/1980')}</w:sdt>`;
    const b = docx(body, { 'word/charts/chartEx1.xml': '<cx:chartSpace xmlns:cx="http://schemas.microsoft.com/office/drawing/2014/chartex"><cx:lvl><cx:pt idx="0">Awa Diallo</cx:pt><cx:pt idx="1">Autre</cx:pt></cx:lvl></cx:chartSpace>' });
    expect((await read(b)).text).toContain('Awa Diallo\nAutre');
    const r = await redact(b, [rule('person', 'Jean Dupont', ['dupont']), rule('person', 'Awa Diallo'), rule('birthdate', '12/03/1980')]);
    expect(r.leaks).toEqual([]); expect(raw(r.bytes)).not.toMatch(/dupont|1980|diallo/i); expect(raw(r.bytes)).toContain('Autre');
  });
  it('une image qui échoue ne ressort jamais telle quelle', async () => {
    const files = unzipSync(docx(p('x'))), broken = new Uint8Array([0x89, 0x50, 0x4e, 0x47, ...strToU8('Jean Dupont')]);
    const r = await redact(zipSync({ ...files, 'word/media/image1.png': broken }), []);
    expect(raw(r.bytes)).not.toContain('Dupont'); expect(r.warnings).toContainEqual({ code: 'EMBEDDED_IMAGES', count: 1 });
  });
});

describe('PDF et lecture optique', () => {
  let ocr: Ocr;
  beforeAll(async () => { ocr = await Ocr.create(); }, 30_000);
  afterAll(() => ocr.close());
  it('texte mal lu glissé sous un scan', async () => {
    const c = createCanvas(1240, 600), x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, 1240, 600); x.fillStyle = '#000'; x.font = '40px sans-serif'; x.fillText('Attestation de Jean Dupont, atelier de Brest', 80, 200);
    const d = await PDFDocument.create(), f = await d.embedFont(StandardFonts.Helvetica), g = d.addPage([595, 288]);
    g.drawText('Altestalion de Jcan Dup0rit, atelier de Brest', { x: 38, y: 192, size: 19, font: f, opacity: 0 }); g.drawImage(await d.embedPng(c.toBuffer('image/png')), { x: 0, y: 0, width: 595, height: 288 });
    const b = await d.save(), text = (await read(b, { ocr })).text;
    expect(text).toMatch(/Dupont/);
    const r = await redact(b, [rule('person', 'Jean Dupont', ['dupont'])], { ocr, imageCheck: 'needed' });
    expect(r.count).toBeGreaterThan(0); expect(r.leaks).toEqual([]);
    expect((await read(r.bytes, { ocr })).text).not.toMatch(/dupont/i);
  }, 60_000);
  it('lettres converties en tracés', async () => {
    const d = await PDFDocument.create(), f = await d.embedFont(StandardFonts.Helvetica), g = d.addPage([595, 300]);
    g.drawText('Un corps de texte tout à fait ordinaire.', { x: 40, y: 250, size: 12, font: f });
    for (let i = 0; i < 10; i++) g.drawSvgPath('M 0 0 L 6 0 L 6 12 L 0 12 Z', { x: 40 + i * 10, y: 100, color: rgb(0, 0, 0) });
    expect((await read(await d.save())).warnings).toContainEqual({ code: 'IMAGES_NOT_READ', where: 'page 1' });
  });
});
