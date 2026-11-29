// Turns a chess.com PGN export into game records the app can analyse.
import { Chess } from 'chess.js';
import { moveToUci, parseTimeControl, speedOf } from '../lib/chessutil.js';

const CLK = /\[%clk\s+(\d+):(\d+):(\d+(?:\.\d+)?)\]/;

export function splitPgns(text) {
  return String(text || '')
    .replace(/\r\n?/g, '\n')
    .split(/\n\s*\n(?=\[Event\s)/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function termination(h, result) {
  const t = String(h.Termination || '').toLowerCase();
  if (t.includes('insufficient material') && t.includes('timeout')) return 'time-vs-insufficient';
  if (t.includes('on time')) return 'time';
  for (const k of ['checkmate', 'resignation', 'abandoned', 'stalemate', 'repetition', 'agreement', 'insufficient material', '50-move']) {
    if (t.includes(k)) return k === 'resignation' ? 'resign' : k === 'insufficient material' ? 'insufficient' : k;
  }
  return result === 'draw' ? 'draw' : 'other';
}

/**
 * @param {string} pgn one game
 * @param {string} username the player's chess.com username
 * @returns {object|null} a game record, or null if it isn't a standard game the player is in
 */
export function pgnToRecord(pgn, username) {
  const chess = new Chess();
  try {
    chess.loadPgn(pgn);
  } catch {
    return null;
  }
  const h = chess.getHeaders();
  if (h.Variant && h.Variant !== 'Standard') return null;
  if (h.SetUp === '1') return null;
  const me = String(username || '').toLowerCase();
  const white = String(h.White || '').toLowerCase();
  const black = String(h.Black || '').toLowerCase();
  if (me !== white && me !== black) return null;
  const playerColor = me === white ? 'w' : 'b';
  const tc = parseTimeControl(h.TimeControl);
  if (!tc) return null;

  const clockByFen = new Map();
  for (const { fen, comment } of chess.getComments()) {
    const m = CLK.exec(comment || '');
    if (m) clockByFen.set(fen, Math.round((Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])) * 1000));
  }
  const replay = new Chess();
  const moves = [];
  for (const mv of chess.history({ verbose: true })) {
    replay.move(mv);
    moves.push({
      uci: moveToUci(mv),
      san: mv.san,
      clockMs: clockByFen.get(replay.fen()) ?? null,
      by: replay.turn() === playerColor ? 'opp' : 'player',
    });
  }

  let result = 'draw';
  if (h.Result === '1-0') result = playerColor === 'w' ? 'win' : 'loss';
  else if (h.Result === '0-1') result = playerColor === 'b' ? 'win' : 'loss';
  else if (h.Result !== '1/2-1/2') return null;

  const date = (h.UTCDate || h.Date || '').replace(/\./g, '-');
  const time = h.UTCTime || '00:00:00';
  const link = h.Link || '';
  const rating = (k) => (h[k] && /^\d+$/.test(h[k]) ? Number(h[k]) : null);
  return {
    id: 'cc-' + (link.split('/').pop() || `${date}-${time}`).replace(/[^a-zA-Z0-9_-]/g, ''),
    source: 'chesscom',
    link: /^https:\/\//.test(link) ? link : undefined,
    date: `${date}T${time}Z`,
    playerColor,
    base: tc.base,
    inc: tc.inc,
    speed: speedOf(tc.base, tc.inc),
    result,
    termination: termination(h, result),
    opponent: { name: playerColor === 'w' ? h.Black : h.White, rating: rating(playerColor === 'w' ? 'BlackElo' : 'WhiteElo') },
    playerRating: rating(playerColor === 'w' ? 'WhiteElo' : 'BlackElo'),
    moves,
  };
}

export function parseChessComPgns(text, username) {
  return splitPgns(text)
    .map((p) => pgnToRecord(p, username))
    .filter(Boolean);
}
