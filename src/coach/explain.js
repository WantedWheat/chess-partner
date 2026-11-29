// The free, built-in coach: plain-English notes generated straight from Stockfish's findings.
// No AI involved. It recognises a few common patterns (hanging pieces, forks, mates, missed gifts)
// and otherwise says what the engine preferred.
import { Chess } from 'chess.js';
import { pieceValue } from '../lib/chessutil.js';

const NAME = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
const secs = (ms) => `${(ms / 1000).toFixed(1)}s`;
const moveLabel = (m) => `${m.n}${m.ply % 2 === 0 ? '.' : '...'} ${m.san}`;

function tryMove(chess, san) {
  try {
    return chess.move(san);
  } catch {
    return null;
  }
}

/** Squares of `color`'s pieces (value ≥ 3, plus the king) that the piece on `from` attacks. */
function forkTargets(chess, from, color) {
  const out = [];
  for (const row of chess.board()) {
    for (const sq of row) {
      if (!sq || sq.color !== color) continue;
      if (sq.type !== 'k' && pieceValue[sq.type] < 3) continue;
      if (chess.attackers(sq.square, chess.get(from).color).includes(from)) out.push(sq);
    }
  }
  return out;
}

/** What went wrong with the move, judged by the opponent's best reply. */
function describeRefutation(m) {
  const line = m.refutation || [];
  if (!line.length) return null;
  const mateAt = line.findIndex((s) => s.includes('#'));
  if (mateAt === 0) return { tag: 'allowed mate', text: `This allowed mate in one: ${line[0]}.` };
  if (mateAt > 0) return { tag: 'allowed mate', text: `This allowed a forced checkmate: ${line.slice(0, mateAt + 1).join(' ')}.` };

  const board = new Chess(m.fen);
  const played = tryMove(board, m.san);
  if (!played) return null;
  const reply = tryMove(board, line[0]);
  if (!reply) return null;

  if (reply.san.includes('+')) {
    const targets = forkTargets(board, reply.to, played.color).filter((t) => t.type !== 'k');
    if (targets.length) {
      return {
        tag: 'walked into a fork',
        text: `${reply.san} is a check that also hits your ${NAME[targets[0].type]} on ${targets[0].square}: a fork.`,
      };
    }
  }
  if (reply.captured) {
    const piece = NAME[reply.captured];
    // You captured something at least as valuable: their capture is just a recapture (a trade).
    const wasTrade = played.captured && pieceValue[played.captured] >= pieceValue[reply.captured];
    // You take back on the same square later in the line: it's an exchange, not a free piece.
    const weRecapture = [line[1], line[3]].some((san) => san && san.includes('x') && san.replace(/[+#]/g, '').endsWith(reply.to));
    if (wasTrade && line.length >= 3) {
      const ours = tryMove(board, line[1]);
      const next = ours && tryMove(board, line[2]);
      if (next && next.captured) {
        return {
          tag: `lost your ${NAME[next.captured]}`,
          text: `After the trade on ${reply.to}, ${next.san} wins your ${NAME[next.captured]} on ${next.to}. Stockfish's line: ${line.join(' ')}.`,
        };
      }
    }
    if (!wasTrade && !weRecapture) {
      const own =
        reply.to === played.to
          ? `${played.san} put your ${piece} on ${reply.to} where`
          : `After ${played.san}, your ${piece} on ${reply.to} was loose and`;
      return { tag: `hung your ${piece}`, text: `${own} ${reply.san} takes it. Stockfish's line: ${line.join(' ')}.` };
    }
    return { tag: 'mistake', text: `This allows an exchange that favours your opponent: ${line.join(' ')}.` };
  }
  return { tag: 'mistake', text: `Stockfish's best answer is ${line.join(' ')}.` };
}

/** What you should have done instead, from the engine's best line. */
function describeBetter(m) {
  const best = m.best || [];
  if (!best.length) return null;
  const mateAt = best.findIndex((s) => s.includes('#'));
  if (mateAt === 0) return `${best[0]} was checkmate.`;
  if (mateAt > 0 && mateAt <= 6) return `You had a forced checkmate: ${best.slice(0, mateAt + 1).join(' ')}.`;
  const board = new Chess(m.fen);
  const mv = tryMove(board, best[0]);
  if (mv && mv.captured && pieceValue[mv.captured] >= 3) {
    return m.type === 'missed_gift'
      ? `Their last move left a ${NAME[mv.captured]} on ${mv.to} to take: ${best[0]} grabs it.`
      : `${best[0]} takes the ${NAME[mv.captured]} on ${mv.to}.`;
  }
  if (mv && mv.san.includes('+')) return `${best[0]}, a check, was stronger. Line: ${best.slice(0, 4).join(' ')}.`;
  return `Stockfish preferred ${best[0]} (${best.slice(0, 4).join(' ')}).`;
}

function clockNote(m) {
  if (m.clockBefore != null && m.clockBefore < 5000) return ` You had under 5 seconds left: a quick safety check still pays.`;
  if (m.spent != null && m.spent >= 4000) return ` You spent ${secs(m.spent)} on this move and still missed it.`;
  return '';
}

/**
 * Build a review in the same shape the AI coaches return.
 * @param {object} game a game record with `analysis`
 */
export function explainGame(game) {
  const a = game.analysis;
  if (!a) return null;
  const s = a.summary;
  const moments = [];
  let hung = 0;
  for (const m of a.moments) {
    const ref = describeRefutation(m);
    if (ref && ref.tag.startsWith('hung')) hung++;
    const label = m.type === 'missed_gift' ? 'missed a gift' : ref ? ref.tag : m.type;
    moments.push({
      ply: m.ply,
      title: `${moveLabel(m)}: ${label}`,
      explanation: `Your win chance went from ${Math.round(m.wb)}% to ${Math.round(m.wa)}%. ${ref ? ref.text : ''}${clockNote(m)}`.trim(),
      better: describeBetter(m) || undefined,
    });
  }

  const won = s.reachedWinning;
  let headline;
  if (s.flaggedWhileWinning) headline = `You were winning but ran out of time. Once you're clearly ahead, trade pieces and play fast.`;
  else if (won && game.result === 'loss') headline = `You had a winning position from move ${won.n} but let it slip.`;
  else if (s.giftsMissed >= 2) headline = `Your opponent blundered ${s.giftsReceived} times and you missed ${s.giftsMissed} of them.`;
  else if (s.blunders >= 2 && hung >= 2) headline = `${s.blunders} blunders, mostly pieces left hanging, decided this game.`;
  else if (s.blunders >= 2) headline = `${s.blunders} blunders decided this game.`;
  else if (game.result === 'win' && s.blunders === 0) headline = 'Clean game: no blunders.';
  else if (a.moments.length) {
    const big = a.moments.reduce((x, y) => (y.wb - y.wa > x.wb - x.wa ? y : x));
    headline = `The biggest swing was ${moveLabel(big)}.`;
  } else headline = 'No big mistakes found in this game.';

  const parts = [];
  const at20 = s.clockAt && s.clockAt[20];
  if (at20) parts.push(`At move 20 you had ${secs(at20.me)} to your opponent's ${secs(at20.opp)}.`);
  if (s.longThinkShare != null && s.longThinkShare >= 25)
    parts.push(`${s.longThinkShare}% of your thinking time went on moves of 4 seconds or more.`);
  if (game.termination === 'time' && game.result === 'loss') parts.push('You lost on time.');
  if (!parts.length) parts.push('No clock trouble this game.');

  let practice;
  if (s.flaggedWhileWinning || (won && !s.converted && game.result !== 'win'))
    practice = 'When you get clearly ahead, simplify: trade pieces, recapture right away, and premove.';
  else if (s.giftsMissed >= 1) practice = 'Gift check: after every opponent move, ask what they just left undefended.';
  else if (hung >= 1) practice = 'Before each move, ask: what can their next move capture?';
  else if (s.longThinkShare != null && s.longThinkShare >= 30) practice = 'Cap your thinks at about 3 seconds before move 20.';
  else practice = 'Keep the same pace and the same safety check next game.';

  return { headline, moments, clock: parts.join(' '), practice, source: 'built-in' };
}
