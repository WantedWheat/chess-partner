// AI coaches: turn Stockfish's numbers into a plain-English review.
// - Claude (paid per use): needs ANTHROPIC_API_KEY
// - Gemini (has a free tier): needs GEMINI_API_KEY from Google AI Studio
// The free built-in coach and "Copy for Claude" run in the browser and need no key.
import Anthropic from '@anthropic-ai/sdk';
import { SYSTEM_PROMPT, REVIEW_SCHEMA, buildCoachInput, parseReview } from '../src/coach/prompt.js';

export const DEFAULT_MODEL = 'claude-sonnet-5-5';
export const DEFAULT_GEMINI_MODEL = 'gemini-3.8-flash';
export { buildCoachInput };

export function providers() {
  return {
    claude: Boolean(process.env.ANTHROPIC_API_KEY),
    gemini: Boolean(process.env.GEMINI_API_KEY),
  };
}

export function coachAvailable() {
  const p = providers();
  return p.claude || p.gemini;
}

export const models = () => ({
  claude: process.env.CLAUDE_MODEL || DEFAULT_MODEL,
  gemini: process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL,
});

const userText = (body) => `Here is the game data as JSON. Write the review.\n\n${JSON.stringify(buildCoachInput(body))}`;

export async function claudeReview(body, { client, model } = {}) {
  const anthropic = client || new Anthropic();
  const msg = await anthropic.messages.create({
    model: model || models().claude,
    max_tokens: 1500,
    system: SYSTEM_PROMPT,
    tools: [{ name: 'game_review', description: 'Return the coaching review for this game.', input_schema: REVIEW_SCHEMA }],
    tool_choice: { type: 'tool', name: 'game_review' },
    messages: [{ role: 'user', content: userText(body) }],
  });
  const block = msg.content.find((b) => b.type === 'tool_use');
  if (!block) throw new Error('Claude did not return a review.');
  return { ...block.input, model: msg.model, provider: 'claude' };
}

/**
 * Gemini's REST API. Asks for JSON matching REVIEW_SCHEMA. Google has renamed these request fields
 * over time, so if the current form is rejected (HTTP 400) it retries with the older names.
 */
export async function geminiReview(body, { fetchImpl = fetch, model } = {}) {
  const m = model || models().gemini;
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent`;
  const schemaHint = `\n\nAnswer with only a JSON object with keys headline, moments (array of {ply, title, explanation, better}), clock and practice.`;
  const request = (generationConfig) =>
    fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY || '' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
        contents: [{ role: 'user', parts: [{ text: userText(body) + schemaHint }] }],
        generationConfig: { ...generationConfig, maxOutputTokens: 2048 },
      }),
    });

  const attempts = [
    { responseFormat: { text: { mimeType: 'APPLICATION_JSON', schema: REVIEW_SCHEMA } } },
    { responseMimeType: 'application/json', responseJsonSchema: REVIEW_SCHEMA },
    { responseMimeType: 'application/json' },
  ];
  let res;
  for (const config of attempts) {
    res = await request(config);
    if (res.status !== 400) break;
  }
  if (!res.ok) {
    let detail = '';
    try {
      detail = (await res.json())?.error?.message || '';
    } catch {
      /* no body */
    }
    const message =
      res.status === 429
        ? 'Gemini’s free limit is used up for now. Try again later, use the free built-in review, or copy the prompt into Claude.'
        : res.status === 403 || res.status === 401
          ? 'Gemini rejected the API key. Check GEMINI_API_KEY in your .env or Codespaces secrets.'
          : `Gemini answered ${res.status}${detail ? `: ${detail}` : ''}`;
    const err = new Error(message);
    err.status = res.status === 429 ? 429 : 502;
    throw err;
  }
  const data = await res.json();
  const text = (data.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('');
  if (!text) throw Object.assign(new Error('Gemini returned an empty answer.'), { status: 502 });
  let review;
  try {
    review = parseReview(text);
  } catch {
    throw Object.assign(new Error('Gemini’s answer wasn’t valid JSON. Try again.'), { status: 502 });
  }
  return { ...review, model: m, provider: 'gemini' };
}

/** Picks the provider the app asked for, or the first one with a key. */
export async function coachReview(body, deps = {}) {
  const p = providers();
  const want = body && body.provider;
  const provider = want && p[want] ? want : p.claude ? 'claude' : p.gemini ? 'gemini' : null;
  if (!provider) throw Object.assign(new Error('No coach API key is set.'), { status: 503 });
  return provider === 'gemini' ? geminiReview(body, deps) : claudeReview(body, deps);
}
