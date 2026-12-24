import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { readPdf } from '@aismarttalk/anondocs-core';

// The real server and the real provider clients, against a local stand-in for the three provider APIs.
const answer = JSON.stringify({ entities: [{ type: 'name', value: 'Zorblax' }] });
const calls: { url: string; body: any; auth?: string }[] = [];
let refuse = false;
let slow = 0;
const provider = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => (raw += c)).on('end', async () => {
    const body = JSON.parse(raw || '{}');
    if (slow && raw.includes('LENT')) await new Promise((ok) => setTimeout(ok, slow));
    calls.push({ url: req.url!, body, auth: (req.headers.authorization ?? req.headers['x-api-key']) as string });
    if (refuse) { res.writeHead(401, { 'Content-Type': 'application/json' }); res.end('{"error":{"message":"bad key sk-secret"}}'); return; }
    res.writeHead(200, { 'Content-Type': req.url!.startsWith('/api/') ? 'application/x-ndjson' : 'application/json' });
    if (req.url!.startsWith('/api/')) res.end(`${JSON.stringify({ model: 'm', message: { role: 'assistant', content: answer }, done: true })}\n`);
    else if (req.url!.includes('/messages')) res.end(JSON.stringify({ id: 'x', type: 'message', role: 'assistant', model: 'm', content: [{ type: 'text', text: answer }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } }));
    else res.end(JSON.stringify({ id: 'x', object: 'chat.completion', created: 1, model: 'm', choices: [{ index: 0, message: { role: 'assistant', content: answer }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }));
  });
});

let api = '';
let close: () => Promise<void>;
before(async () => {
  await new Promise<void>((ok) => provider.listen(0, '127.0.0.1', ok));
  const url = `http://127.0.0.1:${(provider.address() as AddressInfo).port}`;
  Object.assign(process.env, {
    DEFAULT_LLM_PROVIDER: 'openai', OPENAI_API_KEY: 'test-openai', OPENAI_BASE_URL: `${url}/v1`, OPENAI_MODEL: 'gpt-4o-mini',
    ANTHROPIC_API_KEY: 'test-anthropic', ANTHROPIC_BASE_URL: url, OLLAMA_BASE_URL: url, RATE_LIMIT_PER_MINUTE: '1000', LLM_TIMEOUT_MS: '2000', PORT: '0',
  });
  const { server } = await import('../src/index');
  const { documentService } = await import('../src/services/document.service');
  if (!server.listening) await new Promise((ok) => server.once('listening', ok));
  api = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  close = async () => { server.closeAllConnections(); server.close(); await documentService.close(); };
});
after(async () => { await close(); provider.closeAllConnections(); provider.close(); });

const post = (path: string, body: unknown) => fetch(api + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const upload = (path: string, bytes: Uint8Array | string, name: string, type: string) => {
  const form = new FormData();
  form.append('file', new Blob([bytes as BlobPart], { type }), name);
  return fetch(api + path, { method: 'POST', body: form });
};
const events = async (r: Response) => (await r.text()).split('\n\n').filter((l) => l.startsWith('data: {')).map((l) => JSON.parse(l.slice(6)));
const text = 'Zorblax, jean@exemple.fr';

for (const [name, path, key] of [['openai', '/v1/chat/completions', 'test-openai'], ['anthropic', '/v1/messages', 'test-anthropic'], ['ollama', '/api/chat', undefined]] as const)
  test(`${name}: request and answer`, async () => {
    calls.length = 0;
    const r = await post('/api/anonymize', { text, provider: name });
    const { success, data } = (await r.json()) as any;
    assert.equal(r.status, 200);
    assert.equal(success, true);
    assert.equal(data.anonymizedText, '[NAME], [EMAIL]');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, path);
    if (key) assert.ok(calls[0].auth?.includes(key));
    assert.equal(calls[0].body.temperature ?? calls[0].body.options?.temperature, 0);
  });

test('streams progress, then the result', async () => {
  const r = await post('/api/stream/anonymize', { text });
  assert.match(r.headers.get('content-type')!, /text\/event-stream/);
  const list = await events(r);
  assert.equal(list[0].type, 'started');
  assert.equal(list.at(-1).data.anonymizedText, '[NAME], [EMAIL]');
});

test('a PDF is uploaded, redacted and downloaded, in both modes', async () => {
  const d = await PDFDocument.create();
  d.addPage().drawText('Rapport de Zorblax', { x: 40, y: 500, size: 12, font: await d.embedFont(StandardFonts.Helvetica) });
  const pdf = await d.save();
  const direct = ((await (await upload('/api/document', pdf, 'x.pdf', 'application/pdf')).json()) as any).data;
  const streamed = (await events(await upload('/api/stream/document', pdf, 'x.pdf', 'application/pdf'))).at(-1).data;
  for (const data of [direct, streamed]) {
    assert.deepEqual(data.leaks, []);
    const copy = await fetch(data.downloadUrl);
    assert.equal(copy.status, 200);
    const read = (await readPdf(new Uint8Array(await copy.arrayBuffer()))).pages[0].text;
    assert.match(read, /Rapport de/);
    assert.doesNotMatch(read, /Zorblax/);
  }
});

test('TXT, refusals and errors', async () => {
  const txt = ((await (await upload('/api/document', text, 'x.txt', 'text/plain')).json()) as any).data;
  assert.equal(txt.anonymizedText.trim(), '[NAME], [EMAIL]');
  assert.equal(txt.downloadUrl, undefined);
  assert.equal((await post('/api/anonymize', {})).status, 400);
  assert.equal((await post('/api/anonymize', { text, provider: 'x' })).status, 400);
  assert.equal((await upload('/api/document', 'x', 'x.exe', 'application/octet-stream')).status, 400);
  assert.equal((await upload('/api/document', new Uint8Array(11 * 1024 * 1024), 'x.pdf', 'application/pdf')).status, 413);
  assert.equal((await upload('/api/document', text, 'x.txt', 'application/octet-stream')).status, 200);
  assert.equal((await fetch(`${api}/api/document/download/..%2Fpackage.json`)).status, 404);
  const broken = await upload('/api/document', '%PDF-1.7 x', 'x.pdf', 'application/pdf');
  assert.equal(((await broken.json()) as any).message, 'This PDF could not be read.');
});

test('a slow answer for one document does not hold the others', async () => {
  slow = 1500;
  const order: string[] = [];
  await Promise.all([
    upload('/api/document', 'LENT Zorblax', 'a.txt', 'text/plain').then(() => order.push('slow')),
    new Promise((ok) => setTimeout(ok, 200)).then(() => upload('/api/document', text, 'b.txt', 'text/plain')).then(() => order.push('fast')),
  ]);
  slow = 0;
  assert.deepEqual(order, ['fast', 'slow']);
});

for (const provider of ['openai', 'anthropic', 'ollama'])
  test(`${provider}: a call that hangs is tried once more, then reported`, async () => {
    slow = 4000;
    calls.length = 0;
    const start = Date.now();
    const r = await post('/api/anonymize', { text: 'LENT Zorblax', provider });
    slow = 0;
    assert.equal(r.status, 500);
    assert.ok(Date.now() - start >= 3900 && Date.now() - start < 7000);
  });

test('a refused key shows in /health and never in the answer', async () => {
  refuse = true;
  const r = await post('/api/anonymize', { text });
  assert.equal(r.status, 500);
  assert.doesNotMatch(await r.text(), /sk-secret|key/i);
  assert.equal(((await (await fetch(`${api}/health`)).json()) as any).status, 'degraded');
  refuse = false;
});
