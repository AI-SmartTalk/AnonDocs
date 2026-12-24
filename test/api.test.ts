import assert from 'node:assert/strict';
import fs from 'node:fs';
import { after, test } from 'node:test';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { readPdf } from '@aismarttalk/anondocs-core';
import { anonymizationService, windows } from '../src/services/anonymization.service';
import { documentService } from '../src/services/document.service';
import { llmService } from '../src/services/llm.service';

// The model is replaced: it cites one name nobody could guess, and one it made up.
llmService.findEntities = async (t: string) => [...(t.includes('Zorblax') ? [{ kind: 'person' as const, value: 'Zorblax' }] : []), { kind: 'person' as const, value: 'Inventé' }];

after(() => documentService.close());

test('windows cover the whole text', () => {
  const text = `Intro. ${Array.from({ length: 3000 }, (_, i) => `mot${i}`).join(' ')}`;
  let at = 0;
  for (const w of windows(text, 1500)) { const i = text.indexOf(w); assert.ok(i <= at); at = i + w.length; }
  assert.equal(at, text.length);
});

test('keeps the response contract and every other word', async () => {
  const words = Array.from({ length: 2000 }, (_, i) => `mot${i}`).join(' ');
  const r = await anonymizationService.anonymizeText(`Zorblax, jean@exemple.fr, 06 12 34 56 78. ${words}`);
  assert.equal(r.anonymizedText, `[NAME], [EMAIL], [PHONE]. ${words}`);
  assert.deepEqual([r.piiDetected.names, r.piiDetected.emails, r.piiDetected.phoneNumbers], [['Zorblax'], ['jean@exemple.fr'], ['06 12 34 56 78']]);
  assert.ok(r.replacements.some((x) => x.original === 'Zorblax' && x.anonymized === '[NAME]'));
});

test('replacements list every spelling that was replaced, longest first', async () => {
  const { replacements } = await anonymizationService.anonymizeText('M. Dupont est venu avec Jean Dupont.');
  assert.deepEqual(replacements, [{ original: 'Jean Dupont', anonymized: '[NAME]' }, { original: 'Dupont', anonymized: '[NAME]' }]);
});

test('a PDF comes back as a clean PDF', async () => {
  const d = await PDFDocument.create();
  d.addPage().drawText('Rapport de Zorblax, 06 12 34 56 78, suite', { x: 40, y: 500, size: 12, font: await d.embedFont(StandardFonts.Helvetica) });
  const r = await documentService.anonymize(await d.save(), 'x.pdf');
  assert.deepEqual(r.leaks, []);
  const copy = documentService.find(r.filename!)!;
  const text = (await readPdf(fs.readFileSync(copy))).pages[0].text;
  fs.rmSync(copy);
  assert.doesNotMatch(text, /Zorblax|12 34/);
  assert.match(text, /Rapport de/);
  assert.equal(documentService.find('../package.json'), null);
});
