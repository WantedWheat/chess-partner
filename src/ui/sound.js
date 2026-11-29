// Chess sounds made on the fly with the Web Audio API, so there are no sound files to license or load.
// Browsers only allow sound after you click or tap, so call unlockSound() from a click handler.

let ctx = null;
let enabled = true;
let noise = null;

export function setSoundEnabled(on) {
  enabled = Boolean(on);
}

export function unlockSound() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
  }
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
}

function noiseBuffer() {
  if (noise) return noise;
  noise = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.3), ctx.sampleRate);
  const d = noise.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return noise;
}

/** A short filtered noise burst: sounds like a wooden piece set down. */
function knock({ at = 0, freq = 1500, q = 1.4, gain = 0.7, dur = 0.06 } = {}) {
  const t = ctx.currentTime + at;
  const src = ctx.createBufferSource();
  src.buffer = noiseBuffer();
  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.value = freq;
  filter.Q.value = q;
  const g = ctx.createGain();
  g.gain.setValueAtTime(gain, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  src.connect(filter).connect(g).connect(ctx.destination);
  src.start(t);
  src.stop(t + dur + 0.02);
}

function tone({ at = 0, freq = 660, to, dur = 0.12, type = 'sine', gain = 0.18 } = {}) {
  const t = ctx.currentTime + at;
  const osc = ctx.createOscillator();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t);
  if (to) osc.frequency.exponentialRampToValueAtTime(to, t + dur);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  osc.connect(g).connect(ctx.destination);
  osc.start(t);
  osc.stop(t + dur + 0.02);
}

const SOUNDS = {
  move: () => {
    knock({ freq: 1300, gain: 0.8 });
    tone({ freq: 190, dur: 0.05, gain: 0.12 });
  },
  capture: () => {
    knock({ freq: 900, gain: 1, dur: 0.07 });
    knock({ at: 0.035, freq: 2100, gain: 0.55, dur: 0.06 });
  },
  castle: () => {
    knock({ freq: 1300, gain: 0.8 });
    knock({ at: 0.09, freq: 1100, gain: 0.7 });
  },
  check: () => {
    knock({ freq: 1300, gain: 0.8 });
    tone({ at: 0.02, freq: 880, dur: 0.14, type: 'triangle', gain: 0.16 });
  },
  promote: () => {
    knock({ freq: 1300, gain: 0.7 });
    tone({ at: 0.02, freq: 520, to: 1040, dur: 0.18, type: 'triangle', gain: 0.16 });
  },
  start: () => {
    tone({ freq: 523, dur: 0.1 });
    tone({ at: 0.1, freq: 784, dur: 0.16 });
  },
  end: () => {
    tone({ freq: 784, dur: 0.12 });
    tone({ at: 0.12, freq: 523, dur: 0.24 });
  },
  lowTime: () => tone({ freq: 1000, dur: 0.07, type: 'square', gain: 0.07 }),
  premove: () => knock({ freq: 2600, gain: 0.25, dur: 0.03 }),
};

export function playSound(name) {
  if (!enabled || !ctx || ctx.state !== 'running' || !SOUNDS[name]) return;
  try {
    SOUNDS[name]();
  } catch {
    /* never let a sound break the game */
  }
}

/** Picks the sound for a move from its SAN (O-O castles, x captures, = promotes, + check). */
export function soundForSan(san) {
  if (san.includes('#')) return 'check';
  if (san.includes('=')) return 'promote';
  if (san.includes('+')) return 'check';
  if (san.startsWith('O-O')) return 'castle';
  if (san.includes('x')) return 'capture';
  return 'move';
}
