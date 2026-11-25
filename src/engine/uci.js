// A small UCI client. It doesn't care how lines travel: the browser uses a Web Worker,
// tests use a Node child process. Searches are queued so only one runs at a time.

export function parseInfo(line) {
  const tok = line.trim().split(/\s+/);
  if (tok[0] !== 'info') return null;
  const o = { multipv: 1 };
  for (let i = 1; i < tok.length; i++) {
    const k = tok[i];
    if (k === 'depth') o.depth = Number(tok[++i]);
    else if (k === 'multipv') o.multipv = Number(tok[++i]);
    else if (k === 'score') {
      const kind = tok[++i];
      const v = Number(tok[++i]);
      if (kind === 'cp') o.cp = v;
      else if (kind === 'mate') o.mate = v;
      if (tok[i + 1] === 'lowerbound' || tok[i + 1] === 'upperbound') o.bound = tok[++i];
    } else if (k === 'pv') {
      o.pv = tok.slice(i + 1);
      break;
    }
  }
  if ((o.cp == null && o.mate == null) || o.bound || !o.pv || !o.pv.length) return null;
  return o;
}

export class UciEngine {
  /** @param {{send:(cmd:string)=>void, onLine:(fn:(line:string)=>void)=>void, terminate?:()=>void}} transport */
  constructor(transport) {
    this.t = transport;
    this.listeners = new Set();
    this.queue = Promise.resolve();
    this.multipv = 1;
    transport.onLine((line) => {
      for (const fn of [...this.listeners]) fn(line);
    });
  }

  _waitFor(pred, onLine) {
    return new Promise((resolve) => {
      const fn = (line) => {
        if (onLine) onLine(line);
        if (pred(line)) {
          this.listeners.delete(fn);
          resolve(line);
        }
      };
      this.listeners.add(fn);
    });
  }

  _enqueue(task) {
    const run = this.queue.then(task, task);
    this.queue = run.catch(() => {});
    return run;
  }

  async init() {
    const ok = this._waitFor((l) => l === 'uciok');
    this.t.send('uci');
    await ok;
    await this.ready();
  }

  async ready() {
    const ok = this._waitFor((l) => l === 'readyok');
    this.t.send('isready');
    await ok;
  }

  newGame() {
    return this._enqueue(async () => {
      this.t.send('ucinewgame');
      await this.ready();
    });
  }

  /**
   * Search a position. Scores in the result are from the side to move.
   * @returns {Promise<{bestmove: string|null, lines: Array<{multipv:number, depth:number, cp?:number, mate?:number, pv:string[]}>}>}
   */
  analyse(fen, opts = {}) {
    return this._enqueue(() => this._search(fen, opts));
  }

  async _search(fen, { depth = 10, movetime, nodes, multipv = 1, searchmoves } = {}) {
    if (multipv !== this.multipv) {
      this.t.send(`setoption name MultiPV value ${multipv}`);
      this.multipv = multipv;
    }
    const lines = new Map();
    const done = this._waitFor(
      (l) => l.startsWith('bestmove'),
      (l) => {
        const info = parseInfo(l);
        if (info) lines.set(info.multipv, info);
      },
    );
    this.t.send(`position fen ${fen}`);
    let go = 'go';
    if (depth) go += ` depth ${depth}`;
    if (movetime) go += ` movetime ${Math.max(1, Math.round(movetime))}`;
    if (nodes) go += ` nodes ${nodes}`;
    if (searchmoves && searchmoves.length) go += ` searchmoves ${searchmoves.join(' ')}`;
    this.t.send(go);
    const best = (await done).split(/\s+/)[1];
    return {
      bestmove: !best || best === '(none)' ? null : best,
      lines: [...lines.values()].sort((a, b) => a.multipv - b.multipv),
    };
  }

  quit() {
    try {
      this.t.send('quit');
    } catch {
      /* already gone */
    }
    if (this.t.terminate) this.t.terminate();
  }
}
