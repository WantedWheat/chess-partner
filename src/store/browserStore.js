// Everything is saved in this browser, so the app needs no server:
// - games in IndexedDB (a database built into every browser; it holds far more than localStorage)
// - settings and API keys in localStorage
// When neither exists (Node tests), it falls back to memory.

const DB_NAME = 'chess-partner';
const STORE = 'games';
const SETTINGS_KEY = 'chess-partner:settings';
const KEYS_KEY = 'chess-partner:keys';

function openDb(indexedDB) {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function idbGames(indexedDB) {
  let dbp = null;
  const db = () => (dbp ||= openDb(indexedDB));
  const tx = async (mode, fn) => {
    const d = await db();
    return new Promise((resolve, reject) => {
      const t = d.transaction(STORE, mode);
      const out = fn(t.objectStore(STORE));
      t.oncomplete = () => resolve(out && 'result' in out ? out.result : undefined);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    });
  };
  return {
    all: () => tx('readonly', (s) => s.getAll()),
    put: (games) => tx('readwrite', (s) => games.forEach((g) => s.put(g))),
    clear: () => tx('readwrite', (s) => s.clear()),
  };
}

function memoryGames() {
  const m = new Map();
  return {
    all: async () => [...m.values()].map((g) => structuredClone(g)),
    put: async (games) => games.forEach((g) => m.set(g.id, structuredClone(g))),
    clear: async () => m.clear(),
  };
}

function memoryStorage() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
}

const safeId = (id) =>
  String(id || '')
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 80);

export function createStore({ indexedDB = globalThis.indexedDB, localStorage } = {}) {
  let ls = localStorage;
  if (!ls) {
    try {
      ls = globalThis.localStorage;
      ls.getItem('x');
    } catch {
      ls = null;
    }
  }
  ls = ls || memoryStorage();
  const games = indexedDB ? idbGames(indexedDB) : memoryGames();
  const readJson = (k) => {
    try {
      return JSON.parse(ls.getItem(k) || '{}');
    } catch {
      return {};
    }
  };

  return {
    async listGames() {
      const all = await games.all();
      return all.sort((a, b) => String(a.date).localeCompare(String(b.date)));
    },
    async saveGames(list) {
      const clean = list.map((g) => ({ ...g, id: safeId(g.id) }));
      if (clean.some((g) => !g.id)) throw new Error('game.id is required');
      await games.put(clean);
      return clean.map((g) => g.id);
    },
    async clearGames() {
      await games.clear();
    },
    getSettings: () => readJson(SETTINGS_KEY),
    saveSettings: (s) => ls.setItem(SETTINGS_KEY, JSON.stringify(s)),
    /** API keys never leave this browser except to go to Anthropic or Google. */
    getKeys: () => readJson(KEYS_KEY),
    saveKeys: (k) => ls.setItem(KEYS_KEY, JSON.stringify(k)),
  };
}
