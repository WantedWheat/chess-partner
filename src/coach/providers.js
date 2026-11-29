// AI coaches called straight from the browser with your own API key (stored only in this browser).
// - Claude (paid per use): Anthropic allows browser calls when the request says so explicitly
//   with the "anthropic-dangerous-direct-browser-access" header. The name is a warning that the key
//   is visible in this browser, which is fine for a key that only you use on your own device.
// - Gemini (free tier): Google's API accepts browser calls with the key in a header.
import { SYSTEM_PROMPT, REVIEW_SCHEMA, buildCoachInput, parseReview } from './prompt.js';

export const DEFAULT_MODELS = { claude: 'claude-sonnet-5-5', gemini: 'gemini-3.8-flash' };

const userText = (body) => `Here is the game data as JSON. Write the review.\n\n${JSON.stringify(buildCoachInput(body))}`;

const fail = (message, status) => Object.assign(new Error(message), { status });

/** Runs a fetch, turning "no connection" errors into a plain message. */
async function reach(name, doFetch) {
  try {
    return await doFetch();
  } catch {
    throw fail(`Couldn’t reach ${name}. Check the internet connection and try again.`, 502);
  }
}

export async function claudeReview(body, { key, model, fetchImpl = fetch } = {}) {
  const res = await reach('Claude', () =>
    fetchImpl('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': key,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      body: JSON.stringify({
        model: model || DEFAULT_MODELS.claude,
        max_tokens: 1500,
        system: SYSTEM_PROMPT,
        tools: [{ name: 'game_review', description: 'Return the coaching review for this game.', input_schema: REVIEW_SCHEMA }],
        tool_choice: { type: 'tool', name: 'game_review' },
        messages: [{ role: 'user', content: userText(body) }],
      }),
    }),
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data?.error?.message || `Claude answered ${res.status}`;
    if (res.status === 401) throw fail('Claude rejected the API key. Check that it was copied in full.', 401);
    throw fail(msg, res.status);
  }
  const block = (data.content || []).find((b) => b.type === 'tool_use');
  if (!block) throw fail('Claude did not return a review.', 502);
  return { ...block.input, model: data.model, provider: 'claude' };
}

/**
 * Gemini's REST API, asking for JSON that matches REVIEW_SCHEMA. Google has renamed these request
 * fields over time, so if the current form is rejected (HTTP 400) it retries with the older names.
 */
export async function geminiReview(body, { key, model, fetchImpl = fetch } = {}) {
  const m = model || DEFAULT_MODELS.gemini;
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent`;
  const hint =
    '\n\nAnswer with only a JSON object with keys headline, moments (array of {ply, title, explanation, better}), clock and practice.';
  const request = (generationConfig) =>
    fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key || '' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
        contents: [{ role: 'user', parts: [{ text: userText(body) + hint }] }],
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
    res = await reach('Gemini', () => request(config));
    if (res.status !== 400) break;
  }
  if (!res.ok) {
    const detail = (await res.json().catch(() => ({})))?.error?.message || '';
    if (res.status === 429)
      throw fail(
        'Gemini’s free limit is used up for now. Try again later, use the free quick review, or copy the prompt into Claude.',
        429,
      );
    if (res.status === 401 || res.status === 403) throw fail('Gemini rejected the API key. Check that it was copied in full.', res.status);
    throw fail(`Gemini answered ${res.status}${detail ? `: ${detail}` : ''}`, 502);
  }
  const data = await res.json();
  const text = (data.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('');
  if (!text) throw fail('Gemini returned an empty answer.', 502);
  try {
    return { ...parseReview(text), model: m, provider: 'gemini' };
  } catch {
    throw fail('Gemini’s answer wasn’t valid JSON. Try again.', 502);
  }
}

/** Which coaches have a key saved. */
export const availableProviders = (keys = {}) => ({ claude: Boolean(keys.claude), gemini: Boolean(keys.gemini) });

/** Uses the requested provider if it has a key, otherwise the first one that does. */
export async function coachReview(body, keys = {}, { provider, fetchImpl } = {}) {
  const p = availableProviders(keys);
  const use = provider && p[provider] ? provider : p.claude ? 'claude' : p.gemini ? 'gemini' : null;
  if (!use) throw fail('No coach API key is set up.', 503);
  const opts = { key: keys[use], model: keys[`${use}Model`] || undefined, fetchImpl };
  return use === 'gemini' ? geminiReview(body, opts) : claudeReview(body, opts);
}
