// The coach: turns Stockfish's numbers into a plain-English review using Claude.
import Anthropic from '@anthropic-ai/sdk';

export const DEFAULT_MODEL = 'claude-sonnet-5-5';

const SYSTEM = `You are a chess coach reviewing one of your student's bullet games (1-minute or similar).
The student is a strong tactician (2000+ puzzle rating) whose bullet rating is much lower, mostly because of clock habits: slow middlegame thinks, not finishing won positions fast, and missing opponents' blunders under time pressure.

You get engine facts from Stockfish: for key moments, the move played, the win chance before and after (from the student's side, 0-100), seconds on the clock, how long they thought, the engine's best line, and the opponent's best reply after the move played.

Rules:
- Use only the moves and lines given. Never invent variations or evaluations. If the data does not show why a move was bad, say what the engine preferred and keep the explanation general.
- When the refutation starts with a capture, name the piece that was left hanging. When the best line starts with a capture or check the student missed, say so.
- Be direct and encouraging. Plain words; explain chess terms briefly the first time you use one.
- Bullet-specific advice is welcome: premoves, simplifying when ahead, keeping a pace, a quick safety check before each move.
- Keep each text field to 1-3 short sentences.`;

const REVIEW_TOOL = {
  name: 'game_review',
  description: 'Return the coaching review for this game.',
  input_schema: {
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
  },
};

export function coachAvailable() {
  return Boolean(process.env.ANTHROPIC_API_KEY);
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

export async function coachReview(body, { client, model } = {}) {
  const anthropic = client || new Anthropic();
  const input = buildCoachInput(body);
  const msg = await anthropic.messages.create({
    model: model || process.env.CLAUDE_MODEL || DEFAULT_MODEL,
    max_tokens: 1500,
    system: SYSTEM,
    tools: [REVIEW_TOOL],
    tool_choice: { type: 'tool', name: REVIEW_TOOL.name },
    messages: [
      {
        role: 'user',
        content: `Here is the game data as JSON. Write the review with the game_review tool.\n\n${JSON.stringify(input)}`,
      },
    ],
  });
  const block = msg.content.find((b) => b.type === 'tool_use');
  if (!block) throw new Error('The coach did not return a review.');
  return { ...block.input, model: msg.model };
}
