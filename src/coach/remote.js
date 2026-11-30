// The app's side of the coach function (functions/handler.js): ask it which coaches it has,
// and send it a game to review. The access code goes in the Authorization header.

export const cleanUrl = (url) =>
  String(url || '')
    .trim()
    .replace(/\/+$/, '');

async function call(url, code, path, { method = 'GET', body, fetchImpl = fetch } = {}) {
  let res;
  try {
    res = await fetchImpl(`${cleanUrl(url)}${path}`, {
      method,
      headers: { Authorization: `Bearer ${code}`, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw Object.assign(new Error('Couldn’t reach the coach server. Check the address and your connection.'), { status: 0 });
  }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) throw Object.assign(new Error('The coach server says the access code is wrong.'), { status: 401 });
  if (!res.ok) throw Object.assign(new Error(data.error || `The coach server answered ${res.status}.`), { status: res.status });
  return data;
}

/** @returns {Promise<{gemini: boolean, claude: boolean}>} */
export async function remoteHealth(url, code, opts = {}) {
  const data = await call(url, code, '/health', opts);
  return { gemini: Boolean(data.providers?.gemini), claude: Boolean(data.providers?.claude) };
}

export function remoteReview(url, code, payload, provider, opts = {}) {
  return call(url, code, '/coach', { ...opts, method: 'POST', body: { ...payload, provider } });
}
