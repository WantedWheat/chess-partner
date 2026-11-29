import { UciEngine } from './uci.js';

// Stockfish 19 lite (single-threaded WASM) in a Web Worker. The .wasm file sits next to the .js file.
// BASE_URL is "/" locally and "/chess-partner/" on GitHub Pages.
const BASE = (import.meta.env && import.meta.env.BASE_URL) || '/';
export const ENGINE_URL = `${BASE}vendor/engine/stockfish-19-lite-single.js`;

export async function createBrowserEngine(url = ENGINE_URL) {
  const worker = new Worker(url);
  let deliver = () => {};
  worker.onmessage = (e) => {
    const text = typeof e.data === 'string' ? e.data : String(e.data ?? '');
    for (const line of text.split('\n')) if (line.trim()) deliver(line.trim());
  };
  const engine = new UciEngine({
    send: (cmd) => worker.postMessage(cmd),
    onLine: (fn) => {
      deliver = fn;
    },
    terminate: () => worker.terminate(),
  });
  await engine.init();
  return engine;
}
