// Runs the same Stockfish 19 lite WASM engine as the browser, in a Node child process, for tests.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { UciEngine } from '../../src/engine/uci.js';

const require = createRequire(import.meta.url);

export async function createNodeEngine() {
  const path = require('stockfish').findEngine('lite-single');
  const child = spawn(process.execPath, [path], { stdio: 'pipe' });
  let deliver = () => {};
  let buf = '';
  child.stdout.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (line) deliver(line);
    }
  });
  const engine = new UciEngine({
    send: (cmd) => child.stdin.write(cmd + '\n'),
    onLine: (fn) => {
      deliver = fn;
    },
    terminate: () => child.kill(),
  });
  await engine.init();
  return engine;
}
