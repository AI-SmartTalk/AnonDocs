import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createCanvas } from '@napi-rs/canvas';
import { strToU8, unzipSync, zipSync } from 'fflate';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { analyse, Ocr, rawXlsxText, read, readPdf, redact, sniff, unpack } from '../src/index.js';
import { docx, p, rule } from './helpers.js';

const { burn } = createRequire(import.meta.url)('@kenjiuno/msgreader/lib/Burner') as { burn: (e: unknown[]) => Uint8Array };
let ocr: Ocr;
beforeAll(async () => { ocr = await Ocr.create(); });
afterAll(() => ocr.close());
const DUPONT = rule('person', 'Jean Dupont', ['dupont jean', 'dupont']);

describe('Excel', () => {
  const bytes = new Uint8Array(readFileSync(new URL('fixtures/salaries.xlsx', import.meta.url)));
  it('lit toutes les feuilles, les colonnes, les dates et les numéros saisis comme des nombres', async () => {
    const r = await read(bytes), e = await analyse([r.text]);
    expect(r.format).toBe('xlsx'); expect(r.text).toContain('04/03/2019'); expect(r.text).toContain('0612345678');
    expect(e.filter((x) => x.kind === 'person').map((x) => x.value).sort()).toEqual(expect.arrayContaining(['KERMARREC Soizic', 'Page Lubin', 'Jean Dupont']));
    expect(e.map((x) => x.kind)).toEqual(expect.arrayContaining(['phone', 'nir']));
  });
  it('reconstruit un classeur sans formule, commentaire, auteur ni feuille cachée', async () => {
    const e = await analyse([(await read(bytes)).text]);
    const r = await redact(bytes, e.map((x, i) => ({ kind: x.kind, value: x.value, aliases: x.aliases, action: 'redact', label: `M${i}` })));
    expect(r.leaks).toEqual([]);
    const all = Object.values(unzipSync(r.bytes)).map((b) => new TextDecoder().decode(b)).join('\n');
    expect(all).not.toMatch(/dupont|kermarrec|soizic|lubin|612345678|18505780|98 76 54|<f>|hidden="1"|sheetState|state="hidden"/i);
    expect(all).toContain('2450.5'); expect(Object.keys(unzipSync(r.bytes)).join()).not.toMatch(/comment|docProps|sharedStrings/);
    expect(rawXlsxText(r.bytes)[0].text).toContain('Matricule\tNom\tPrénom');
  });
});

describe('Outlook', () => {
  const u = (s: string) => new Uint8Array(Buffer.from(s, 'utf16le'));
  const msg = () => { // Conteneur minimal, tel qu'Outlook le range : un flux par propriété.
    const files: [string, Uint8Array][] = [['__properties_version1.0', new Uint8Array(32)], ['__substg1.0_0037001F', u('Planning')], ['__substg1.0_0C1A001F', u('Jean Dupont')], ['__substg1.0_1000001F', u('Bonjour,\r\nJean Dupont sera absent. 06 12 34 56 78\r\n')]];
    const sub: [string, [string, Uint8Array][]][] = [['__recip_version1.0_#00000000', [['__properties_version1.0', new Uint8Array(8)], ['__substg1.0_3001001F', u('Alice Martin')], ['__substg1.0_39FE001F', u('alice@exemple.fr')]]], ['__attach_version1.0_#00000000', [['__properties_version1.0', new Uint8Array(8)], ['__substg1.0_3707001F', u('note.txt')], ['__substg1.0_37010102', strToU8('Note de Jean Dupont')]]]];
    const entries: Record<string, unknown>[] = [{ name: 'Root Entry', type: 5, children: [], length: 0 }];
    const file = (parent: Record<string, unknown>, [name, b]: [string, Uint8Array]) => { (parent.children as number[]).push(entries.length); entries.push({ name, type: 2, length: b.length, binaryProvider: () => b }); };
    for (const f of files) file(entries[0], f);
    for (const [name, list] of sub) { const dir = { name, type: 1, children: [] as number[], length: 0 }; (entries[0].children as number[]).push(entries.length); entries.push(dir); for (const f of list) file(dir, f); }
    return burn(entries);
  };
  it('lit le message et ses pièces jointes, puis le rend en PDF caviardé', async () => {
    const b = msg(); expect(sniff(b)).toBe('email');
    const r = await read(b);
    expect(r.text).toMatch(/De : Jean Dupont/); expect(r.text).toMatch(/À : Alice Martin/); expect(r.text).toContain('Objet : Planning'); expect(r.text).toContain('Pièces jointes : note.txt');
    const [a] = await unpack(b, 'email'); expect([a.name, new TextDecoder().decode(a.bytes)]).toEqual(['note.txt', 'Note de Jean Dupont']);
    const out = await redact(b, [DUPONT, rule('phone', '06 12 34 56 78')]);
    expect((await readPdf(out.bytes)).pages[0].text).not.toMatch(/dupont|12 34/i);
  });
  it('explique un message abîmé et refuse un ancien .doc', async () => {
    const bad = msg().slice(0, 900); await expect(read(bad, { fileName: 'x.msg' })).rejects.toThrow();
    expect(sniff(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, ...new Array(600).fill(0)]))).toBeNull();
  });
});

describe('archives', () => {
  it('ouvre un ZIP sans les fichiers techniques', async () => {
    const z = zipSync({ 'rh/a.txt': strToU8('un'), 'rh/sous/b.txt': strToU8('deux'), '__MACOSX/a.txt': strToU8('x'), '.DS_Store': strToU8('x') });
    expect(sniff(z)).toBe('archive'); expect((await unpack(z, 'archive')).map((f) => f.name)).toEqual(['a.txt', 'b.txt']);
  });
  it('refuse une archive piégée', async () => {
    const z = zipSync(Object.fromEntries(Array.from({ length: 1001 }, (_, i) => [`${i}.txt`, strToU8('x')])));
    await expect(unpack(z, 'archive')).rejects.toMatchObject({ code: 'ARCHIVE_TOO_LARGE' });
  });
});

describe('Word', () => {
  it('comprend un tableau Nom | Prénom', async () => {
    const cell = (t: string) => `<w:tc>${p(t)}</w:tc>`, row = (...c: string[]) => `<w:tr>${c.map(cell).join('')}</w:tr>`;
    const b = docx(`<w:tbl>${row('Nom', 'Prénom', 'Service')}${row('Page', 'Lubin', 'Achats')}</w:tbl>`), r = await read(b);
    expect(r.text).toContain('Page\tLubin\tAchats');
    const e = await analyse([r.text]); expect(e.filter((x) => x.kind === 'person').map((x) => x.value)).toEqual(['Page Lubin']);
    const out = await redact(b, e.map((x) => ({ kind: x.kind, value: x.value, aliases: x.aliases, action: 'redact', label: 'P1' })));
    expect(out.leaks).toEqual([]); expect((await read(out.bytes)).text).not.toMatch(/page|lubin/i); expect((await read(out.bytes)).text).toContain('Achats');
  });
  it('un cadre noir relu comme une lettre n’est pas une fuite, un nom oublié en est une', async () => {
    const c = createCanvas(900, 220), x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, 900, 220); x.fillStyle = '#111'; x.font = '34px Arial'; x.fillText('Attestation de Madame Sophie Bernard', 40, 80); x.fillText('en présence de Monsieur Paul Garnier', 40, 160);
    const z = unzipSync(docx(p('Voir.'))); z['word/media/image1.png'] = new Uint8Array(c.toBuffer('image/png')); const b = zipSync(z), sophie = rule('person', 'Sophie Bernard', ['bernard']);
    expect((await redact(b, [sophie, rule('person', 'Paul Garnier', ['garnier'])], { ocr })).leaks).toEqual([]);
    expect((await redact(b, [sophie], { ocr })).leaks).toEqual([expect.objectContaining({ reason: 'pattern', value: 'Paul Garnier' })]);
  });
  it('lit et masque le texte d’une image, et retire ses métadonnées', async () => {
    const c = createCanvas(900, 200), x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, 900, 200); x.fillStyle = '#111'; x.font = '34px Arial'; x.fillText('Capture : message de Jean Dupont', 40, 110);
    const z = unzipSync(docx(p('Voir la capture.'))), jpg = c.toBuffer('image/jpeg', 90);
    const exif = Buffer.concat([jpg.subarray(0, 2), Buffer.from([0xff, 0xfe, 0, 15]), Buffer.from('auteur DUPONT'), jpg.subarray(2)]);
    z['word/media/image1.jpg'] = new Uint8Array(exif); const b = zipSync(z);
    expect((await read(b, { ocr })).text).toContain('Jean Dupont');
    const out = await redact(b, [DUPONT], { ocr });
    expect([out.count, out.leaks]).toEqual([1, []]);
    expect(Buffer.from(unzipSync(out.bytes)['word/media/image1.jpg']).toString('latin1')).not.toMatch(/dupont/i);
    expect((await read(out.bytes, { ocr })).text).not.toMatch(/dupont/i);
  });
});
