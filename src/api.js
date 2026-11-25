// Calls to the local server (server/index.js).
async function call(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = null;
  try {
    data = await res.json();
  } catch {
    /* empty body */
  }
  if (!res.ok) throw new Error((data && data.error) || `${method} ${url} failed (${res.status})`);
  return data;
}

export const api = {
  health: () => call('GET', '/api/health'),
  games: () => call('GET', '/api/games'),
  saveGames: (games) => call('POST', '/api/games', games),
  settings: () => call('GET', '/api/settings'),
  saveSettings: (s) => call('PUT', '/api/settings', s),
  chesscom: (user, months) => call('GET', `/api/chesscom/${encodeURIComponent(user)}?months=${months}`),
  coach: (payload) => call('POST', '/api/coach', payload),
};
