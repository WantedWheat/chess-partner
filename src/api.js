// The app's data layer. Games and settings are saved on this device; chess.com is called directly.
// AI reviews go through your coach server (functions/) when one is connected, otherwise straight
// to Google or Anthropic with a key saved in this browser.
import { createStore } from './store/browserStore.js';
import { fetchChessComPgn } from './import/chesscom.js';
import { availableProviders, coachReview } from './coach/providers.js';
import { remoteHealth, remoteReview } from './coach/remote.js';

const store = createStore();
const server = () => {
  const k = store.getKeys();
  return k.serverUrl && k.serverCode ? { url: k.serverUrl, code: k.serverCode } : null;
};

export const api = {
  /** Which coaches are available, and how ('server' or 'browser'). */
  async health() {
    const s = server();
    if (s) {
      try {
        const providers = await remoteHealth(s.url, s.code);
        return { ok: true, mode: 'server', coach: providers.gemini || providers.claude, providers };
      } catch (e) {
        return { ok: true, mode: 'server', coach: false, providers: { gemini: false, claude: false }, serverError: e.message };
      }
    }
    const providers = availableProviders(store.getKeys());
    return { ok: true, mode: 'browser', coach: providers.claude || providers.gemini, providers };
  },
  games: () => store.listGames(),
  saveGames: async (games) => ({ ids: await store.saveGames(Array.isArray(games) ? games : [games]) }),
  settings: async () => store.getSettings(),
  saveSettings: async (s) => store.saveSettings(s),
  keys: () => store.getKeys(),
  saveKeys: (k) => store.saveKeys(k),
  chesscom: async (user, months) => ({ pgn: await fetchChessComPgn(user, months) }),
  coach: ({ provider, ...payload }) => {
    const s = server();
    return s ? remoteReview(s.url, s.code, payload, provider) : coachReview(payload, store.getKeys(), { provider });
  },
  /** Checks a coach server address and access code before saving them. */
  testServer: (url, code) => remoteHealth(url, code),

  /** Everything except API keys and the access code, as one JSON object (for a backup file). */
  async exportAll() {
    return {
      app: 'chess-partner',
      version: 1,
      exportedAt: new Date().toISOString(),
      settings: store.getSettings(),
      games: await store.listGames(),
    };
  },
  async importAll(data) {
    if (!data || data.app !== 'chess-partner' || !Array.isArray(data.games)) throw new Error('That file isn’t a Chess Partner backup.');
    await store.saveGames(data.games);
    if (data.settings && typeof data.settings === 'object') store.saveSettings({ ...store.getSettings(), ...data.settings });
    return data.games.length;
  },
};
