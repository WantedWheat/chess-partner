import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../src/store/browserStore.js';
import { fetchChessComPgn, monthlyPgnUrl } from '../src/import/chesscom.js';
import { api } from '../src/api.js';
import { ChessClock } from '../src/play/clock.js';

test('games are saved and listed in date order; ids are cleaned', async () => {
  const store = createStore({ indexedDB: null });
  assert.deepEqual(await store.listGames(), []);
  await store.saveGames([{ id: 'b', date: '2026-11-02' }]);
  await store.saveGames([
    { id: 'a', date: '2026-11-01' },
    { id: '../../evil', date: '2026-11-03' },
  ]);
  assert.deepEqual(
    (await store.listGames()).map((g) => g.id),
    ['a', 'b', 'evil'],
  );
  await assert.rejects(store.saveGames([{ date: 'x' }]), /required/);
});

test('settings and keys are stored separately', () => {
  const store = createStore({ indexedDB: null });
  store.saveSettings({ level: 7 });
  store.saveKeys({ gemini: 'k' });
  assert.equal(store.getSettings().level, 7);
  assert.equal(store.getKeys().gemini, 'k');
  assert.equal(store.getSettings().gemini, undefined);
});

test('backups round-trip games and settings, never keys', async () => {
  await api.saveGames({ id: 'g1', date: '2026-11-20', moves: [] });
  await api.saveSettings({ level: 9 });
  api.saveKeys({ claude: 'secret' });
  const backup = await api.exportAll();
  assert.equal(backup.app, 'chess-partner');
  assert.equal(JSON.stringify(backup).includes('secret'), false);
  assert.equal(await api.importAll(backup), 1);
  await assert.rejects(api.importAll({ hello: 1 }), /isn’t a Chess Partner backup/);
});

test('chess.com download fetches the last N monthly archives', async () => {
  const calls = [];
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
  const pgn = await fetchChessComPgn('Me', 1, { fetchImpl: fakeFetch });
  assert.match(pgn, /2026\/11\/pgn/);
  assert.equal(calls.length, 2);
  await assert.rejects(fetchChessComPgn('nobody', 1, { fetchImpl: fakeFetch }), /No chess.com player/);
  await assert.rejects(fetchChessComPgn('bad name!', 1, { fetchImpl: fakeFetch }), /doesn’t look like/);
  await assert.rejects(
    fetchChessComPgn('me', 1, {
      fetchImpl: async () => {
        throw new TypeError('Failed to fetch');
      },
    }),
    /Couldn’t reach chess.com/,
  );
  assert.equal(monthlyPgnUrl('GenieObserver', 2026, 11), 'https://api.chess.com/pub/player/genieobserver/games/2026/11/pgn');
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
