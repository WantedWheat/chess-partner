import { Chess } from 'chess.js';
import { COLOR, FEN } from 'cm-chessboard/src/Chessboard.js';
import { Arrows, ARROW_TYPE } from 'cm-chessboard/src/extensions/arrows/Arrows.js';
import { fill, h, svgEl } from '../ui/dom.js';
import { makeBoard, LAST_MOVE } from '../play/playController.js';
import { playUci, uciToObj } from '../lib/chessutil.js';
import { explainGame } from '../coach/explain.js';
import { chatPrompt, coachPayload } from '../coach/prompt.js';

const TYPE_LABEL = { blunder: 'Blunder', mistake: 'Mistake', missed_gift: 'Missed gift', inaccuracy: 'Inaccuracy' };
const sec = (ms) => (ms == null ? '–' : `${(ms / 1000).toFixed(1)}s`);

export function mountReview(root, app) {
  const boardEl = h('div', { class: 'board', id: 'review-board' });
  const board = makeBoard(boardEl);
  board.addExtension(Arrows);
  const plyLabel = h('span', { class: 'ply-label' });
  const nav = h(
    'div',
    { class: 'nav' },
    h('button', { type: 'button', 'aria-label': 'First move', onclick: () => goto(-1) }, '⏮'),
    h('button', { type: 'button', 'aria-label': 'Previous move', onclick: () => goto(cur - 1) }, '◀'),
    plyLabel,
    h('button', { type: 'button', 'aria-label': 'Next move', onclick: () => goto(cur + 1) }, '▶'),
    h('button', { type: 'button', 'aria-label': 'Last move', onclick: () => goto(fens.length - 2) }, '⏭'),
  );
  const chart = h('div', { class: 'chart' });
  const panel = h('aside', { class: 'panel' });
  const listEl = h('div', { class: 'game-list' });
  const reviewEl = h('div', { class: 'review-wrap' }, h('div', { class: 'board-col' }, boardEl, nav, chart), panel);
  const el = h('section', { class: 'view review' }, listEl, reviewEl);
  root.append(el);

  let game = null;
  let fens = [];
  let cur = -1; // index of the last move shown (-1 = start position)

  function loadGame(g) {
    game = g;
    const c = new Chess(g.startFen || undefined);
    fens = [c.fen()];
    for (const m of g.moves) {
      if (!playUci(c, m.uci)) break;
      fens.push(c.fen());
    }
    board.setOrientation(g.playerColor === 'w' ? COLOR.white : COLOR.black);
    cur = fens.length - 2;
    render();
  }

  function goto(i) {
    if (!game) return;
    cur = Math.max(-1, Math.min(fens.length - 2, i));
    drawBoard();
    drawChart();
    highlightMove();
  }

  function drawBoard() {
    board.setPosition(fens[cur + 1] || FEN.start, true);
    board.removeMarkers(LAST_MOVE);
    board.removeArrows();
    const m = game.moves[cur];
    if (m) {
      const { from, to } = uciToObj(m.uci);
      board.addMarker(LAST_MOVE, from);
      board.addMarker(LAST_MOVE, to);
    }
    // Show the engine's best move from this position (if analysed).
    const best = game.analysis?.best?.[cur + 1];
    if (best) {
      const { from, to } = uciToObj(best);
      board.addArrow(ARROW_TYPE.success, from, to);
    }
    const pm = game.analysis?.perMove?.[cur];
    plyLabel.textContent = cur < 0 ? 'Start' : `${pm ? pm.n : Math.floor(cur / 2) + 1}${cur % 2 === 0 ? '.' : '…'} ${game.moves[cur].san}`;
  }

  function drawChart() {
    fill(chart);
    const a = game.analysis;
    if (!a) return;
    const W = Math.max(280, chart.clientWidth || 480);
    const H = 120;
    const n = a.evals.length;
    const sign = game.playerColor === 'w' ? 1 : -1;
    const x = (i) => 8 + (i / Math.max(1, n - 1)) * (W - 16);
    const wp = (cp) => 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * sign * cp)) - 1);
    const y = (v) => 6 + (1 - v / 100) * (H - 12);
    const svg = svgEl('svg', { width: W, height: H, role: 'img', 'aria-label': 'Your win chance over the game' });
    svg.append(svgEl('line', { x1: 8, x2: W - 8, y1: y(50), y2: y(50), class: 'mid' }));
    const pts = a.evals.map((cp, i) => `${x(i).toFixed(1)},${y(wp(cp)).toFixed(1)}`);
    svg.append(svgEl('polygon', { points: `${x(0)},${y(0)} ${pts.join(' ')} ${x(n - 1)},${y(0)}`, class: 'area' }));
    svg.append(svgEl('polyline', { points: pts.join(' '), class: 'line' }));
    for (const m of a.moments || []) {
      svg.append(svgEl('circle', { cx: x(m.ply + 1), cy: y(m.wa), r: 4, class: `dot ${m.type}` }));
    }
    svg.append(svgEl('line', { x1: x(cur + 1), x2: x(cur + 1), y1: 2, y2: H - 2, class: 'cursor' }));
    svg.addEventListener('click', (ev) => {
      const r = svg.getBoundingClientRect();
      const i = Math.round(((ev.clientX - r.left - 8) / (W - 16)) * (n - 1));
      goto(i - 1);
    });
    chart.append(
      h('p', { class: 'chart-label' }, 'Your win chance (click to jump). Green arrow: the engine’s best move in the position shown.'),
      svg,
    );
  }

  function highlightMove() {
    for (const s of panel.querySelectorAll('.mv')) s.classList.toggle('cur', Number(s.dataset.ply) === cur);
  }

  function statCard(label, value, sub) {
    return h(
      'div',
      { class: 'stat' },
      h('span', { class: 'k' }, label),
      h('span', { class: 'v' }, value),
      sub ? h('span', { class: 'sub' }, sub) : null,
    );
  }

  function render() {
    if (!game) return;
    const a = game.analysis;
    const s = a?.summary;
    const verb = game.result === 'win' ? 'Win' : game.result === 'loss' ? 'Loss' : 'Draw';
    const opp = game.opponent?.name || 'Opponent';
    const parts = [];
    parts.push(
      h('p', { class: 'eyebrow' }, new Date(game.date).toLocaleString()),
      h('h2', {}, `${verb} vs ${opp}`),
      h(
        'p',
        { class: 'muted' },
        `You played ${game.playerColor === 'w' ? 'White' : 'Black'} · ${game.base / 60}+${game.inc} · ended by ${game.termination}`,
      ),
      game.link ? h('p', {}, h('a', { href: game.link, target: '_blank', rel: 'noopener' }, 'Open on chess.com')) : null,
    );

    const prog = app.analysisStatus.get(game.id);
    if (!a) {
      parts.push(
        prog != null
          ? h('p', { class: 'progress' }, `Analyzing… ${Math.round(prog * 100)}%`)
          : h('button', { type: 'button', class: 'primary', onclick: () => app.analyze(game) }, 'Analyze this game'),
      );
    } else {
      const won = s.reachedWinning;
      parts.push(
        h(
          'div',
          { class: 'stats' },
          statCard('Blunders', String(s.blunders), `${s.mistakes} mistakes`),
          statCard('Missed gifts', `${s.giftsMissed} of ${s.giftsReceived}`),
          statCard(
            'Clock at move 20',
            s.clockAt?.[20] ? sec(s.clockAt[20].me) : '–',
            s.clockAt?.[20] ? `bot: ${sec(s.clockAt[20].opp)}` : 'game ended earlier',
          ),
          statCard('Long thinks', s.longThinkShare == null ? '–' : `${s.longThinkShare}%`, 'of your time on 4s+ moves'),
          statCard(
            'Winning position',
            won ? `move ${won.n}` : 'never',
            won ? (s.converted ? 'converted' : s.flaggedWhileWinning ? 'flagged while winning' : 'not converted') : '',
          ),
        ),
      );
      parts.push(coachCard());
      if (a.moments.length) {
        parts.push(
          h('h3', {}, 'Key moments'),
          h(
            'ul',
            { class: 'moments' },
            a.moments.map((m) =>
              h(
                'li',
                { class: m.type },
                h(
                  'button',
                  { type: 'button', onclick: () => goto(m.ply - 1) },
                  h('strong', {}, `${m.n}${m.ply % 2 === 0 ? '.' : '…'} ${m.san}`),
                  ` ${TYPE_LABEL[m.type] || m.type}: ${Math.round(m.wb)}% → ${Math.round(m.wa)}%`,
                  h('span', { class: 'muted' }, ` · ${sec(m.clockBefore)} left, thought ${sec(m.spent)}`),
                  m.best?.length ? h('span', { class: 'best' }, `Better: ${m.best[0]}`) : null,
                ),
              ),
            ),
          ),
        );
      }
    }
    parts.push(h('h3', {}, 'Moves'), moveTable());
    fill(panel, ...parts.filter(Boolean));
    drawBoard();
    drawChart();
    highlightMove();
  }

  function reviewBlock(r, label) {
    return [
      h('p', { class: 'eyebrow' }, label),
      h('h3', {}, r.headline),
      r.moments && r.moments.length
        ? h(
            'ul',
            {},
            r.moments.map((m) =>
              h(
                'li',
                {},
                h('button', { type: 'button', class: 'link', onclick: () => goto(m.ply - 1) }, m.title),
                h('p', {}, m.explanation),
                m.better ? h('p', { class: 'better' }, m.better) : null,
              ),
            ),
          )
        : null,
      h('p', {}, h('strong', {}, 'Clock: '), r.clock),
      h('p', {}, h('strong', {}, 'Practice: '), r.practice),
    ];
  }

  function coachCard() {
    const quick = explainGame(game);
    const c = game.coach;
    const p = app.health.providers || {};
    const providerName = c ? (c.provider === 'gemini' ? 'Gemini' : 'Claude') : '';
    const err = coachErrors.get(game.id);
    const pending = app.coachPending.has(game.id);
    const copyStatus = h('span', { class: 'muted copy-status', role: 'status' });
    const copyBtn = h('button', { type: 'button', onclick: () => copyPrompt(copyStatus) }, 'Copy for Claude');
    const ask = (provider, label) =>
      h(
        'button',
        { type: 'button', class: 'primary', disabled: pending, onclick: () => app.askCoach(game, provider).catch(() => {}) },
        label,
      );

    return h(
      'div',
      { class: 'coach-wrap' },
      quick ? h('div', { class: 'card coach' }, reviewBlock(quick, 'Quick review (free, from Stockfish)')) : null,
      c ? h('div', { class: 'card coach ai' }, reviewBlock(c, `Coach review by ${providerName}`)) : null,
      h(
        'div',
        { class: 'card coach-actions' },
        h('p', { class: 'eyebrow' }, c ? 'Ask again' : 'Want a deeper explanation?'),
        pending ? h('p', { class: 'progress' }, 'The coach is reviewing this game…') : null,
        err ? h('p', { class: 'error' }, err) : null,
        h(
          'div',
          { class: 'buttons' },
          p.gemini ? ask('gemini', 'Ask Gemini (free tier)') : null,
          p.claude ? ask('claude', 'Ask Claude') : null,
          copyBtn,
          h('a', { href: 'https://claude.ai/new', target: '_blank', rel: 'noopener', class: 'button-link' }, 'Open Claude'),
        ),
        copyStatus,
        h(
          'p',
          { class: 'muted small' },
          'Copy for Claude copies this game’s engine facts and coaching instructions. Paste them into a Claude chat: it’s covered by your Claude plan, with no API bill.',
        ),
        !p.gemini && !p.claude
          ? h(
              'p',
              { class: 'muted small' },
              app.health.serverError
                ? `Your coach server isn’t answering (${app.health.serverError}). Check it on the You tab.`
                : 'For one-click AI reviews, connect your coach server or save a key on the You tab.',
            )
          : null,
      ),
    );
  }

  async function copyPrompt(status) {
    const text = chatPrompt(coachPayload(game, app.profile));
    try {
      await navigator.clipboard.writeText(text);
      status.textContent = 'Copied. Paste it into a new Claude chat.';
    } catch {
      // Clipboard blocked (e.g. not https): show the text so it can be copied by hand.
      const area = h('textarea', { class: 'copy-area', readonly: true, rows: 8 }, text);
      status.replaceWith(area);
      area.select();
    }
  }

  function moveTable() {
    const pm = game.analysis?.perMove || [];
    const ol = h('ol', { class: 'moves review-moves' });
    game.moves.forEach((m, i) => {
      const cls = pm[i]?.by === 'player' ? pm[i].cls || '' : '';
      const span = h('span', { class: `mv ${cls}`, 'data-ply': String(i), onclick: () => goto(i) }, m.san);
      if (i % 2 === 0) ol.append(h('li', {}, span));
      else (ol.lastChild || ol.appendChild(h('li', {}))).append(span);
    });
    return ol;
  }

  function renderList() {
    const games = [...app.games].reverse().slice(0, 60);
    fill(
      listEl,
      h('h2', {}, 'Your games'),
      games.length
        ? h(
            'ul',
            { class: 'history' },
            games.map((g) =>
              h(
                'li',
                {},
                h(
                  'a',
                  { href: `#review/${encodeURIComponent(g.id)}` },
                  h('span', { class: `res ${g.result}` }, g.result === 'win' ? 'W' : g.result === 'loss' ? 'L' : 'D'),
                  ` vs ${g.opponent?.name || '?'} · ${g.base / 60}+${g.inc} · ${new Date(g.date).toLocaleDateString()}`,
                  g.analysis ? null : h('span', { class: 'muted' }, ' · not analyzed'),
                ),
              ),
            ),
          )
        : h('p', { class: 'muted' }, 'No games yet. Play one, or import your chess.com games on the You tab.'),
    );
  }

  const coachErrors = new Map();
  app.on((e) => {
    if (e.type === 'coach-error') coachErrors.set(e.id, e.error);
    if (e.type === 'coach' && app.coachPending.has(e.id)) coachErrors.delete(e.id);
    if (!game || el.hidden) return;
    if (e.type === 'health') return render();
    if ((e.type === 'analysis' || e.type === 'coach' || e.type === 'coach-error') && e.id === game.id) {
      const fresh = app.game(game.id);
      if (fresh) game = fresh;
      if (e.type === 'analysis' && e.progress != null) {
        const p = panel.querySelector('.progress');
        if (p) {
          p.textContent = `Analyzing… ${Math.round(e.progress * 100)}%`;
          return;
        }
      }
      render();
    }
  });
  window.addEventListener('keydown', (e) => {
    if (el.hidden || !game || e.target.closest?.('input,select,textarea')) return;
    if (e.key === 'ArrowLeft') goto(cur - 1);
    if (e.key === 'ArrowRight') goto(cur + 1);
  });
  window.addEventListener('resize', () => !el.hidden && game && drawChart());

  return {
    el,
    show(id) {
      const g = id ? app.game(id) : null;
      listEl.hidden = Boolean(g);
      reviewEl.hidden = !g;
      if (g) loadGame(g);
      else renderList();
    },
  };
}
