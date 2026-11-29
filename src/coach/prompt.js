// What every AI coach (Claude, Gemini, or a pasted chat) is told. Shared by the browser and the server.

export const SYSTEM_PROMPT = `You are a chess coach reviewing one of your student's bullet games (1-minute or similar).
The student is a strong tactician (2000+ puzzle rating) whose bullet rating is much lower, mostly because of clock habits: slow middlegame thinks, not finishing won positions fast, and missing opponents' blunders under time pressure.

You get engine facts from Stockfish: for key moments, the move played, the win chance before and after (from the student's side, 0-100), seconds on the clock, how long they thought, the engine's best line, and the opponent's best reply after the move played.

Rules:
- Use only the moves and lines given. Never invent variations or evaluations. If the data does not show why a move was bad, say what the engine preferred and keep the explanation general.
- When the refutation starts with a capture, name the piece that was left hanging. When the best line starts with a capture or check the student missed, say so.
- Be direct and encouraging. Plain words; explain chess terms briefly the first time you use one.
- Bullet-specific advice is welcome: premoves, simplifying when ahead, keeping a pace, a quick safety check before each move.
- Keep each text field to 1-3 short sentences.`;

/** JSON Schema for a review. Claude gets it as a tool's input schema, Gemini as its response schema. */
export const REVIEW_SCHEMA = {
  type: 'object',
  properties: {
    headline: { type: 'string', description: 'One sentence: the main lesson of this game.' },
    moments: {
      type: 'array',
      description: 'Up to 4 key moments, in game order, taken from the moments provided.',
      items: {
        type: 'object',
        properties: {
          ply: { type: 'integer', description: 'The ply number given for this moment.' },
          title: { type: 'string', description: 'Short label, e.g. "Move 14: Nxe5 hung the queen".' },
          explanation: { type: 'string', description: 'What went wrong, in plain words.' },
          better: { type: 'string', description: 'What to play or look for instead.' },
        },
        required: ['ply', 'title', 'explanation'],
      },
    },
    clock: { type: 'string', description: 'How they used their clock this game.' },
    practice: { type: 'string', description: 'One concrete thing to do differently next game.' },
  },
  required: ['headline', 'moments', 'clock', 'practice'],
};

/** The request the app sends for one analysed game. */
export function coachPayload(record, profile) {
  return {
    playerColor: record.playerColor,
    base: record.base,
    inc: record.inc,
    result: record.result,
    termination: record.termination,
    botLevel: record.botLevel,
    focus: record.focus,
    sans: record.analysis.perMove.map((m) => m.san),
    summary: record.analysis.summary,
    moments: record.analysis.moments,
    profile:
      profile && profile.weaknesses ? { focus: profile.focus, weaknesses: profile.weaknesses.slice(0, 3).map((w) => w.detail) } : null,
  };
}

/** Keeps the prompt small and free of anything but chess facts. */
export function buildCoachInput(body) {
  const g = body || {};
  const sec = (ms) => (ms == null ? null : Math.round(ms / 100) / 10);
  return {
    student_color: g.playerColor === 'w' ? 'white' : 'black',
    time_control: `${g.base}+${g.inc}`,
    result: g.result,
    ended_by: g.termination,
    bot_level: g.botLevel ?? null,
    training_focus: g.focus ?? null,
    moves_san: Array.isArray(g.sans) ? g.sans.slice(0, 300).join(' ') : '',
    summary: g.summary ?? {},
    moments: (g.moments || []).slice(0, 6).map((m) => ({
      ply: m.ply,
      move: `${m.n}${m.ply % 2 === 0 ? '.' : '...'} ${m.san}`,
      type: m.type,
      win_chance_before: m.wb,
      win_chance_after: m.wa,
      clock_seconds_before: sec(m.clockBefore),
      think_seconds: sec(m.spent),
      engine_best_line: (m.best || []).join(' '),
      opponent_best_reply_line: (m.refutation || []).join(' '),
    })),
    student_profile: g.profile ?? null,
  };
}

/** Text to paste into a Claude (or any) chat: the coaching rules plus the game data. */
export function chatPrompt(body) {
  return `${SYSTEM_PROMPT}

Reply in this shape, briefly:
1. One-sentence headline: the main lesson of this game.
2. Up to 4 key moments, in game order: the move, what went wrong, and what to look for instead.
3. Clock: how I used my time.
4. One thing to practise next game.

Here is the game data as JSON:
${JSON.stringify(buildCoachInput(body), null, 1)}`;
}

/** Tolerant reader for a model's JSON answer (strips code fences, fills gaps). */
export function parseReview(text) {
  const cleaned = String(text || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/```\s*$/, '');
  const data = JSON.parse(cleaned);
  return {
    headline: String(data.headline || ''),
    moments: Array.isArray(data.moments)
      ? data.moments
          .filter((m) => m && typeof m === 'object')
          .map((m) => ({
            ply: Number(m.ply),
            title: String(m.title || ''),
            explanation: String(m.explanation || ''),
            better: m.better ? String(m.better) : undefined,
          }))
      : [],
    clock: String(data.clock || ''),
    practice: String(data.practice || ''),
  };
}
