import { fill, h } from '../ui/dom.js';
import { PlayController } from '../play/playController.js';
import { levelSettings, MIN_LEVEL, MAX_LEVEL } from '../bot/bot.js';
import { FOCUSES } from '../profile/profile.js';
import { formatClock } from '../lib/chessutil.js';
import { playSound, setSoundEnabled, soundForSan, unlockSound } from '../ui/sound.js';

const TIME_CONTROLS = [
  { label: '1+0', base: 60, inc: 0 },
  { label: '1+1', base: 60, inc: 1 },
  { label: '2+1', base: 120, inc: 1 },
  { label: '3+0', base: 180, inc: 0 },
];

const RESULT_TEXT = {
  checkmate: 'by checkmate',
  time: 'on time',
  resign: 'by resignation',
  stalemate: 'by stalemate',
  insufficient: 'by insufficient material',
  repetition: 'by repetition',
  '50-move': 'by the 50-move rule',
  'time-vs-insufficient': 'on time vs. insufficient material',
};

export function mountPlay(root, app) {
  const boardEl = h('div', { class: 'board', id: 'play-board' });
  const botClock = h('div', { class: 'clock' }, h('span', { class: 'who' }, 'Bot'), h('span', { class: 'time' }, '1:00'));
  const myClock = h('div', { class: 'clock me' }, h('span', { class: 'who' }, 'You'), h('span', { class: 'time' }, '1:00'));
  const focusCard = h('div', { class: 'card focus' });
  const moveList = h('ol', { class: 'moves' });
  const status = h('p', { class: 'status' });
  const resultCard = h('div', { class: 'card result', hidden: true });

  // --- setup controls ---
  const tcButtons = TIME_CONTROLS.map((tc) =>
    h('button', { type: 'button', class: 'chip', onclick: () => app.saveSettings({ base: tc.base, inc: tc.inc }) }, tc.label),
  );
  const colorSel = h(
    'select',
    { id: 'color', onchange: (e) => app.saveSettings({ color: e.target.value }) },
    h('option', { value: 'random' }, 'Random'),
    h('option', { value: 'w' }, 'White'),
    h('option', { value: 'b' }, 'Black'),
  );
  const levelInput = h('input', {
    type: 'range',
    id: 'level',
    min: MIN_LEVEL,
    max: MAX_LEVEL,
    step: 1,
    oninput: (e) => app.saveSettings({ level: Number(e.target.value) }),
  });
  const levelLabel = h('span', { class: 'level-label' });
  const autoBox = h('input', { type: 'checkbox', id: 'auto-level', onchange: (e) => app.saveSettings({ autoLevel: e.target.checked }) });
  const focusSel = h(
    'select',
    { id: 'focus', onchange: (e) => app.saveSettings({ focusMode: e.target.value }) },
    h('option', { value: 'auto' }, 'Auto (from your games)'),
    ...Object.entries(FOCUSES).map(([id, f]) => h('option', { value: id }, f.label)),
  );
  const soundBox = h('input', { type: 'checkbox', id: 'sound', onchange: (e) => app.saveSettings({ sound: e.target.checked }) });
  const queenBox = h('input', { type: 'checkbox', id: 'auto-queen', onchange: (e) => app.saveSettings({ autoQueen: e.target.checked }) });
  const playBtn = h('button', { type: 'button', class: 'primary', onclick: () => startGame() }, 'Play');
  const resignBtn = h('button', { type: 'button', class: 'ghost', onclick: () => ctrl.resign() }, 'Resign');

  const setup = h(
    'div',
    { class: 'card setup' },
    h('div', { class: 'row' }, h('span', { class: 'label' }, 'Time'), h('div', { class: 'chips' }, tcButtons)),
    h('label', { class: 'row', for: 'color' }, h('span', { class: 'label' }, 'Color'), colorSel),
    h('label', { class: 'row', for: 'level' }, h('span', { class: 'label' }, 'Bot level'), levelInput, levelLabel),
    h('label', { class: 'row check', for: 'auto-level' }, autoBox, 'Auto level: up after a win, down after a loss'),
    h('label', { class: 'row', for: 'focus' }, h('span', { class: 'label' }, 'Training'), focusSel),
    h('label', { class: 'row check', for: 'sound' }, soundBox, 'Sounds'),
    h('label', { class: 'row check', for: 'auto-queen' }, queenBox, 'Always promote to a queen (skip the piece picker)'),
    playBtn,
  );
  const ingame = h(
    'div',
    { class: 'card ingame', hidden: true },
    status,
    resignBtn,
    h(
      'p',
      { class: 'hint' },
      'Premove: move while the bot is thinking (tap empty space to cancel). Castle by moving the king two squares or onto its rook. Repetition, stalemate, the 50-move rule and insufficient material end the game as a draw automatically, as on chess.com and lichess.',
    ),
  );

  const el = h(
    'section',
    { class: 'view play' },
    h('div', { class: 'board-col' }, botClock, boardEl, myClock),
    h('aside', { class: 'panel' }, focusCard, resultCard, setup, ingame, moveList),
  );
  root.append(el);

  const ctrl = new PlayController({
    boardEl,
    engine: app.engine,
    onUpdate: (e) => onUpdate(e),
    onGameOver: (record) => onGameOver(record),
    options: () => ({ autoQueen: Boolean(app.settings.autoQueen) }),
  });
  let lowTimeWarned = false;

  function currentFocus() {
    const mode = app.settings.focusMode;
    return mode === 'auto' ? app.profile?.focus || 'none' : mode;
  }

  function renderSettings() {
    const s = app.settings;
    tcButtons.forEach((b, i) => b.classList.toggle('on', TIME_CONTROLS[i].base === s.base && TIME_CONTROLS[i].inc === s.inc));
    colorSel.value = s.color;
    levelInput.value = String(s.level);
    levelLabel.textContent = `${s.level} (very roughly ${levelSettings(s.level).roughRating})`;
    autoBox.checked = Boolean(s.autoLevel);
    focusSel.value = s.focusMode;
    soundBox.checked = s.sound !== false;
    queenBox.checked = Boolean(s.autoQueen);
    setSoundEnabled(s.sound !== false);
    const f = FOCUSES[currentFocus()] || FOCUSES.none;
    const why = app.settings.focusMode === 'auto' ? app.profile?.weaknesses?.find((w) => w.id === currentFocus())?.detail : null;
    fill(
      focusCard,
      h('p', { class: 'eyebrow' }, 'This game trains'),
      h('h2', {}, f.label),
      h('p', {}, f.plan),
      why ? h('p', { class: 'muted' }, why) : null,
      app.settings.focusMode === 'auto' && (!app.profile || app.profile.games < 5)
        ? h(
            'p',
            { class: 'muted' },
            'Play a few games or import your chess.com games (on the You tab) so the bot can learn your weak spots.',
          )
        : null,
    );
  }

  function startGame() {
    unlockSound(); // browsers only allow sound after a click
    lowTimeWarned = false;
    const s = app.settings;
    resultCard.hidden = true;
    setup.hidden = true;
    ingame.hidden = false;
    fill(moveList);
    ctrl.start({ base: s.base, inc: s.inc, color: s.color, level: s.level, focus: currentFocus(), profile: app.profile });
  }

  function onUpdate(e) {
    const g = ctrl.game;
    if (!g) return;
    if (e.type === 'tick') {
      const mine = g.playerColor === 'w' ? e.w : e.b;
      const bots = g.playerColor === 'w' ? e.b : e.w;
      myClock.lastChild.textContent = formatClock(mine);
      botClock.lastChild.textContent = formatClock(bots);
      myClock.classList.toggle('low', mine < 10000);
      if (mine < 10000 && !lowTimeWarned && g.clock.running === g.playerColor && g.base >= 30) {
        lowTimeWarned = true;
        playSound('lowTime');
      }
      const running = g.clock.running;
      myClock.classList.toggle('running', running === g.playerColor);
      botClock.classList.toggle('running', running === g.botColor);
    }
    if (e.type === 'start') playSound('start');
    if (e.type === 'end') playSound('end');
    if (e.type === 'premove' && e.premove) playSound('premove');
    if (e.type === 'start') {
      botClock.firstChild.textContent = `Bot · level ${g.level}`;
      status.textContent = `You play ${g.playerColor === 'w' ? 'White' : 'Black'}.`;
    }
    if (e.type === 'move') {
      const m = g.moves[g.moves.length - 1];
      if (!g.chess.isGameOver()) playSound(soundForSan(m.san));
      const ply = g.moves.length - 1;
      if (ply % 2 === 0) moveList.append(h('li', {}, h('span', {}, m.san)));
      else (moveList.lastChild || moveList.appendChild(h('li', {}, h('span', {}, '…')))).append(h('span', {}, m.san));
      moveList.scrollTop = moveList.scrollHeight;
    }
    if (e.type === 'aborted') {
      setup.hidden = false;
      ingame.hidden = true;
    }
  }

  function onGameOver(record) {
    setup.hidden = false;
    ingame.hidden = true;
    const verb = record.result === 'win' ? 'You won' : record.result === 'loss' ? 'You lost' : 'Draw';
    const progress = h('p', { class: 'muted progress' }, 'Analyzing your moves…');
    fill(
      resultCard,
      h('h2', {}, `${verb} ${RESULT_TEXT[record.termination] || ''}`.trim()),
      app.settings.autoLevel ? h('p', { class: 'muted' }, `Auto level: next game is level ${app.settings.level}.`) : null,
      progress,
      h(
        'div',
        { class: 'buttons' },
        h(
          'button',
          { type: 'button', class: 'primary', onclick: () => app.go(`#review/${encodeURIComponent(record.id)}`) },
          'Review this game',
        ),
        h('button', { type: 'button', onclick: () => startGame() }, 'Play again'),
      ),
    );
    resultCard.hidden = false;
    const off = app.on((ev) => {
      if (ev.type !== 'analysis' || ev.id !== record.id) return;
      if (ev.progress == null) {
        progress.textContent = 'Analysis ready.';
        off();
      } else progress.textContent = `Analyzing your moves… ${Math.round(ev.progress * 100)}%`;
    });
    app
      .finishGame(record)
      .then(renderSettings)
      .catch((err) => {
        progress.textContent = `Couldn’t save or analyze this game: ${err.message}`;
      });
  }

  app.on((e) => {
    if (e.type === 'settings' || e.type === 'profile') renderSettings();
  });
  renderSettings();

  return {
    el,
    show() {},
    controller: ctrl,
  };
}
