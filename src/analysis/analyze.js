// Post-game analysis: Stockfish on every position, then the time-trouble stats from the clocks.
import { Chess } from 'chess.js';
import { winPct, lineToCp, classify, DROP } from '../lib/winpct.js';
import { playUci, pvToSan, other } from '../lib/chessutil.js';

export const ANALYSIS_VERSION = 1;
export const WINNING = 85; // "clearly winning" win chance
export const GIFT = 30; // an opponent move that hands you 30+ points
export const GAVE_BACK = 20; // your next move drops 20+ points

export const PHASES = [
  ['Moves 1–5', 1, 5],
  ['Moves 6–10', 6, 10],
  ['Moves 11–20', 11, 20],
  ['Moves 21–30', 21, 30],
  ['Moves 31+', 31, Infinity],
];
export const CLOCK_BUCKETS = [
  ['40s+', 40000, Infinity],
  ['20–40s', 20000, 40000],
  ['10–20s', 10000, 20000],
  ['5–10s', 5000, 10000],
  ['Under 5s', 0, 5000],
];

const fenTurn = (fen) => fen.split(' ')[1];
const fenMoveNo = (fen) => Number(fen.split(' ')[5]) || 1;

/** Evaluate every position of the game. cp values are from White's side. */
export async function evaluatePositions(engine, fens, { depth = 10, onProgress } = {}) {
  const evals = [];
  for (let i = 0; i < fens.length; i++) {
    const c = new Chess(fens[i]);
    let ev;
    if (c.isCheckmate()) ev = { cp: c.turn() === 'w' ? -10000 : 10000, best: null, pv: [] };
    else if (c.isStalemate() || c.isInsufficientMaterial() || c.isThreefoldRepetition()) ev = { cp: 0, best: null, pv: [] };
    else {
      const r = await engine.analyse(fens[i], { depth });
      const l = r.lines[0];
      const stm = l ? lineToCp(l) : 0;
      ev = { cp: c.turn() === 'w' ? stm : -stm, best: r.bestmove, pv: l ? l.pv : [] };
    }
    evals.push(ev);
    if (onProgress) onProgress((i + 1) / fens.length);
  }
  return evals;
}

/**
 * Analyse a saved game record (see README "Game records").
 * @returns {Promise<object>} the `analysis` object stored on the record
 */
export async function analyzeGame(engine, game, { depth = 10, onProgress } = {}) {
  const chess = new Chess(game.startFen || undefined);
  const fens = [chess.fen()];
  const sans = [];
  for (const m of game.moves) {
    const mv = playUci(chess, m.uci);
    if (!mv) break;
    sans.push(mv.san);
    fens.push(chess.fen());
  }
  const evals = await evaluatePositions(engine, fens, { depth, onProgress });
  return buildAnalysis(game, fens, sans, evals, depth);
}

/** Pure part of the analysis (no engine), so it can be tested on its own. */
export function buildAnalysis(game, fens, sans, evals, depth) {
  const P = game.playerColor;
  const sign = P === 'w' ? 1 : -1;
  const baseMs = (game.base || 0) * 1000;
  const incMs = (game.inc || 0) * 1000;
  const clock = { w: baseMs, b: baseMs };
  const perMove = [];

  for (let i = 0; i < sans.length; i++) {
    const side = fenTurn(fens[i]);
    const m = game.moves[i] || {};
    const before = clock[side];
    let spent = m.spentMs;
    if (spent == null && m.clockMs != null && baseMs) spent = Math.max(0, before + incMs - m.clockMs);
    perMove.push({
      ply: i,
      n: fenMoveNo(fens[i]),
      by: side === P ? 'player' : 'opp',
      san: sans[i],
      uci: m.uci,
      clockBefore: baseMs ? Math.round(before) : null,
      oppClock: baseMs ? Math.round(clock[other(side)]) : null,
      spent: spent == null ? null : Math.round(spent),
      wb: round1(winPct(sign * evals[i].cp)),
      wa: round1(winPct(sign * evals[i + 1].cp)),
      kind: m.kind || undefined,
    });
    if (m.clockMs != null) clock[side] = m.clockMs;
  }

  // Gifts: an opponent move that raises your win chance by 30+; missed if your reply drops 20+.
  let giftsReceived = 0;
  let giftsMissed = 0;
  for (let i = 0; i < perMove.length; i++) {
    const pm = perMove[i];
    if (pm.by === 'opp' && pm.wa - pm.wb >= GIFT) {
      const reply = perMove[i + 1];
      if (reply && reply.by === 'player') {
        giftsReceived++;
        reply.afterGift = true;
        if (reply.wb - reply.wa >= GAVE_BACK) {
          giftsMissed++;
          reply.missedGift = true;
        }
      }
    }
  }

  const mine = perMove.filter((m) => m.by === 'player');
  for (const m of mine) m.cls = classify(m.wb - m.wa);
  const live = mine.filter((m) => m.wb > 2 && m.wb < 98);
  const count = (cls) => live.filter((m) => m.cls === cls).length;

  const reached = mine.find((m) => m.wa >= WINNING) || null;
  const finalWp = round1(winPct(sign * evals[evals.length - 1].cp));
  const flaggedWhileWinning = game.result === 'loss' && game.termination === 'time' && finalWp >= 70;

  const timed = mine.filter((m) => m.spent != null);
  const totalSpent = timed.reduce((s, m) => s + m.spent, 0);
  const long = timed.filter((m) => m.spent >= 4000);
  const phaseTime = PHASES.map(([phase, lo, hi]) => {
    const ms = timed.filter((m) => m.n >= lo && m.n <= hi);
    return { phase, moves: ms.length, avg: ms.length ? round1(ms.reduce((s, m) => s + m.spent, 0) / ms.length / 1000) : null };
  });
  const clockAt = {};
  for (const n of [10, 20, 30]) {
    const m = mine.find((x) => x.n === n);
    if (m && m.clockBefore != null) clockAt[n] = { me: m.clockBefore, opp: m.oppClock };
  }

  // Key moments: biggest drops (blunders/mistakes, incl. missed gifts), with engine lines for the coach.
  const moments = mine
    .filter((m) => m.wb - m.wa >= DROP.mistake && m.wb > 2)
    .sort((a, b) => b.wb - b.wa - (a.wb - a.wa))
    .slice(0, 4)
    .sort((a, b) => a.ply - b.ply)
    .map((m) => ({
      ply: m.ply,
      n: m.n,
      san: m.san,
      type: m.missedGift ? 'missed_gift' : m.cls,
      wb: m.wb,
      wa: m.wa,
      clockBefore: m.clockBefore,
      spent: m.spent,
      fen: fens[m.ply],
      best: pvToSan(fens[m.ply], evals[m.ply].pv, 5),
      bestUci: evals[m.ply].best,
      refutation: pvToSan(fens[m.ply + 1], evals[m.ply + 1].pv, 4),
    }));

  return {
    version: ANALYSIS_VERSION,
    depth,
    evals: evals.map((e) => e.cp),
    best: evals.map((e) => e.best),
    perMove,
    moments,
    summary: {
      playerMoves: mine.length,
      blunders: count('blunder'),
      mistakes: count('mistake'),
      inaccuracies: count('inaccuracy'),
      giftsReceived,
      giftsMissed,
      reachedWinning: reached ? { ply: reached.ply, n: reached.n, clock: reached.clockBefore, oppClock: reached.oppClock } : null,
      converted: Boolean(reached) && game.result === 'win',
      flaggedWhileWinning,
      finalWp,
      phaseTime,
      longThinkShare: totalSpent ? Math.round((100 * long.reduce((s, m) => s + m.spent, 0)) / totalSpent) : null,
      longMoveShare: timed.length ? Math.round((100 * long.length) / timed.length) : null,
      clockAt,
    },
  };
}

const round1 = (v) => Math.round(v * 10) / 10;
