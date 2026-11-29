// The app's data layer. Everything runs in the browser: games and settings are saved on this
// device, chess.com and the AI coaches are called directly. No server needed.
import { createStore } from './store/browserStore.js';
import { fetchChessComPgn } from './import/chesscom.js';
import { availableProviders, coachReview } from './coach/providers.js';

const store = createStore();

export const api = {
  async health() {
    const providers = availableProviders(store.getKeys());
    return { ok: true, coach: providers.claude || providers.gemini, providers };
  },
  games: () => store.listGames(),
  saveGames: async (games) => ({ ids: await store.saveGames(Array.isArray(games) ? games : [games]) }),
  settings: async () => store.getSettings(),
  saveSettings: async (s) => store.saveSettings(s),
  keys: () => store.getKeys(),
  saveKeys: (k) => store.saveKeys(k),
  chesscom: async (user, months) => ({ pgn: await fetchChessComPgn(user, months) }),
  coach: ({ provider, ...payload }) => coachReview(payload, store.getKeys(), { provider }),

  /** Everything except API keys, as one JSON object (for a backup file). */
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
