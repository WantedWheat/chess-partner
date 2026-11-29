// Plain JSON files on disk: data/games/<id>.json and data/settings.json (data/ is git-ignored).
import { mkdir, readdir, readFile, writeFile, rename } from 'node:fs/promises';
import { join } from 'node:path';

export const safeId = (id) =>
  String(id || '')
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 80);

export function createStorage(dataDir) {
  const gamesDir = join(dataDir, 'games');
  const settingsFile = join(dataDir, 'settings.json');

  // Writes go to a uniquely named temp file and are then renamed into place, so a crash never
  // leaves half a file. Writes to the same file are queued, so quick successive saves can't collide.
  const queues = new Map();
  let counter = 0;
  function writeJson(file, value) {
    const run = async () => {
      await mkdir(join(file, '..'), { recursive: true });
      const tmp = `${file}.${process.pid}.${++counter}.tmp`;
      await writeFile(tmp, JSON.stringify(value));
      await rename(tmp, file);
    };
    const next = (queues.get(file) || Promise.resolve()).then(run, run);
    queues.set(
      file,
      next.catch(() => {}),
    );
    return next;
  }

  return {
    async listGames() {
      let names = [];
      try {
        names = (await readdir(gamesDir)).filter((n) => n.endsWith('.json'));
      } catch (e) {
        if (e.code === 'ENOENT') return [];
        throw e;
      }
      const games = [];
      for (const n of names) {
        try {
          games.push(JSON.parse(await readFile(join(gamesDir, n), 'utf8')));
        } catch {
          /* skip a corrupt file rather than failing the whole list */
        }
      }
      return games.sort((a, b) => String(a.date).localeCompare(String(b.date)));
    },
    async saveGame(game) {
      const id = safeId(game.id);
      if (!id) throw new Error('game.id is required');
      await writeJson(join(gamesDir, `${id}.json`), { ...game, id });
      return id;
    },
    async getSettings() {
      try {
        return JSON.parse(await readFile(settingsFile, 'utf8'));
      } catch {
        return {};
      }
    },
    async saveSettings(settings) {
      await writeJson(settingsFile, settings);
    },
  };
}
