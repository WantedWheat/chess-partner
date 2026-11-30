// Builds "what the bot knows about you" from analysed games, and picks a training focus.
import { CLOCK_BUCKETS, PHASES, GAVE_BACK } from '../analysis/analyze.js';

export const FOCUSES = {
  convert: {
    label: 'Converting wins',
    plan: 'When you get a winning position, the bot fights back, avoids trades and moves fast to pressure your clock. Finish it quickly.',
  },
  gifts: {
    label: 'Punishing gifts',
    plan: 'The bot will hang a piece on purpose now and then. Check every move: what did it just leave undefended?',
  },
  clock: {
    label: 'Clock management',
    plan: 'The bot keeps a quick middlegame pace. Keep up: no long thinks before move 20.',
  },
  opening: {
    label: 'Your weakest opening',
    plan: 'The bot steers into the opening you score worst in, so you get reps there.',
  },
  none: { label: 'Just play', plan: 'No special training this game. The bot simply plays at its level.' },
};

const clamp01 = (v) => Math.max(0, Math.min(1, v));
const pct = (a, b) => (b ? Math.round((100 * a) / b) : null);
const scoreOf = (r) => (r === 'win' ? 1 : r === 'draw' ? 0.5 : 0);

/**
 * @param {object[]} games game records (any source); only analysed fast games (bullet and blitz) count
 * @param {object} [opts]
 * @param {string[]} [opts.speeds]
 */
export function buildProfile(games, { speeds = ['bullet', 'blitz'] } = {}) {
  const G = games.filter((g) => speeds.includes(g.speed) && g.analysis && g.analysis.perMove);
  const record = { win: 0, loss: 0, draw: 0 };
  for (const g of G) record[g.result] = (record[g.result] || 0) + 1;

  // Conversion
  const reached = G.filter((g) => g.analysis.summary.reachedWinning);
  const converted = reached.filter((g) => g.result === 'win').length;
  const lostOnTimeWinning = reached.filter((g) => g.result === 'loss' && g.termination === 'time').length;

  // Gifts
  const giftsReceived = G.reduce((s, g) => s + g.analysis.summary.giftsReceived, 0);
  const giftsMissed = G.reduce((s, g) => s + g.analysis.summary.giftsMissed, 0);

  // Time
  const losses = G.filter((g) => g.result === 'loss');
  const timeLosses = losses.filter((g) => g.termination === 'time').length;
  const mine = G.flatMap((g) => g.analysis.perMove.filter((m) => m.by === 'player'));
  const timed = mine.filter((m) => m.spent != null);
  const totalSpent = timed.reduce((s, m) => s + m.spent, 0);
  const longSpent = timed.filter((m) => m.spent >= 4000).reduce((s, m) => s + m.spent, 0);
  const live = mine.filter((m) => m.wb > 2 && m.wb < 98 && m.clockBefore != null);
  const blunderByClock = CLOCK_BUCKETS.map(([label, lo, hi]) => {
    const ms = live.filter((m) => m.clockBefore >= lo && m.clockBefore < hi);
    const b = ms.filter((m) => m.wb - m.wa >= 30).length;
    return { label, moves: ms.length, blunders: b, rate: ms.length ? Math.round((1000 * b) / ms.length) / 10 : null };
  });
  const phaseTime = PHASES.map(([phase, lo, hi]) => {
    const ms = timed.filter((m) => m.n >= lo && m.n <= hi);
    return { phase, moves: ms.length, avg: ms.length ? Math.round(ms.reduce((s, m) => s + m.spent, 0) / ms.length / 100) / 10 : null };
  });
  const blunders = live.filter((m) => m.wb - m.wa >= 30).length;

  // Openings: as Black, by White's first move; as White, by your first move + their reply.
  const asBlack = new Map();
  const asWhite = new Map();
  for (const g of G) {
    const pm = g.analysis.perMove;
    if (!pm.length) continue;
    if (g.playerColor === 'b') bump(asBlack, pm[0].san, { whiteMove: pm[0].san }, g.result);
    else if (pm[1]) bump(asWhite, `${pm[0].san} ${pm[1].san}`, { myMove: pm[0].san, reply: pm[1].san }, g.result);
  }
  const openings = {
    asBlack: finishBuckets(asBlack),
    asWhite: finishBuckets(asWhite),
  };

  const stats = {
    games: G.length,
    record,
    conversion: { reached: reached.length, converted, rate: pct(converted, reached.length), lostOnTime: lostOnTimeWinning },
    gifts: { received: giftsReceived, missed: giftsMissed, rate: pct(giftsMissed, giftsReceived) },
    time: {
      losses: losses.length,
      timeLosses,
      timeLossShare: pct(timeLosses, losses.length),
      longThinkShare: pct(longSpent, totalSpent),
      blunderByClock,
      phaseTime,
    },
    blunders: { total: blunders, perGame: G.length ? Math.round((10 * blunders) / G.length) / 10 : null },
    openings,
  };

  const weaknesses = scoreWeaknesses(stats);
  return { ...stats, weaknesses, strengths: findStrengths(stats), focus: pickFocus(weaknesses) };
}

function bump(map, key, base, result) {
  const b = map.get(key) || { key, ...base, games: 0, points: 0 };
  b.games++;
  b.points += scoreOf(result);
  map.set(key, b);
}

// `adj` pulls small samples toward 50% (as if you'd also scored 3/6 in six more games),
// so a bad week in a rare opening doesn't outrank a real habit.
function finishBuckets(map) {
  return [...map.values()]
    .map((b) => ({ ...b, score: Math.round((100 * b.points) / b.games), adj: Math.round((100 * (b.points + 3)) / (b.games + 6)) }))
    .sort((a, b) => b.games - a.games);
}

/** 0 = fine, 1 = big weakness. Each needs a minimum sample before it counts. */
export function scoreWeaknesses(s) {
  const out = [];
  if (s.conversion.reached >= 5) {
    out.push({
      id: 'convert',
      score: clamp01((85 - s.conversion.rate) / 50),
      detail: `You converted ${s.conversion.converted} of ${s.conversion.reached} winning positions (${s.conversion.rate}%).`,
    });
  }
  if (s.gifts.received >= 8) {
    out.push({
      id: 'gifts',
      score: clamp01((s.gifts.rate - 15) / 45),
      detail: `When your opponent blundered, your next move gave ${GAVE_BACK}+ points back ${s.gifts.missed} of ${s.gifts.received} times (${s.gifts.rate}%).`,
    });
  }
  if (s.time.losses >= 5) {
    const low = s.time.blunderByClock.find((b) => b.label === 'Under 5s');
    const high = s.time.blunderByClock.find((b) => b.label === '40s+');
    const pressure = low && high && low.moves >= 20 && high.rate ? clamp01((low.rate / Math.max(1, high.rate) - 1) / 3) : 0;
    out.push({
      id: 'clock',
      score: Math.max(clamp01((s.time.timeLossShare - 30) / 50), pressure),
      detail: `${s.time.timeLosses} of your ${s.time.losses} losses came on time (${s.time.timeLossShare}%). Long thinks use ${s.time.longThinkShare ?? '–'}% of your time.`,
    });
  }
  const worst = [...s.openings.asBlack.map((b) => ({ ...b, as: 'black' })), ...s.openings.asWhite.map((b) => ({ ...b, as: 'white' }))]
    .filter((b) => b.games >= 5)
    .sort((a, b) => a.adj - b.adj)[0];
  if (worst) {
    const name = worst.as === 'black' ? `as Black against 1.${worst.whiteMove}` : `as White in 1.${worst.myMove} ${worst.reply}`;
    out.push({
      id: 'opening',
      score: clamp01((50 - worst.adj) / 30),
      detail: `You score ${worst.score}% ${name} (${worst.games} games).`,
      bucket: worst,
    });
  }
  return out.sort((a, b) => b.score - a.score);
}

export function pickFocus(weaknesses) {
  const top = weaknesses[0];
  return top && top.score >= 0.15 ? top.id : 'none';
}

function findStrengths(s) {
  const out = [];
  const high = s.time.blunderByClock.find((b) => b.label === '40s+');
  if (high && high.moves >= 50 && high.rate != null && high.rate < 4)
    out.push(`Accurate when you have time: you blunder on only ${high.rate}% of moves with 40+ seconds left.`);
  if (s.conversion.reached >= 5 && s.conversion.rate >= 80) out.push(`You convert ${s.conversion.rate}% of your winning positions.`);
  if (s.gifts.received >= 8 && s.gifts.rate <= 15)
    out.push(`You punish blunders: you gave back only ${s.gifts.rate}% of the gifts you got.`);
  const best = [...s.openings.asWhite, ...s.openings.asBlack].filter((b) => b.games >= 5).sort((a, b) => b.score - a.score)[0];
  if (best && best.score >= 60) {
    const name = best.whiteMove ? `as Black against 1.${best.whiteMove}` : `as White in 1.${best.myMove} ${best.reply}`;
    out.push(`You score ${best.score}% ${name}.`);
  }
  const early = s.time.phaseTime[0];
  if (early && early.moves >= 30 && early.avg != null && early.avg <= 1)
    out.push(`Fast openings: about ${early.avg}s per move in moves 1–5.`);
  return out;
}

/** Opening plan for the bot's first move when the focus is 'opening'. Returns SAN or null. */
export function openingBookSan(profile, botColor, historySan) {
  if (!profile || !profile.openings) return null;
  if (botColor === 'w' && historySan.length === 0) {
    const pick = profile.openings.asBlack.filter((b) => b.games >= 5 && b.score < 50).sort((a, b) => a.adj - b.adj)[0];
    return pick ? pick.whiteMove : null;
  }
  if (botColor === 'b' && historySan.length === 1) {
    const pick = profile.openings.asWhite
      .filter((b) => b.myMove === historySan[0] && b.games >= 4 && b.score < 50)
      .sort((a, b) => a.adj - b.adj)[0];
    return pick ? pick.reply : null;
  }
  return null;
}

/** Auto level: +1 after a win, −1 after a loss, unchanged after a draw. */
export function nextLevel(level, result, { min = 1, max = 20 } = {}) {
  const d = result === 'win' ? 1 : result === 'loss' ? -1 : 0;
  return Math.max(min, Math.min(max, level + d));
}
