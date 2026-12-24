import { strToU8, unzipSync, zipSync } from 'fflate';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { personAliases, read, readPdf, redact, type Rule } from '../src/index.js';
import { docx, p } from './helpers.js';

/** Fuites silencieuses trouvées par une revue adverse (décembre 2026). Chacune doit être masquée ou, au pire, signalée. */
const R = (kind: Rule['kind'], value: string): Rule => ({ kind, value, aliases: kind === 'person' ? personAliases(value) : [], action: 'redact', label: 'X' });
const D = R('person', 'Jean Dupont'), M = R('email', 'jean.dupont@exemple.fr'), T = R('phone', '06 12 34 56 78');
const raw = (b: Uint8Array) => Object.entries(unzipSync(b)).map(([n, x]) => `${n} ${Buffer.from(x).toString()}`).join('\n');

describe('Word', () => {
  const cat = (...v: string[]) => `<c:chartSpace><c:strCache>${v.map((x) => `<c:pt><c:v>${x}</c:v></c:pt>`).join('')}</c:strCache><c:externalData r:id="rId1"/></c:chartSpace>`;
  it.each<[string, string, Record<string, string>?]>([
    ['graphique', p('x'), { 'word/charts/chart1.xml': cat('Dupont', 'Martin') }],
    ['SmartArt', p('x'), { 'word/diagrams/data1.xml': '<dgm:t><a:p><a:r><a:t>Dupont</a:t></a:r></a:p></dgm:t>' }],
    ['filigrane', p('x'), { 'word/header1.xml': '<w:hdr><v:textpath string="Jean Dupont"/></w:hdr>' }],
    ['nom d’image', '<pic:cNvPr id="1" name="Photo Jean Dupont.jpg"/><v:imagedata o:title="cni jean dupont"/>'],
    ['liste déroulante', '<w:listItem w:displayText="Jean Dupont" w:value="Jean Dupont"/><w:listEntry w:val="Jean Dupont"/>'],
    ['info-bulle et champ simple', '<w:hyperlink w:tooltip="Écrire à Jean Dupont"/><w:fldSimple w:instr=" HYPERLINK &quot;mailto:jean.dupont@exemple.fr&quot; "/>'],
    ['publipostage, style et numérotation', p('x'), { 'word/settings.xml': '<w:settings><w:mailMerge><w:query w:val="Dupont"/></w:mailMerge></w:settings>', 'word/styles.xml': '<w:style><w:name w:val="Titre Dupont"/></w:style>', 'word/numbering.xml': '<w:lvlText w:val="Dossier Dupont n° %1"/>' }],
    ['tâches, signature, extension et document inséré', `${p('x')}<w:altChunk r:id="r9"/>`, { 'word/documenttasks/t.xml': '<t userName="Jean Dupont"/>', '_xmlsignatures/s.xml': '<a>Jean Dupont</a>', 'word/webextensions/w.xml': '<a value="Jean Dupont"/>', 'word/afchunk.htm': '<p>Jean Dupont</p>' }],
    ['tabulation d’alignement', '<w:p><w:r><w:t>Contrat</w:t></w:r><w:r><w:ptab w:alignment="right"/></w:r><w:r><w:t>Dupont</w:t></w:r></w:p>'],
    ['lien encodé et champ coupé', '<w:p><w:r><w:instrText> HYPERLINK "https://x.fr/?n=Jean%20Dupont" </w:instrText></w:r></w:p><w:p><w:r><w:instrText> HYPERLINK "mailto:jean.dup</w:instrText></w:r><w:r><w:instrText>ont@exemple.fr"</w:instrText></w:r></w:p>'],
    ['appel de note', '<w:p><w:r><w:t>M. Dupont</w:t></w:r><w:r><w:rPr><w:vertAlign w:val="superscript"/></w:rPr><w:t>1</w:t></w:r></w:p>'],
    ['apostrophes et CDATA', "<w:docPr descr='Jean Dupont'/><w:p><w:r><w:t xml:space='preserve'><![CDATA[Jean Dupont]]></w:t></w:r></w:p>"],
  ])('%s', async (_, body, extra) => {
    const r = await redact(docx(body, extra), [D, M]);
    expect(r.leaks).toEqual([]); expect(raw(r.bytes)).not.toMatch(/dupont|jean\.dup/i);
  });
  it('lit un numéro coupé par une zone de texte, sans perdre la zone', async () => {
    const r = await redact(docx(`<w:p><w:r><w:t>Tél 06 12 </w:t></w:r><w:r><w:pict><w:txbxContent>${p('Note utile')}</w:txbxContent></w:pict></w:r><w:r><w:t>34 56 78</w:t></w:r></w:p>`), [T]);
    expect(raw(r.bytes)).not.toMatch(/06 12|34 56 78/); expect(raw(r.bytes)).toContain('Note utile');
  });
  it('ne casse ni une balise vide, ni un lien mal encodé, ni un mot-clé qui ressemble à un nom', async () => {
    const r = await redact(docx('<w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:t xml:space="preserve"/></w:r></w:p><w:p><w:r><w:t>Vu par Jean Dupont</w:t></w:r></w:p>', { 'word/_rels/document.xml.rels': '<Relationships><Relationship Id="b" Target="http://x.fr/r%E9sum%E9.pdf" TargetMode="External"/></Relationships>' }), [D, R('person', 'Center')]);
    const x = raw(r.bytes); expect(x).not.toContain('&lt;/w:r'); expect(x).toContain('w:val="center"'); expect(x).toContain('r%E9sum%E9.pdf');
  });
});

describe('texte et téléphones', () => {
  it.each(['33612345678', '+33 (6) 12 34 56 78', '+33·6·12·34·56·78', '612345678', '0033 (0)6 12 34 56 78'])('téléphone %s', async (v) => expect(new TextDecoder().decode((await redact(strToU8(`Tél ${v}.`), [T])).bytes)).toBe('Tél [X].'));
  it.each(['Dupont2', 'Dupont¹', 'Du-\npont', 'CV_Dupont2024.pdf', 'Jean_Dupont', 'jdupont', 'Du\u2066pont'])('nom %j', async (v) => expect(new TextDecoder().decode((await redact(strToU8(`Vu ${v} hier`), [D])).bytes)).not.toMatch(/dupont|du\W*pont/i));
  it('ne masque pas un autre mot', async () => expect(new TextDecoder().decode((await redact(strToU8('Dupontel et Du pont neuf'), [D])).bytes)).toBe('Dupontel et Du pont neuf'));
  it('signale les mots collés et les lettres espacées', async () => { for (const v of ['DupontMartin', 'D U P O N T']) expect((await redact(strToU8(`Vu ${v} hier`), [D])).leaks).not.toEqual([]); });
  it('numéro de Sécurité sociale sans sa clé', async () => expect(new TextDecoder().decode((await redact(strToU8('n° 1 85 05 78 006 048 ok'), [R('nir', '185057800604891')])).bytes)).toBe('n° [X] ok'));
  it('lit le HTML, ses accents et ses cellules ; refuse le RTF', async () => {
    expect((await read(strToU8('<html><td>Nom</td><td>H&eacute;lias</td><p>L&#xE9;a</p></html>'))).text).toBe('Nom\tHélias\tLéa');
    await expect(read(strToU8("{\\rtf1 H\\'e9lias}"))).rejects.toMatchObject({ code: 'UNSUPPORTED' });
  });
});

describe('Excel', () => {
  const book = (x: string, cells: string, extra = {}) => zipSync({ 'xl/workbook.xml': strToU8(`<${x}workbook xmlns${x ? ':x' : ''}="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><${x}sheets><${x}sheet name="A" sheetId="1" r:id="r1"/></${x}sheets></${x}workbook>`), 'xl/_rels/workbook.xml.rels': strToU8('<Relationships><Relationship Id="r1" Target="worksheets/sheet1.xml"/></Relationships>'), 'xl/worksheets/sheet1.xml': strToU8(`<${x}worksheet xmlns${x ? ':x' : ''}="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><${x}sheetData><${x}row r="1">${cells}</${x}row></${x}sheetData></${x}worksheet>`), ...extra });
  it('téléphone enregistré comme un nombre, quel que soit l’intitulé', async () => { const r = await redact(book('', '<c r="A1"><v>612345678</v></c><c r="B1"><v>33612345678</v></c><c r="C1"><v>42</v></c>'), [T]); expect(raw(r.bytes)).not.toContain('612345678'); expect(raw(r.bytes)).toContain('<v>42</v>'); });
  it('classeur aux balises préfixées', async () => { const b = book('x:', '<x:c r="A1" t="inlineStr"><x:is><x:t>Jean Dupont</x:t></x:is></x:c>'); expect((await read(b)).text).toContain('Jean Dupont'); expect(raw((await redact(b, [D])).bytes)).not.toMatch(/dupont/i); });
  it('format de nombre et nom de style', async () => { const r = await redact(book('', '<c r="A1" s="0"><v>1</v></c>', { 'xl/styles.xml': strToU8('<styleSheet><numFmt numFmtId="164" formatCode="&quot;Dossier Dupont n° &quot;0"/><cellStyle name="Dupont"/></styleSheet>') }), [D]); expect(r.leaks).toEqual([]); expect(raw(r.bytes)).not.toMatch(/dupont/i); });
});

describe('PDF', () => {
  const make = async (...pages: ((pg: ReturnType<PDFDocument['addPage']>) => void)[]) => { const d = await PDFDocument.create(), f = await d.embedFont(StandardFonts.Helvetica); for (const g of pages) { const pg = d.addPage([400, 300]); pg.setFont(f); g(pg); } return d.save(); };
  const text = async (b: Uint8Array) => (await readPdf(b)).pages.map((x) => x.text).join('\n');
  it('numéro à cheval sur deux pages', async () => { const r = await redact(await make((g) => g.drawText('Appeler le 06 12 34', { x: 40, y: 40, size: 12 }), (g) => g.drawText('56 78 avant midi', { x: 40, y: 250, size: 12 })), [T]); expect(await text(r.bytes)).not.toMatch(/06 12|56 78/); expect(await text(r.bytes)).toContain('avant midi'); });
  it('nom coupé en fin de ligne, appel de note', async () => { const r = await redact(await make((g) => { g.drawText('Entretien avec M. Du-', { x: 40, y: 200, size: 12 }); g.drawText('pont, puis M. Dupont', { x: 40, y: 185, size: 12 }); g.drawText('1', { x: 158, y: 190, size: 7 }); }), [D]); expect(await text(r.bytes)).not.toMatch(/du-|pont/i); });
  it('ne recopie pas un texte déjà caché sous un cadre', async () => { const r = await redact(await make((g) => { g.drawText('Salaire secret 4200', { x: 40, y: 200, size: 12 }); g.drawRectangle({ x: 35, y: 195, width: 200, height: 18, color: rgb(0, 0, 0) }); g.drawText('Texte visible', { x: 40, y: 150, size: 12 }); }), []); expect(await text(r.bytes)).not.toContain('4200'); expect(await text(r.bytes)).toContain('Texte visible'); });
  it('faux gras', async () => { const r = await redact(await make((g) => { let x = 40; for (const c of 'M. Dupont') { for (const o of [0, 0.4]) g.drawText(c, { x: x + o, y: 200, size: 12 }); x += 8; } }), [D]); expect(r.leaks).toEqual([]); expect(await text(r.bytes)).not.toMatch(/dupont/i); });
});
