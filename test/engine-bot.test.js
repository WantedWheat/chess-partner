import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import { parseInfo } from '../src/engine/uci.js';
import { chooseMove, findGift, botThinkMs, levelSettings } from '../src/bot/bot.js';
import { winPct } from '../src/lib/winpct.js';
import { createNodeEngine } from './helpers/nodeEngine.js';

let engine;
before(async () => {
  engine = await createNodeEngine();
});
after(() => engine.quit());

test('parseInfo reads score, multipv and pv; skips bound and pv-less lines', () => {
  const a = parseInfo('info depth 12 seldepth 19 multipv 2 score cp -38 nodes 1 nps 1 time 3 pv g1f3 b8c6');
  assert.deepEqual(a, { multipv: 2, depth: 12, cp: -38, pv: ['g1f3', 'b8c6'] });
  assert.equal(parseInfo('info depth 5 score mate -3 pv e1e2').mate, -3);
  assert.equal(parseInfo('info depth 9 score cp 20 lowerbound pv e2e4'), null);
  assert.equal(parseInfo('info string NNUE evaluation using nn.nnue'), null);
  assert.equal(parseInfo('info depth 0 score mate 0'), null);
});

test('engine analyses with MultiPV', async () => {
  const fen = new Chess().fen();
  const r = await engine.analyse(fen, { depth: 8, multipv: 3 });
  assert.equal(r.lines.length, 3);
  assert.ok(r.bestmove);
  assert.equal(r.lines[0].pv[0], r.bestmove);
});

test('levels get stronger: depth up, randomness down', () => {
  const l1 = levelSettings(1);
  const l20 = levelSettings(20);
  assert.ok(l1.depth < l20.depth);
  assert.ok(l1.temperature > l20.temperature);
  assert.ok(l1.randomMoveChance > 0.05 && l20.randomMoveChance === 0);
  assert.equal(levelSettings(99).level, 20);
});

test('level 20 finds mate in one', async () => {
  // White to move: Qh5xf7#
  const fen = 'r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4';
  const m = await chooseMove(engine, fen, { level: 20, rng: () => 0.99 });
  assert.equal(m.uci, 'h5f7');
});

test('every level returns a legal move', async () => {
  const fen = 'r2q1rk1/ppp2ppp/2np1n2/2b1p1B1/2B1P1b1/2NP1N2/PPP2PPP/R2Q1RK1 w - - 0 8';
  const legal = new Chess(fen).moves({ verbose: true }).map((m) => m.from + m.to + (m.promotion || ''));
  for (const level of [1, 5, 10, 15, 20]) {
    const m = await chooseMove(engine, fen, { level });
    assert.ok(legal.includes(m.uci), `level ${level} played ${m.uci}`);
  }
});

test('book move is played when given', async () => {
  const m = await chooseMove(engine, new Chess().fen(), { level: 10, bookMove: 'd2d4' });
  assert.deepEqual([m.uci, m.kind], ['d2d4', 'book']);
});

test('gift finder hands over material', async () => {
  const fen = 'r1bqkb1r/pppp1ppp/2n2n2/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4';
  const r = await engine.analyse(fen, { depth: 8 });
  const bestWp = winPct(r.lines[0].cp);
  const gift = await findGift(engine, fen, bestWp);
  assert.ok(gift, 'expected a gift move');
  assert.ok(gift.drop >= 25 && gift.drop <= 55);
});

test('bot think time stays human and within the clock', () => {
  const rng = () => 0.5;
  const opening = botThinkMs({ clockMs: 60000, moveNumber: 2, legalCount: 30, rng });
  assert.ok(opening >= 250 && opening <= 700);
  const mid = botThinkMs({ clockMs: 40000, moveNumber: 15, legalCount: 35, rng });
  assert.ok(mid > 500 && mid < 8000, String(mid));
  const low = botThinkMs({ clockMs: 3000, moveNumber: 40, legalCount: 20, rng });
  assert.ok(low <= 600, String(low));
  const pressure = botThinkMs({ clockMs: 40000, moveNumber: 15, legalCount: 35, focus: 'convert', playerWinning: true, rng });
  assert.ok(pressure < mid);
});
