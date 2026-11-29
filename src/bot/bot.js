// The sparring bot: picks a move at a given level, with optional "training focus" behaviour.
import { Chess } from 'chess.js';
import { winPct, lineToCp } from '../lib/winpct.js';
import { moveToUci, uciToObj } from '../lib/chessutil.js';

export const MIN_LEVEL = 1;
export const MAX_LEVEL = 20;

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/**
 * How a level plays. Lower levels search shallower, pick from a wider spread of moves,
 * and sometimes just play a random move (the way real low-rated bullet players hang pieces).
 * `roughRating` is only a rough guide for the label; Auto mode is what really calibrates the bot to you.
 */
export function levelSettings(level) {
  const L = clamp(Math.round(level), MIN_LEVEL, MAX_LEVEL);
  const f = (L - 1) / (MAX_LEVEL - 1);
  return {
    level: L,
    depth: Math.round(2 + f * 12),
    multipv: 8,
    temperature: 1 + 30 * Math.pow(1 - f, 1.5),
    randomMoveChance: Math.max(0, 0.1 * (1 - f * 1.15)),
    roughRating: Math.round((400 + f * 1800) / 50) * 50,
  };
}

/** Sampling weight boost for "fight back" moves when the player is winning (focus: convert). */
function trickiness(chess, uci) {
  const m = chess.moves({ verbose: true }).find((x) => moveToUci(x) === uci);
  if (!m) return 0;
  let bonus = 0;
  if (m.san.includes('+')) bonus += 3; // checks are annoying to face with no time
  if (m.captured) bonus -= 2; // avoid trades: keep the position messy
  return bonus;
}

function softmaxPick(cands, temperature, rng) {
  const best = Math.max(...cands.map((c) => c.score));
  const weights = cands.map((c) => Math.exp((c.score - best) / temperature));
  const total = weights.reduce((a, b) => a + b, 0);
  let r = rng() * total;
  for (let i = 0; i < cands.length; i++) {
    r -= weights[i];
    if (r <= 0) return cands[i];
  }
  return cands[cands.length - 1];
}

/**
 * Finds a deliberate "gift": a move that drops the bot's win chance by 25–55 points, preferring
 * ones where the opponent's best reply is a capture (a hanging piece the player should punish).
 */
export async function findGift(engine, fen, bestWp) {
  const chess = new Chess(fen);
  const legal = chess.moves({ verbose: true });
  const res = await engine.analyse(fen, { depth: 6, multipv: Math.min(legal.length, 40) });
  const options = [];
  for (const line of res.lines) {
    const wp = winPct(lineToCp(line));
    const drop = bestWp - wp;
    if (drop < 25 || drop > 55) continue;
    const reply = line.pv[1];
    let capture = false;
    if (reply) {
      const after = new Chess(fen);
      try {
        after.move(uciToObj(line.pv[0]));
        const r = after.move(uciToObj(reply));
        capture = Boolean(r && r.captured);
      } catch {
        /* ignore */
      }
    }
    options.push({ uci: line.pv[0], drop, capture });
  }
  if (!options.length) return null;
  options.sort((a, b) => Number(b.capture) - Number(a.capture) || a.drop - b.drop);
  return options[0];
}

/**
 * Choose the bot's move.
 * @param {import('../engine/uci.js').UciEngine} engine
 * @param {string} fen
 * @param {object} ctx
 * @param {number} ctx.level 1–20
 * @param {string} [ctx.focus] 'convert' | 'gifts' | 'clock' | 'opening' | 'none'
 * @param {number} [ctx.giftsLeft] deliberate gifts still allowed this game
 * @param {number} [ctx.moveNumber]
 * @param {string|null} [ctx.bookMove] UCI move to play from the opening plan, if any
 * @param {number} [ctx.movetime] cap on search time in ms
 * @param {() => number} [ctx.rng]
 * @returns {Promise<{uci: string, kind: string, wp?: number, bestWp?: number}>}
 */
export async function chooseMove(engine, fen, ctx) {
  const rng = ctx.rng || Math.random;
  const s = levelSettings(ctx.level);
  const chess = new Chess(fen);
  const legal = chess.moves({ verbose: true });
  if (!legal.length) throw new Error('No legal moves');
  if (legal.length === 1) return { uci: moveToUci(legal[0]), kind: 'forced' };

  if (ctx.bookMove && legal.some((m) => moveToUci(m) === ctx.bookMove)) {
    return { uci: ctx.bookMove, kind: 'book' };
  }

  const res = await engine.analyse(fen, {
    depth: s.depth,
    multipv: Math.min(s.multipv, legal.length),
    movetime: ctx.movetime,
  });
  const cands = res.lines.map((l) => ({ uci: l.pv[0], wp: winPct(lineToCp(l)) }));
  if (!cands.length) {
    const uci = res.bestmove || moveToUci(legal[0]);
    return { uci, kind: 'fallback' };
  }
  const bestWp = Math.max(...cands.map((c) => c.wp));

  // Training: hand the player a piece now and then, in balanced positions, to test the gift check.
  if (ctx.focus === 'gifts' && (ctx.giftsLeft ?? 0) > 0 && (ctx.moveNumber ?? 0) >= 6 && bestWp >= 30 && bestWp <= 75 && rng() < 0.1) {
    const gift = await findGift(engine, fen, bestWp);
    if (gift) return { uci: gift.uci, kind: 'gift', wp: bestWp - gift.drop, bestWp };
  }

  // A natural slip, more common at low levels.
  if (rng() < s.randomMoveChance) {
    const m = legal[Math.floor(rng() * legal.length)];
    return { uci: moveToUci(m), kind: 'slip', bestWp };
  }

  let pool = cands.map((c) => ({ ...c, score: c.wp }));
  const playerWinning = bestWp <= 20;
  if (ctx.focus === 'convert' && playerWinning) {
    // Fight back: among near-best moves, prefer checks and avoid trades.
    pool = pool.filter((c) => bestWp - c.wp <= 6).map((c) => ({ ...c, score: c.wp + trickiness(chess, c.uci) }));
  }
  const pick = softmaxPick(pool, s.temperature, rng);
  return { uci: pick.uci, kind: 'engine', wp: pick.wp, bestWp };
}

/**
 * How long the bot "thinks" (wall-clock ms, charged to its clock), shaped like a human bullet player:
 * quick in the opening and on forced moves, spending more in the middlegame, panicking when low.
 */
export function botThinkMs({
  clockMs,
  incMs = 0,
  moveNumber,
  legalCount,
  isRecapture = false,
  focus,
  playerWinning = false,
  rng = Math.random,
}) {
  let t;
  if (moveNumber <= 5) t = 250 + rng() * 450;
  else {
    const movesLeft = Math.max(12, 40 - moveNumber);
    t = (clockMs / movesLeft + incMs * 0.8) * (0.5 + rng());
  }
  if (legalCount <= 3 || isRecapture) t = Math.min(t, 200 + rng() * 300);
  if (focus === 'convert' && playerWinning) t *= 0.45; // flag-hunt: make them finish fast
  if (focus === 'clock' && moveNumber > 8 && moveNumber < 30) t *= 0.75; // keep a quick pace in the middlegame
  if (clockMs < 10000) t = Math.min(t, 150 + rng() * 450);
  return Math.round(Math.max(120, Math.min(t, clockMs * 0.2)));
}
