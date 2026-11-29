// The coach function: holds your AI keys so the app doesn't have to.
//
// It's written against the web-standard Request/Response API, so the same code runs on
// Cloudflare Workers (functions/worker.js), on any Node server (functions/node-server.js),
// and in the tests. Moving to a "real" server later means running node-server.js somewhere.
//
// Routes (all need the header  Authorization: Bearer <ACCESS_CODE>):
//   GET  /health  → { ok, providers: { gemini, claude } }   which keys this server has
//   POST /coach   → a game review. Body: the app's coach payload plus { provider }
//
// Settings (environment variables / Cloudflare secrets):
//   ACCESS_CODE        required: a long passphrase only you know; the app sends it with every call
//   GEMINI_API_KEY     optional: free tier
//   ANTHROPIC_API_KEY  optional: paid per use
//   GEMINI_MODEL, CLAUDE_MODEL   optional model overrides
//   ALLOWED_ORIGINS    optional: comma-separated sites allowed to call from a browser
import { availableProviders, coachReview } from '../src/coach/providers.js';

export const DEFAULT_ORIGINS = ['https://wantedwheat.github.io', 'http://localhost:5173', 'http://127.0.0.1:5173', 'http://localhost:4173'];
const MAX_BODY = 256 * 1024; // a game summary is a few KB; anything this big is not from the app

const keysFrom = (env) => ({
  gemini: env.GEMINI_API_KEY || '',
  claude: env.ANTHROPIC_API_KEY || '',
  geminiModel: env.GEMINI_MODEL || undefined,
  claudeModel: env.CLAUDE_MODEL || undefined,
});

/** Compares in constant time, so response timing doesn't leak how much of a guess was right. */
function sameSecret(a, b) {
  const x = new TextEncoder().encode(String(a));
  const y = new TextEncoder().encode(String(b));
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] || 0) ^ (y[i] || 0);
  return diff === 0;
}

function corsHeaders(request, env) {
  const origin = request.headers.get('Origin');
  const allowed = env.ALLOWED_ORIGINS
    ? env.ALLOWED_ORIGINS.split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    : DEFAULT_ORIGINS;
  if (!origin || !(allowed.includes(origin) || allowed.includes('*'))) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'authorization, content-type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

/**
 * @param {Request} request
 * @param {Record<string, string|undefined>} env
 * @param {{ fetchImpl?: typeof fetch }} [deps] lets tests stand in for Google and Anthropic
 */
export async function handle(request, env = {}, { fetchImpl } = {}) {
  const cors = corsHeaders(request, env);
  const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...cors } });

  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (!env.ACCESS_CODE) return json(500, { error: 'This coach server has no ACCESS_CODE set yet.' });
  const auth = /^Bearer (.+)$/.exec(request.headers.get('Authorization') || '');
  if (!auth || !sameSecret(auth[1], env.ACCESS_CODE)) return json(401, { error: 'Wrong access code.' });

  const path = new URL(request.url).pathname.replace(/\/+$/, '') || '/';
  if (request.method === 'GET' && path === '/health') {
    return json(200, { ok: true, providers: availableProviders(keysFrom(env)) });
  }
  if (request.method === 'POST' && path === '/coach') {
    if (Number(request.headers.get('content-length') || 0) > MAX_BODY) return json(413, { error: 'Request too large.' });
    const text = await request.text();
    if (text.length > MAX_BODY) return json(413, { error: 'Request too large.' });
    let body;
    try {
      body = JSON.parse(text);
    } catch {
      return json(400, { error: 'The request body must be JSON.' });
    }
    const { provider, ...payload } = body || {};
    try {
      return json(200, await coachReview(payload, keysFrom(env), { provider, fetchImpl }));
    } catch (e) {
      // A rejected AI key (401/403 from Google or Anthropic) becomes 502, so the app never mistakes it
      // for a wrong access code.
      const status = e.status >= 400 && e.status < 600 && e.status !== 401 && e.status !== 403 ? e.status : 502;
      return json(status, { error: e.message || 'The coach request failed.' });
    }
  }
  return json(404, { error: 'Not found. Use GET /health or POST /coach.' });
}
