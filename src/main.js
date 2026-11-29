// App shell: shared state, the analysis queue, and the three screens (Play, Review, You).
import 'cm-chessboard/assets/chessboard.css';
import 'cm-chessboard/assets/extensions/markers/markers.css';
import 'cm-chessboard/assets/extensions/arrows/arrows.css';
import 'cm-chessboard/assets/extensions/promotion-dialog/promotion-dialog.css';
import './style.css';
import { api } from './api.js';
import { createBrowserEngine } from './engine/browserEngine.js';
import { analyzeGame } from './analysis/analyze.js';
import { buildProfile, nextLevel } from './profile/profile.js';
import { coachPayload } from './coach/prompt.js';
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
  autoCoachProvider: 'none', // 'none' | 'gemini' | 'claude': ask an AI coach automatically after each game
  sound: true,
  autoQueen: false,
};

const listeners = new Set();

export const app = {
  games: [],
  settings: { ...DEFAULT_SETTINGS },
  profile: null,
  health: { coach: false, providers: { claude: false, gemini: false } },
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

  installPrompt: null, // set when the browser offers "Install app"

  async refreshHealth() {
    this.health = await api.health();
    this.emit({ type: 'health' });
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
    const provider = this.settings.autoCoachProvider;
    if (analysed && provider && provider !== 'none' && this.health.providers?.[provider]) this.askCoach(analysed, provider).catch(() => {});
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
  /** Ask an AI coach ('claude' or 'gemini') to review an analysed game. */
  async askCoach(record, provider) {
    if (!record.analysis) return null;
    this.coachPending.add(record.id);
    this.emit({ type: 'coach', id: record.id }); // started
    try {
      const review = await api.coach({ ...coachPayload(record, this.profile), provider });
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
    fill(
      root,
      h('p', { class: 'error' }, `Couldn’t open this browser’s storage (${e.message}). Private or incognito windows sometimes block it.`),
    );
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

// Offline support and "install as an app": the service worker caches the app (and the engine) after
// the first visit. Only in the built app; in development it would cache stale files.
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch((e) => console.warn('Service worker not registered', e));
  });
}
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault(); // show our own Install button instead of the browser's mini-bar
  app.installPrompt = e;
  app.emit({ type: 'install' });
});
window.addEventListener('appinstalled', () => {
  app.installPrompt = null;
  app.emit({ type: 'install' });
});

boot();
