import { Chess } from 'chess.js';

export const other = (c) => (c === 'w' ? 'b' : 'w');

export function uciToObj(uci) {
  return { from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci.length > 4 ? uci[4] : undefined };
}

export const moveToUci = (m) => m.from + m.to + (m.promotion || '');

/** Plays a UCI move on a chess.js board. Returns the move or null if illegal. */
export function playUci(chess, uci) {
  try {
    return chess.move(uciToObj(uci));
  } catch {
    return null;
  }
}

/**
 * Legal moves for a from→to input. Several results means a promotion (one per piece).
 * Moving the king onto its own rook means castling on that side, as on chess.com and lichess.
 */
export function candidateMoves(chess, from, to) {
  const moves = chess.moves({ square: from, verbose: true });
  const direct = moves.filter((m) => m.to === to);
  if (direct.length) return direct;
  const piece = chess.get(from);
  const target = chess.get(to);
  if (piece && piece.type === 'k' && target && target.type === 'r' && target.color === piece.color) {
    const side = to[0] > from[0] ? 'k' : 'q';
    return moves.filter((m) => m.flags.includes(side));
  }
  return [];
}

/** Converts a UCI principal variation to SAN, stopping at the first illegal move. */
export function pvToSan(fen, pv, max = 6) {
  const c = new Chess(fen);
  const out = [];
  for (const uci of (pv || []).slice(0, max)) {
    const m = playUci(c, uci);
    if (!m) break;
    out.push(m.san);
  }
  return out;
}

/**
 * Could `color` still checkmate by any series of legal moves (with the opponent's help)?
 * This is the official rule for a flag: if your opponent runs out of time but you couldn't
 * possibly mate, the game is a draw instead of a win.
 * - Any pawn, rook or queen: yes.
 * - Two minor pieces (except bishops that all stand on one square colour): yes.
 * - One knight: yes, if the opponent has anything besides their king to block their own king in.
 * - Bishops on one square colour: only if the opponent has a pawn, knight, rook, queen or
 *   a bishop on the other colour (something that can block on the squares the bishops can't reach).
 */
export function canStillCheckmate(chess, color) {
  const mine = { p: 0, n: 0, b: 0, r: 0, q: 0 };
  const theirs = { p: 0, n: 0, b: 0, r: 0, q: 0 };
  const myBishopShades = new Set();
  const theirBishopShades = new Set();
  chess.board().forEach((row, r) =>
    row.forEach((sq, f) => {
      if (!sq || sq.type === 'k') return;
      const side = sq.color === color ? mine : theirs;
      side[sq.type]++;
      if (sq.type === 'b') (sq.color === color ? myBishopShades : theirBishopShades).add((r + f) % 2);
    }),
  );
  if (mine.p || mine.r || mine.q) return true;
  if (mine.n + mine.b === 0) return false;
  if (mine.n >= 2 || (mine.n >= 1 && mine.b >= 1)) return true;
  if (mine.b >= 1) {
    if (myBishopShades.size > 1) return true;
    const [shade] = myBishopShades;
    return theirs.p + theirs.n + theirs.r + theirs.q > 0 || [...theirBishopShades].some((s) => s !== shade);
  }
  return theirs.p + theirs.n + theirs.b + theirs.r + theirs.q > 0; // a lone knight
}

/** "60" -> {base:60, inc:0}; "120+1" -> {base:120, inc:1} */
export function parseTimeControl(tc) {
  const m = /^(\d+)(?:\+(\d+(?:\.\d+)?))?$/.exec(String(tc || ''));
  if (!m) return null;
  return { base: Number(m[1]), inc: Number(m[2] || 0) };
}

/** Lichess-style speed buckets from estimated game length (base + 40 × increment). */
export function speedOf(base, inc) {
  const est = base + 40 * inc;
  if (est < 30) return 'ultrabullet';
  if (est < 180) return 'bullet';
  if (est < 480) return 'blitz';
  return 'rapid';
}

export function formatClock(ms) {
  const t = Math.max(0, ms);
  if (t < 10000) return (Math.floor(t / 100) / 10).toFixed(1);
  const s = Math.floor(t / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export const pieceValue = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
