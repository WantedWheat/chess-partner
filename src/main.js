// App shell: shared state, the analysis queue, and the three screens (Play, Review, You).
import './style.css';
import { api } from './api.js';
import { createBrowserEngine } from './engine/browserEngine.js';
import { analyzeGame } from './analysis/analyze.js';
import { buildProfile, nextLevel } from './profile/profile.js';
import { mountPlay } from './views/playView.js';
import { mountReview } from './views/reviewView.js';
import { mountProfile } from './views/profileView.js';
import { fill, h, $ } from './ui/dom.js';

const DEFAULT_SETTINGS = {
  base: 60,
  inc: 0,
  color: 'random',
  level: 6,
  autoLevel: true,
  focusMode: 'auto',
  chesscomUser: '',
  analysisDepth: 10,
  autoCoach: true,
};

const listeners = new Set();

export const app = {
  games: [],
  settings: { ...DEFAULT_SETTINGS },
  profile: null,
  health: { coach: false },
  engine: null,
  analysisEngine: null,
  analysisStatus: new Map(), // game id -> 0..1 progress
  views: {},

  on(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  emit(event) {
    for (const fn of listeners) {
      try {
        fn(event);
      } catch (e) {
        console.error(e);
      }
    }
  },

  game(id) {
    return this.games.find((g) => g.id === id) || null;
  },

  recomputeProfile() {
    this.profile = buildProfile(this.games);
    this.emit({ type: 'profile' });
  },

  async saveSettings(patch) {
    Object.assign(this.settings, patch);
    this.emit({ type: 'settings' });
    try {
      await api.saveSettings(this.settings);
    } catch (e) {
      console.warn('Could not save settings', e);
    }
  },

  async saveGame(record) {
    const i = this.games.findIndex((g) => g.id === record.id);
    if (i >= 0) this.games[i] = record;
    else this.games.push(record);
    this.emit({ type: 'games' });
    await api.saveGames(record);
  },

  /** Called by the Play screen when a game ends. */
  async finishGame(record) {
    if (this.settings.autoLevel) await this.saveSettings({ level: nextLevel(this.settings.level, record.result) });
    await this.saveGame(record);
    const analysed = await this.analyze(record);
    if (analysed && this.settings.autoCoach && this.health.coach) this.askCoach(analysed).catch(() => {});
  },

  _queue: Promise.resolve(),
  /** Analyse one game (queued, one at a time) and save the result. */
  analyze(record) {
    const run = async () => {
      if (record.analysis) return record;
      if (!this.analysisEngine) this.analysisEngine = await createBrowserEngine();
      this.analysisStatus.set(record.id, 0);
      this.emit({ type: 'analysis', id: record.id, progress: 0 });
      try {
        const analysis = await analyzeGame(this.analysisEngine, record, {
          depth: this.settings.analysisDepth,
          onProgress: (p) => {
            this.analysisStatus.set(record.id, p);
            this.emit({ type: 'analysis', id: record.id, progress: p });
          },
        });
        const done = { ...record, analysis };
        await this.saveGame(done);
        this.recomputeProfile();
        return done;
      } finally {
        this.analysisStatus.delete(record.id);
        this.emit({ type: 'analysis', id: record.id, progress: null });
      }
    };
    const p = this._queue.then(run, run);
    this._queue = p.catch(() => {});
    return p;
  },

  coachPending: new Set(),
  async askCoach(record) {
    if (!record.analysis) return null;
    this.coachPending.add(record.id);
    this.emit({ type: 'coach', id: record.id }); // started
    try {
      const p = this.profile;
      const review = await api.coach({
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
        profile: p ? { focus: p.focus, weaknesses: p.weaknesses.slice(0, 3).map((w) => w.detail) } : null,
      });
      const updated = { ...this.game(record.id), coach: { ...review, at: new Date().toISOString() } };
      await this.saveGame(updated);
      return updated;
    } catch (e) {
      this.emit({ type: 'coach-error', id: record.id, error: e.message });
      throw e;
    } finally {
      this.coachPending.delete(record.id);
      this.emit({ type: 'coach', id: record.id });
    }
  },

  go(hash) {
    if (location.hash !== hash) location.hash = hash;
    else route();
  },
};

function route() {
  const [tab, arg] = (location.hash.replace(/^#/, '') || 'play').split('/');
  const name = ['play', 'review', 'you'].includes(tab) ? tab : 'play';
  for (const [k, v] of Object.entries(app.views)) v.el.hidden = k !== name;
  for (const a of document.querySelectorAll('nav a')) a.classList.toggle('active', a.dataset.tab === name);
  app.views[name].show(arg ? decodeURIComponent(arg) : undefined);
}

async function boot() {
  const root = $('#app');
  root.append(h('p', { class: 'loading' }, 'Starting the engine…'));
  try {
    const [games, settings, health] = await Promise.all([api.games(), api.settings(), api.health()]);
    app.games = games;
    app.settings = { ...DEFAULT_SETTINGS, ...settings };
    app.health = health;
  } catch (e) {
    fill(root, h('p', { class: 'error' }, `Can’t reach the local server (${e.message}). Start it with "npm run dev".`));
    return;
  }
  app.engine = await createBrowserEngine();
  app.recomputeProfile();
  fill(root);
  app.views.play = mountPlay(root, app);
  app.views.review = mountReview(root, app);
  app.views.you = mountProfile(root, app);
  window.addEventListener('hashchange', route);
  route();
  window.__app = app; // handy for debugging in the browser console
}

boot();
