// Local server: saves games and settings, fetches your chess.com games, and calls Claude for reviews.
// Your API key stays here on your computer; the browser never sees it.
import 'dotenv/config';
import express from 'express';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStorage } from './storage.js';
import { coachAvailable, coachReview, models, providers } from './coach.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

export function createApp({ dataDir = resolve(root, process.env.DATA_DIR || 'data'), fetchImpl = fetch, coach = coachReview } = {}) {
  const app = express();
  const store = createStorage(dataDir);
  app.use(express.json({ limit: '10mb' }));

  app.get('/api/health', (req, res) => {
    res.json({ ok: true, coach: coachAvailable(), providers: providers(), models: models() });
  });

  app.get('/api/games', async (req, res, next) => {
    try {
      res.json(await store.listGames());
    } catch (e) {
      next(e);
    }
  });

  app.post('/api/games', async (req, res, next) => {
    try {
      const games = Array.isArray(req.body) ? req.body : [req.body];
      const ids = [];
      for (const g of games) ids.push(await store.saveGame(g));
      res.json({ saved: ids.length, ids });
    } catch (e) {
      if (/required/.test(e.message)) return res.status(400).json({ error: e.message });
      next(e);
    }
  });

  app.get('/api/settings', async (req, res, next) => {
    try {
      res.json(await store.getSettings());
    } catch (e) {
      next(e);
    }
  });

  app.put('/api/settings', async (req, res, next) => {
    try {
      await store.saveSettings(req.body || {});
      res.json({ ok: true });
    } catch (e) {
      next(e);
    }
  });

  // chess.com's public API: https://www.chess.com/news/view/published-data-api
  app.get('/api/chesscom/:user', async (req, res) => {
    const user = String(req.params.user || '').toLowerCase();
    if (!/^[a-z0-9_-]{2,40}$/.test(user)) return res.status(400).json({ error: 'That doesn’t look like a chess.com username.' });
    const months = Math.max(1, Math.min(12, Number(req.query.months) || 2));
    const headers = { 'User-Agent': 'chess-partner (personal training app)' };
    try {
      const r = await fetchImpl(`https://api.chess.com/pub/player/${user}/games/archives`, { headers });
      if (r.status === 404) return res.status(404).json({ error: `No chess.com player named “${user}”.` });
      if (!r.ok) return res.status(502).json({ error: `chess.com answered ${r.status}.` });
      const { archives = [] } = await r.json();
      const pgns = [];
      for (const url of archives.slice(-months)) {
        if (!/^https:\/\/api\.chess\.com\//.test(url)) continue;
        const p = await fetchImpl(`${url}/pgn`, { headers });
        if (p.ok) pgns.push(await p.text());
      }
      res.json({ user, months: Math.min(months, archives.length), pgn: pgns.join('\n\n') });
    } catch (e) {
      res.status(502).json({ error: `Couldn’t reach chess.com: ${e.message}` });
    }
  });

  app.post('/api/coach', async (req, res) => {
    if (!coachAvailable()) {
      return res
        .status(503)
        .json({ error: 'No coach API key is set. Add GEMINI_API_KEY (free tier) or ANTHROPIC_API_KEY to .env and restart the server.' });
    }
    try {
      res.json(await coach(req.body));
    } catch (e) {
      const status = e.status && e.status >= 400 && e.status < 600 ? e.status : 500;
      res.status(status).json({ error: e.message || 'The coach request failed.' });
    }
  });

  const dist = join(root, 'dist');
  if (existsSync(dist)) {
    app.use(express.static(dist));
    app.get(/^(?!\/api\/).*/, (req, res) => res.sendFile(join(dist, 'index.html')));
  }

  app.use((err, req, res, next) => {
    console.error(err);
    res.status(500).json({ error: err.message || 'Server error' });
  });
  return app;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 8787;
  const host = process.env.HOST || '127.0.0.1';
  createApp().listen(port, host, () => {
    console.log(`Chess Partner server on http://${host}:${port}`);
    const p = providers();
    console.log(
      `AI coach: Claude ${p.claude ? 'on' : 'off'}, Gemini ${p.gemini ? 'on' : 'off'}. The built-in coach and Copy for Claude always work.`,
    );
  });
}
