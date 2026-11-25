// A two-sided chess clock with increment. Each side's first move is free (the clock starts after
// Black's first move), like on most sites.
const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

export class ChessClock {
  constructor(baseMs, incMs, { onFlag = () => {}, onTick = () => {}, schedule } = {}) {
    this.ms = { w: baseMs, b: baseMs };
    this.inc = incMs;
    this.running = null;
    this.since = 0;
    this.onFlag = onFlag;
    this.onTick = onTick;
    this.schedule = schedule || ((fn) => (typeof requestAnimationFrame !== 'undefined' ? requestAnimationFrame(fn) : setTimeout(fn, 50)));
    this.stopped = false;
  }

  remaining(color) {
    const live = this.running === color ? now() - this.since : 0;
    return Math.max(0, this.ms[color] - live);
  }

  /**
   * The side `color` just moved. Returns the ms it spent.
   * @param {'w'|'b'} color
   * @param {boolean} free true for each side's first move
   */
  press(color, free = false) {
    if (this.stopped) return 0;
    const t = now();
    let spent = 0;
    if (this.running === color) {
      spent = t - this.since;
      this.ms[color] = Math.max(0, this.ms[color] - spent) + this.inc;
    }
    if (free) this.running = color === 'b' ? 'w' : null;
    else this.running = color === 'w' ? 'b' : 'w';
    this.since = t;
    if (this.running) this._loop();
    return Math.round(spent);
  }

  stop() {
    if (this.running) this.ms[this.running] = this.remaining(this.running);
    this.running = null;
    this.stopped = true;
  }

  _loop() {
    if (this._looping) return;
    this._looping = true;
    const step = () => {
      if (this.stopped || !this.running) {
        this._looping = false;
        this.onTick(this.remaining('w'), this.remaining('b'));
        return;
      }
      const c = this.running;
      const left = this.remaining(c);
      this.onTick(this.remaining('w'), this.remaining('b'));
      if (left <= 0) {
        this.ms[c] = 0;
        this.running = null;
        this.stopped = true;
        this._looping = false;
        this.onFlag(c);
        return;
      }
      this.schedule(step);
    };
    this.schedule(step);
  }
}
