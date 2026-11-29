import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server/index.js';
import { buildCoachInput } from '../server/coach.js';
import { ChessClock } from '../src/play/clock.js';

let server;
let base;
let dir;
const calls = [];

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'chess-partner-'));
  const fakeFetch = async (url) => {
    calls.push(url);
    if (url.endsWith('/games/archives')) {
      if (url.includes('/nobody/')) return { ok: false, status: 404 };
      return {
        ok: true,
        status: 200,
        json: async () => ({
          archives: ['https://api.chess.com/pub/player/me/games/2026/10', 'https://api.chess.com/pub/player/me/games/2026/11'],
        }),
      };
    }
    return { ok: true, status: 200, text: async () => `[Event "${url}"]` };
  };
  const app = createApp({ dataDir: dir, fetchImpl: fakeFetch, coach: async (body) => ({ headline: `ok ${body.result}` }) });
  await new Promise((r) => {
    server = app.listen(0, '127.0.0.1', r);
  });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => {
  server.close();
  rmSync(dir, { recursive: true, force: true });
});

const j = async (path, opts = {}) => {
  const r = await fetch(base + path, { ...opts, headers: { 'Content-Type': 'application/json' } });
  return { status: r.status, body: await r.json() };
};

test('games are saved and listed in date order', async () => {
  assert.deepEqual((await j('/api/games')).body, []);
  await j('/api/games', { method: 'POST', body: JSON.stringify({ id: 'b', date: '2026-11-02', moves: [] }) });
  await j('/api/games', { method: 'POST', body: JSON.stringify([{ id: 'a', date: '2026-11-01', moves: [] }]) });
  const list = (await j('/api/games')).body;
  assert.deepEqual(
    list.map((g) => g.id),
    ['a', 'b'],
  );
  const bad = await j('/api/games', { method: 'POST', body: JSON.stringify({ date: 'x' }) });
  assert.equal(bad.status, 400);
});

test('ids cannot escape the data folder', async () => {
  await j('/api/games', { method: 'POST', body: JSON.stringify({ id: '../../evil', date: '2026-11-03' }) });
  const list = (await j('/api/games')).body;
  assert.ok(list.some((g) => g.id === 'evil'));
});

test('settings round-trip', async () => {
  await j('/api/settings', { method: 'PUT', body: JSON.stringify({ level: 7 }) });
  assert.equal((await j('/api/settings')).body.level, 7);
});

test('chess.com proxy fetches the last N monthly archives', async () => {
  const r = await j('/api/chesscom/Me?months=1');
  assert.equal(r.status, 200);
  assert.equal(r.body.months, 1);
  assert.match(r.body.pgn, /2026\/11\/pgn/);
  assert.equal((await j('/api/chesscom/nobody')).status, 404);
  assert.equal((await j('/api/chesscom/bad%20name!')).status, 400);
});

test('coach endpoint needs an API key', async () => {
  const saved = process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;
  assert.equal((await j('/api/coach', { method: 'POST', body: '{}' })).status, 503);
  process.env.ANTHROPIC_API_KEY = 'test-key';
  const r = await j('/api/coach', { method: 'POST', body: JSON.stringify({ result: 'win' }) });
  assert.deepEqual(r.body, { headline: 'ok win' });
  if (saved) process.env.ANTHROPIC_API_KEY = saved;
  else delete process.env.ANTHROPIC_API_KEY;
});

test('coach input keeps only chess facts', () => {
  const input = buildCoachInput({
    playerColor: 'b',
    base: 60,
    inc: 0,
    result: 'loss',
    termination: 'time',
    sans: ['e4', 'e5'],
    moments: [
      { ply: 1, n: 1, san: 'e5', type: 'blunder', wb: 60, wa: 20, clockBefore: 12345, spent: 4100, best: ['c5'], refutation: ['Nf3'] },
    ],
    secret: 'nope',
  });
  assert.equal(input.student_color, 'black');
  assert.equal(input.moments[0].move, '1... e5');
  assert.equal(input.moments[0].clock_seconds_before, 12.3);
  assert.equal(input.secret, undefined);
});

test('clock: first move each side is free, then time and increment count', async () => {
  const flags = [];
  const c = new ChessClock(1000, 100, { onFlag: (col) => flags.push(col), schedule: (fn) => setTimeout(fn, 5) });
  assert.equal(c.press('w', true), 0);
  assert.equal(c.running, null);
  c.press('b', true);
  assert.equal(c.running, 'w');
  await new Promise((r) => setTimeout(r, 120));
  const spent = c.press('w');
  assert.ok(spent >= 100 && spent < 400, String(spent));
  assert.ok(Math.abs(c.ms.w - (1000 - spent + 100)) < 2);
  assert.equal(c.running, 'b');
  await new Promise((r) => setTimeout(r, 1200));
  assert.deepEqual(flags, ['b']);
  assert.equal(c.remaining('b'), 0);
});

test('many quick settings saves do not collide', async () => {
  const results = await Promise.all(
    Array.from({ length: 20 }, (_, i) => j('/api/settings', { method: 'PUT', body: JSON.stringify({ level: i }) })),
  );
  assert.ok(results.every((r) => r.status === 200));
  assert.equal(typeof (await j('/api/settings')).body.level, 'number');
});
