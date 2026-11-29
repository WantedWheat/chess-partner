// Downloads your games from chess.com's public API, straight from the browser.
// API docs: https://www.chess.com/news/view/published-data-api
// If the browser can't reach it, the app falls back to a PGN file you download yourself.

export function monthlyPgnUrl(user, year, month) {
  return `https://api.chess.com/pub/player/${encodeURIComponent(user.toLowerCase())}/games/${year}/${String(month).padStart(2, '0')}/pgn`;
}

/**
 * @param {string} user chess.com username
 * @param {number} months how many of the most recent monthly archives to fetch
 * @returns {Promise<string>} all games as one PGN text
 */
export async function fetchChessComPgn(user, months = 2, { fetchImpl = fetch } = {}) {
  const name = String(user || '')
    .trim()
    .toLowerCase();
  if (!/^[a-z0-9_-]{2,40}$/.test(name)) throw new Error('That doesn’t look like a chess.com username.');
  let r;
  try {
    r = await fetchImpl(`https://api.chess.com/pub/player/${name}/games/archives`);
  } catch {
    throw new Error('Couldn’t reach chess.com from this browser.');
  }
  if (r.status === 404) throw new Error(`No chess.com player named “${name}”.`);
  if (!r.ok) throw new Error(`chess.com answered ${r.status}. Try again in a minute.`);
  const { archives = [] } = await r.json();
  const pgns = [];
  for (const url of archives.slice(-Math.max(1, Math.min(12, months)))) {
    if (!/^https:\/\/api\.chess\.com\//.test(url)) continue;
    const p = await fetchImpl(`${url}/pgn`);
    if (p.ok) pgns.push(await p.text());
  }
  return pgns.join('\n\n');
}
