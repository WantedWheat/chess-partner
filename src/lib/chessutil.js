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

/** True if `color` cannot possibly checkmate (lone king, or king plus one minor piece). */
export function cannotMate(chess, color) {
  let minors = 0;
  for (const row of chess.board()) {
    for (const sq of row) {
      if (!sq || sq.color !== color) continue;
      if (sq.type === 'k') continue;
      if (sq.type === 'n' || sq.type === 'b') minors++;
      else return false;
    }
  }
  return minors <= 1;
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
