import { createCanvas } from '@napi-rs/canvas';
import { degrees, PDFDocument, StandardFonts } from 'pdf-lib';
import { strFromU8, unzipSync } from 'fflate';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { findLeaks, Ocr, rawDocxText, read, readPdf, redact } from '../src/index.js';
import { docx, p, rule } from './helpers.js';

const RULES = [rule('person', 'Jean Dupont', ['dupont jean', 'j. dupont', 'dupont'], 'redact', 'PERSONNE 1'), rule('email', 'jean.dupont@exemple.fr'), rule('phone', '06 12 34 56 78'), rule('person', 'Alice Martin', [], 'keep')];
const enc = (s: string) => new TextEncoder().encode(s);
let ocr: Ocr;
beforeAll(async () => { ocr = await Ocr.create(); });
afterAll(() => ocr.close());

describe('Word', () => {
  const file = docx(p('Jean Dup', 'ont habite ici, avec Alice Martin.') + p('Prix &amp; délai') + '<w:p><w:del w:author="Jean Dupont"><w:r><w:delText>Dupont supprimé</w:delText></w:r></w:del></w:p><w:p><w:r><w:instrText>HYPERLINK "mailto:jean.dupont@exemple.fr"</w:instrText></w:r></w:p>', {
    'word/header1.xml': `<w:hdr xmlns:w="x">${p('Dossier DUPONT Jean')}</w:hdr>`, 'word/comments.xml': `<w:comments xmlns:w="x">${p('Jean Dupont')}</w:comments>`, 'word/people.xml': '<x a="Jean Dupont"/>',
    'docProps/core.xml': '<x>Jean Dupont</x>', 'word/_rels/document.xml.rels': '<Relationships><Relationship Id="a" Type="t/comments" Target="comments.xml"/><Relationship Id="b" Type="t/hyperlink" Target="mailto:jean.dupont@exemple.fr" TargetMode="External"/></Relationships>',
  });
  it('masque un nom coupé, les en-têtes, les liens, et supprime commentaires, auteurs et métadonnées', async () => {
    const r = await redact(file, RULES, { fileName: 'a.docx' }), files = unzipSync(r.bytes), all = Object.values(files).map((f) => strFromU8(f)).join('\n');
    expect(all).not.toMatch(/dupont/i);
    expect(Object.keys(files).some((n) => /comments|people|docProps/.test(n))).toBe(false);
    expect(files['_rels/.rels'] && strFromU8(files['_rels/.rels'])).not.toContain('docProps');
    const text = rawDocxText(r.bytes).map((x) => x.text).join('\n');
    expect(text).toContain('[PERSONNE 1] habite ici, avec Alice Martin.'); expect(text).toContain('Prix & délai');
    expect(all).toContain('<w:rPr><w:b/></w:rPr>');
    expect(r.leaks).toEqual([]);
  });
  it('le contrôle voit les fuites de l’ancienne méthode', () => { expect(findLeaks(rawDocxText(file).map((x) => ({ where: x.name, text: x.text })), RULES).map((l) => l.where)).toEqual(expect.arrayContaining(['word/document.xml', 'word/header1.xml', 'word/comments.xml', 'docProps/core.xml'])); });
});

async function pdf() {
  const d = await PDFDocument.create(), f = await d.embedFont(StandardFonts.TimesRoman), pg = d.addPage([595, 842]);
  d.setAuthor('Jean Dupont');
  pg.drawText('Le salarié Jean Dupont, joignable au 06 12 34 56 78, a rencontré Alice Martin.', { x: 50, y: 760, size: 11, font: f });
  pg.drawText('Courriel : jean.dupont@exemple.fr', { x: 50, y: 740, size: 11, font: f });
  pg.drawText('Le témoin est Jean', { x: 50, y: 700, size: 11, font: f }); pg.drawText('Dupont, selon la note.', { x: 50, y: 686, size: 11, font: f });
  pg.drawText('Jean Dupont vertical', { x: 560, y: 300, size: 11, font: f, rotate: degrees(90) });
  const field = d.getForm().createTextField('n'); field.setText('Dupont'); field.addToPage(pg, { x: 50, y: 600, width: 200, height: 22 });
  await d.attach(enc('Jean Dupont'), 'secret.txt'); return d.save();
}

describe('PDF', () => {
  it('ne laisse rien : texte, image, champs, texte vertical, nom à cheval sur deux lignes, métadonnées, pièces jointes', async () => {
    const r = await redact(await pdf(), RULES, { ocr });
    expect(r.leaks).toEqual([]);
    const layer = (await readPdf(r.bytes)).pages.map((x) => x.text).join('\n');
    expect(layer).not.toMatch(/dupont|12 34 56/i); expect(layer).toContain('Alice Martin');
    const out = await PDFDocument.load(r.bytes, { updateMetadata: false });
    expect(out.getAuthor()).toBeUndefined(); expect(out.getForm().getFields()).toHaveLength(0);
    // L'image seule, relue par OCR : les noms ont disparu, le reste est lisible.
    const raster = await rasterText(r.bytes, ocr);
    expect(raster).not.toMatch(/dupont/i); expect(raster).toMatch(/Alice Martin/); expect(raster).toMatch(/salarié/);
  });
  it('lit et masque un scan', async () => {
    const c = createCanvas(1240, 500), x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, 1240, 500); x.fillStyle = '#111'; x.font = '34px Arial';
    x.fillText('Attestation de Jean Dupont', 80, 120); x.fillText('Téléphone 06 12 34 56 78', 80, 200); x.fillText('En présence de Alice Martin', 80, 280);
    const png = c.toBuffer('image/png'), info = await read(png, { ocr });
    expect(info.ocr).toBe(true); expect(info.text).toContain('Jean Dupont');
    const r = await redact(png, RULES, { ocr });
    expect(r.leaks).toEqual([]); expect(await rasterText(r.bytes, ocr)).toMatch(/Alice Martin/); expect(await rasterText(r.bytes, ocr)).not.toMatch(/dupont|12 34/i);
  });
  it('un passage de plusieurs mots ne donne qu’un cadre, donc une étiquette', async () => {
    const d = await PDFDocument.create(), pg = d.addPage([595, 300]);
    pg.drawText('Adresse : 12 rue des Lilas, 29200 Brest. Vu par Jean Dupont ce jour.', { x: 40, y: 200, size: 12, font: await d.embedFont(StandardFonts.Helvetica) });
    const r = await redact(await d.save(), [{ ...rule('address', '12 rue des Lilas, 29200 Brest'), label: 'ADRESSE 1' }, { ...rule('person', 'Jean Dupont'), label: 'PERSONNE 1' }], { ocr });
    expect([r.count, r.leaks]).toEqual([2, []]);
  });
  it('contrôle le scan sans relire ses propres étiquettes, mais signale un nom oublié', async () => {
    const c = createCanvas(1240, 420), x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, 1240, 420); x.fillStyle = '#111'; x.font = '34px Arial';
    ['Attestation de Madame Sophie Bernard', 'Présents : M. Jean Dupont, Mme Sophie Bernard et Alice Martin', 'Vu par Monsieur Paul Petit le 3 mars'].forEach((t, i) => x.fillText(t, 80, 100 + i * 90));
    const png = c.toBuffer('image/png'), known = [rule('person', 'Sophie Bernard'), rule('person', 'Jean Dupont'), rule('person', 'Alice Martin', [], 'keep')].map((r, i) => ({ ...r, label: `PERSONNE ${i + 1}` }));
    expect((await redact(png, [...known, { ...rule('person', 'Paul Petit'), label: 'PERSONNE 4' }], { ocr })).leaks).toEqual([]);
    expect((await redact(png, known, { ocr })).leaks).toEqual([expect.objectContaining({ kind: 'person', reason: 'pattern' })]);
  });
  it('prévient quand une image n’a pas été lue', async () => {
    const c = createCanvas(300, 100); const d = await PDFDocument.create(), pg = d.addPage(); pg.drawImage(await d.embedPng(c.toBuffer('image/png')), { x: 0, y: 0 });
    expect((await read(await d.save())).warnings.map((w) => w.code)).toContain('IMAGES_NOT_READ');
  });
  it('explique un fichier illisible', async () => { await expect(read(enc('%PDF-1.4 cassé'))).rejects.toMatchObject({ code: 'PDF_INVALID' }); });
});

async function rasterText(bytes: Uint8Array, o: Ocr) {
  const { openPdf } = await import('../src/index.js'); const doc = await openPdf(bytes), page = await doc.getPage(1), v = page.getViewport({ scale: 2.5 });
  const c = createCanvas(v.width, v.height); await page.render({ canvas: c as never, canvasContext: c.getContext('2d') as never, viewport: v }).promise;
  const t = (await o.words(c.toBuffer('image/png'))).items.map((w) => w.text).join(' '); await doc.loadingTask.destroy(); return t;
}

describe('e-mail et texte', () => {
  const eml = enc('From: Jean Dupont <jean.dupont@exemple.fr>\r\nTo: Alice Martin <alice@exemple.fr>\r\nSubject: =?utf-8?Q?R=C3=A9union_avec_Dupont?=\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nBonjour Alice Martin,\r\nAppelez-moi au 06 12 34 56 78.\r\nJ. Dupont\r\n');
  it('e-mail rendu en PDF caviardé', async () => {
    const r = await redact(eml, RULES, { fileName: 'm.eml' });
    expect(r.extension).toBe('pdf');
    // L'adresse d'Alice n'a été ni masquée ni conservée par décision : le contrôle doit le dire.
    expect(r.leaks).toEqual([expect.objectContaining({ kind: 'email', reason: 'pattern' })]);
    expect((await redact(eml, [...RULES, rule('email', 'alice@exemple.fr', [], 'keep')], { fileName: 'm.eml' })).leaks).toEqual([]);
    const t = (await readPdf(r.bytes)).pages[0].text; expect(t).not.toMatch(/dupont/i); expect(t).toContain('Alice Martin');
  });
  it('signale une donnée certaine que personne n’a examinée', async () => {
    const r = await redact(enc('Jean Dupont, 07 98 76 54 32'), RULES);
    expect(r.leaks).toEqual([expect.objectContaining({ kind: 'phone', reason: 'pattern' })]);
  });
});
