// Copies files the browser loads at runtime into public/vendor/ (runs after `npm install`).
// - Stockfish 19 lite, single-threaded (WASM) — the engine runs in a Web Worker
// - cm-chessboard assets — piece sprite, markers and arrows
import { cpSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'public', 'vendor');
mkdirSync(join(out, 'engine'), { recursive: true });

const engineDir = join(root, 'node_modules', 'stockfish', 'bin');
for (const f of ['stockfish-19-lite-single.js', 'stockfish-19-lite-single.wasm']) {
  const src = join(engineDir, f);
  if (!existsSync(src)) {
    console.error(`copy-vendor: missing ${src}. Is the "stockfish" package installed?`);
    process.exit(1);
  }
  cpSync(src, join(out, 'engine', f));
}

cpSync(join(root, 'node_modules', 'cm-chessboard', 'assets'), join(out, 'cm-chessboard'), { recursive: true });
console.log('copy-vendor: engine and board assets copied to public/vendor/');
