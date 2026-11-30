// Tests for the coach function (functions/) and the app's client for it (src/coach/remote.js).
// No npm packages needed, so the Cloudflare deploy workflow can run this file on its own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handle } from '../functions/handler.js';
import { createNodeServer } from '../functions/node-server.js';
import { remoteHealth, remoteReview, cleanUrl } from '../src/coach/remote.js';

const ENV = { ACCESS_CODE: 'open sesame', GEMINI_API_KEY: 'g-key' };
const ORIGIN = 'https://wantedwheat.github.io';
const req = (path, { method = 'GET', code = 'open sesame', body, origin = ORIGIN } = {}) =>
  new Request(`https://coach.example${path}`, {
    method,
    headers: {
      ...(code ? { Authorization: `Bearer ${code}` } : {}),
      ...(origin ? { Origin: origin } : {}),
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });

const geminiOk = (text = '{"headline":"From the server","moments":[],"clock":"c","practice":"p"}') => {
  const calls = [];
  const fetchImpl = async (url, opts) => {
    calls.push({ url, key: opts.headers['x-goog-api-key'] });
    return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text }] } }] }) };
  };
  return { fetchImpl, calls };
};

const payload = { playerColor: 'w', base: 60, inc: 0, result: 'loss', termination: 'time', sans: ['e4'], summary: {}, moments: [] };

test('needs the access code', async () => {
  assert.equal((await handle(req('/health', { code: null }), ENV)).status, 401);
  assert.equal((await handle(req('/health', { code: 'open sesamE' }), ENV)).status, 401);
  assert.equal((await handle(req('/health'), { GEMINI_API_KEY: 'x' })).status, 500, 'refuses to run with no ACCESS_CODE set');
});

test('health says which coaches have keys, and allows the app site', async () => {
  const res = await handle(req('/health'), ENV);
  assert.equal(res.status, 200);
  assert.deepEqual((await res.json()).providers, { claude: false, gemini: true });
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), ORIGIN);
  const other = await handle(req('/health', { origin: 'https://evil.example' }), ENV);
  assert.equal(other.headers.get('Access-Control-Allow-Origin'), null, 'other websites get no CORS permission');
});

test('preflight requests are answered without the access code', async () => {
  const res = await handle(new Request('https://coach.example/coach', { method: 'OPTIONS', headers: { Origin: ORIGIN } }), ENV);
  assert.equal(res.status, 204);
  assert.match(res.headers.get('Access-Control-Allow-Headers'), /authorization/);
});

test('coach route uses the server’s own key and returns the review', async () => {
  const { fetchImpl, calls } = geminiOk();
  const res = await handle(req('/coach', { method: 'POST', body: { ...payload, provider: 'gemini' } }), ENV, { fetchImpl });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).headline, 'From the server');
  assert.equal(calls[0].key, 'g-key');
});

test('a bad AI key is not confused with a wrong access code', async () => {
  const fetchImpl = async () => ({ ok: false, status: 403, json: async () => ({}) });
  const res = await handle(req('/coach', { method: 'POST', body: { ...payload, provider: 'gemini' } }), ENV, { fetchImpl });
  assert.equal(res.status, 502);
  assert.match((await res.json()).error, /Gemini rejected the API key/);
});

test('bad requests', async () => {
  const bad = new Request('https://coach.example/coach', {
    method: 'POST',
    headers: { Authorization: 'Bearer open sesame' },
    body: 'not json',
  });
  assert.equal((await handle(bad, ENV)).status, 400);
  const big = new Request('https://coach.example/coach', {
    method: 'POST',
    headers: { Authorization: 'Bearer open sesame' },
    body: 'x'.repeat(300 * 1024),
  });
  assert.equal((await handle(big, ENV)).status, 413);
  assert.equal((await handle(req('/nope'), ENV)).status, 404);
  assert.equal(
    (await handle(req('/coach', { method: 'POST', body: payload }), { ACCESS_CODE: 'open sesame' })).status,
    503,
    'no AI keys set',
  );
});

test('the same function runs as a plain Node server, and the app client talks to it', async () => {
  const { fetchImpl } = geminiOk();
  const server = createNodeServer(ENV, { fetchImpl });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}/`;
  try {
    assert.deepEqual(await remoteHealth(url, 'open sesame'), { gemini: true, claude: false });
    const review = await remoteReview(url, 'open sesame', payload, 'gemini');
    assert.equal(review.headline, 'From the server');
    await assert.rejects(remoteHealth(url, 'wrong'), /access code is wrong/);
  } finally {
    server.close();
  }
  await assert.rejects(remoteHealth('http://127.0.0.1:9', 'x'), /Couldn’t reach the coach server/);
  assert.equal(cleanUrl(' https://a.workers.dev/// '), 'https://a.workers.dev');
});
