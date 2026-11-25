import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Chess } from 'chess.js';
import { analyzeGame, buildAnalysis } from '../src/analysis/analyze.js';
import { parseChessComPgns } from '../src/import/pgn.js';
import { buildProfile, openingBookSan, nextLevel, scoreWeaknesses } from '../src/profile/profile.js';
import { createNodeEngine } from './helpers/nodeEngine.js';

const pgnText = readFileSync(new URL('./fixtures/sample.pgn', import.meta.url), 'utf8');

let engine;
before(async () => {
  engine = await createNodeEngine();
});
after(() => engine.quit());

test('chess.com PGNs become game records with clocks', () => {
  const games = parseChessComPgns(pgnText, 'TestPlayer');
  assert.equal(games.length, 3, 'skips the game the player is not in');
  const [g1, g2, g3] = games;
  assert.equal(g1.playerColor, 'w');
  assert.equal(g1.result, 'loss');
  assert.equal(g1.termination, 'time');
  assert.equal(g1.speed, 'bullet');
  assert.equal(g1.moves.length, 15);
  assert.equal(g1.moves[0].clockMs, 60000);
  assert.equal(g1.moves[1].clockMs, 59800);
  assert.equal(g1.moves[0].by, 'player');
  assert.equal(g1.moves[1].by, 'opp');
  assert.equal(g1.id, 'cc-1001');
  assert.equal(g2.playerColor, 'b', 'username match ignores case');
  assert.deepEqual([g2.result, g2.termination, g2.inc], ['win', 'checkmate', 1]);
  assert.equal(g3.speed, 'rapid');
});

test('analysis finds the blunder, the clocks and the time loss', async () => {
  const [g1] = parseChessComPgns(pgnText, 'TestPlayer');
  const a = await analyzeGame(engine, g1, { depth: 8 });
  assert.equal(a.evals.length, 16);
  const mine = a.perMove.filter((m) => m.by === 'player');
  assert.equal(mine.length, 8);
  // 4. Ng5 spent 3.2s (58.2 -> 55.0), 6. Nxf7 spent 10s
  assert.equal(mine[3].spent, 3200);
  assert.equal(mine[5].spent, 10000);
  assert.equal(mine[5].clockBefore, 50000);
  assert.ok(a.summary.phaseTime[0].avg != null);
  assert.ok(a.summary.blunders + a.summary.mistakes >= 1, '8. Qxd5+ gives away material');
  for (const m of a.moments) {
    assert.ok(Array.isArray(m.best) && m.best.length > 0, 'moments carry the engine line in SAN');
    assert.ok(m.fen && new Chess(m.fen));
  }
});

test('mate is scored as a finished position', async () => {
  const [, g2] = parseChessComPgns(pgnText, 'TestPlayer');
  const a = await analyzeGame(engine, g2, { depth: 6 });
  assert.equal(a.evals[a.evals.length - 1], -10000); // White is mated
  assert.equal(a.summary.finalWp, 100); // the player (Black) won
});

// Synthetic analysed games for profile tests (no engine needed).
function fakeGame(i, { result, termination = 'checkmate', reached = false, gifts = [0, 0], first = ['e4', 'e5'], color = 'w' }) {
  const perMove = [];
  for (let k = 0; k < 20; k++) {
    const by = (k % 2 === 0) === (color === 'w') ? 'player' : 'opp';
    perMove.push({
      ply: k,
      n: Math.floor(k / 2) + 1,
      by,
      san: k < 2 ? first[k] : 'a3',
      clockBefore: 60000 - k * 2500,
      oppClock: 60000 - k * 2400,
      spent: by === 'player' ? (k === 10 ? 6000 : 1200) : 1000,
      wb: 50,
      wa: 50,
    });
  }
  return {
    id: `g${i}`,
    speed: 'bullet',
    playerColor: color,
    result,
    termination,
    analysis: { perMove, summary: { reachedWinning: reached ? { n: 12 } : null, giftsReceived: gifts[0], giftsMissed: gifts[1] } },
  };
}

test('profile picks the weakest area as the training focus', () => {
  const games = [];
  for (let i = 0; i < 10; i++)
    games.push(fakeGame(i, { result: i < 3 ? 'win' : 'loss', termination: i < 3 ? 'checkmate' : 'time', reached: true, gifts: [2, 0] }));
  const p = buildProfile(games);
  assert.equal(p.games, 10);
  assert.equal(p.conversion.rate, 30);
  assert.equal(p.gifts.rate, 0);
  assert.equal(p.focus, 'convert');
  assert.ok(p.weaknesses.find((w) => w.id === 'clock'));
  assert.equal(p.time.longThinkShare > 0, true);
});

test('not enough data means no focus', () => {
  const p = buildProfile([fakeGame(1, { result: 'loss' })]);
  assert.equal(p.focus, 'none');
  assert.deepEqual(scoreWeaknesses({ ...p }).length, 0);
});

test('opening plan steers into the weakest opening', () => {
  const games = [];
  for (let i = 0; i < 6; i++) games.push(fakeGame(i, { result: 'loss', color: 'b', first: ['d4', 'e5'] }));
  for (let i = 6; i < 12; i++) games.push(fakeGame(i, { result: 'win', color: 'b', first: ['e4', 'e5'] }));
  for (let i = 12; i < 17; i++) games.push(fakeGame(i, { result: 'loss', color: 'w', first: ['e4', 'c5'] }));
  const p = buildProfile(games);
  assert.equal(openingBookSan(p, 'w', []), 'd4');
  assert.equal(openingBookSan(p, 'b', ['e4']), 'c5');
  assert.equal(openingBookSan(p, 'b', ['d4']), null);
  assert.equal(openingBookSan(p, 'w', ['e4', 'e5']), null);
});

test('auto level moves one step and stays in range', () => {
  assert.equal(nextLevel(6, 'win'), 7);
  assert.equal(nextLevel(6, 'loss'), 5);
  assert.equal(nextLevel(6, 'draw'), 6);
  assert.equal(nextLevel(20, 'win'), 20);
  assert.equal(nextLevel(1, 'loss'), 1);
});

test('flagged while winning is detected from the final position', () => {
  const fens = [new Chess().fen()];
  const c = new Chess();
  const sans = [];
  for (const m of ['e4', 'e5']) {
    sans.push(c.move(m).san);
    fens.push(c.fen());
  }
  const game = {
    playerColor: 'w',
    base: 60,
    inc: 0,
    result: 'loss',
    termination: 'time',
    moves: [
      { uci: 'e2e4', clockMs: 60000 },
      { uci: 'e7e5', clockMs: 59000 },
    ],
  };
  const evals = [
    { cp: 0, pv: [] },
    { cp: 30, pv: [] },
    { cp: 900, pv: [] },
  ];
  const a = buildAnalysis(game, fens, sans, evals, 8);
  assert.equal(a.summary.flaggedWhileWinning, true);
});
