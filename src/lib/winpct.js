// Win chance (0–100) from a centipawn score, using the same formula as Lichess.
export const winPct = (cp) => 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);

// A UCI score line ({cp} or {mate}) as centipawns from the side to move.
// Mates are mapped to ±10000 (minus distance), so they sort and convert cleanly.
export function lineToCp(line) {
  if (line.mate != null) return line.mate > 0 ? 10000 - line.mate * 10 : -10000 - line.mate * 10;
  return line.cp;
}

// Lichess move labels by win-chance drop.
export const DROP = { inaccuracy: 10, mistake: 20, blunder: 30 };

export function classify(drop) {
  if (drop >= DROP.blunder) return 'blunder';
  if (drop >= DROP.mistake) return 'mistake';
  if (drop >= DROP.inaccuracy) return 'inaccuracy';
  return 'ok';
}
