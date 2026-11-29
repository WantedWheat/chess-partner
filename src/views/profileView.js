import { fill, h } from '../ui/dom.js';
import { FOCUSES } from '../profile/profile.js';
import { parseChessComPgns } from '../import/pgn.js';
import { api } from '../api.js';

const WEAKNESS_LABEL = { convert: 'Converting wins', gifts: 'Punishing gifts', clock: 'Clock management', opening: 'Openings' };

export function mountProfile(root, app) {
  const el = h('section', { class: 'view you' });
  const body = h('div', { class: 'you-body' });
  const importCard = h('div', { class: 'card import' });
  const coachSettings = h('div', { class: 'card coach-settings' });
  el.append(body, coachSettings, importCard);
  root.append(el);

  let importing = null; // {done, total, phase}

  function bars(rows, value, label, fmt, max) {
    const m = max ?? Math.max(1, ...rows.map((r) => value(r) || 0));
    return h(
      'div',
      { class: 'bars' },
      rows.map((r) =>
        h(
          'div',
          { class: 'bar-row' },
          h('span', { class: 'bar-label' }, label(r)),
          h('span', { class: 'bar-track' }, h('span', { class: 'bar-fill', style: { width: `${(100 * (value(r) || 0)) / m}%` } })),
          h('span', { class: 'bar-val' }, fmt(r)),
        ),
      ),
    );
  }

  function render() {
    const p = app.profile;
    const s = app.settings;
    if (!p || !p.games) {
      fill(
        body,
        h('h2', {}, 'What the bot knows about you'),
        h(
          'p',
          { class: 'muted' },
          'Nothing yet. Play a few games against the bot, or import your chess.com bullet games below, and this page fills in.',
        ),
      );
      renderImport();
      renderCoachSettings();
      return;
    }
    const focus = s.focusMode === 'auto' ? p.focus : s.focusMode;
    const rec = p.record;
    fill(
      body,
      h('h2', {}, 'What the bot knows about you'),
      h(
        'p',
        { class: 'muted' },
        `From ${p.games} analyzed bullet and blitz games (${rec.win} wins, ${rec.loss} losses, ${rec.draw} draws).`,
      ),
      h(
        'div',
        { class: 'stats' },
        h(
          'div',
          { class: 'stat' },
          h('span', { class: 'k' }, 'Bot level'),
          h('span', { class: 'v' }, String(s.level)),
          h('span', { class: 'sub' }, s.autoLevel ? 'Auto' : 'Fixed'),
        ),
        h(
          'div',
          { class: 'stat' },
          h('span', { class: 'k' }, 'Training focus'),
          h('span', { class: 'v small' }, FOCUSES[focus]?.label || '–'),
          h('span', { class: 'sub' }, s.focusMode === 'auto' ? 'picked from your games' : 'chosen by you'),
        ),
        h(
          'div',
          { class: 'stat' },
          h('span', { class: 'k' }, 'Blunders per game'),
          h('span', { class: 'v' }, String(p.blunders.perGame ?? '–')),
        ),
        h(
          'div',
          { class: 'stat' },
          h('span', { class: 'k' }, 'Winning positions converted'),
          h('span', { class: 'v' }, p.conversion.rate == null ? '–' : `${p.conversion.rate}%`),
          h('span', { class: 'sub' }, `${p.conversion.converted} of ${p.conversion.reached}`),
        ),
      ),
      h('h3', {}, 'Weak spots (what the bot trains)'),
      p.weaknesses.length
        ? h(
            'ul',
            { class: 'weak' },
            p.weaknesses.map((w) =>
              h(
                'li',
                {},
                h(
                  'div',
                  { class: 'weak-head' },
                  h('strong', {}, WEAKNESS_LABEL[w.id]),
                  h('span', { class: 'meter' }, h('span', { style: { width: `${Math.round(w.score * 100)}%` } })),
                ),
                h('p', { class: 'muted' }, w.detail),
              ),
            ),
          )
        : h('p', { class: 'muted' }, 'Not enough games yet to judge.'),
      p.strengths.length ? h('h3', {}, 'Strengths') : null,
      p.strengths.length
        ? h(
            'ul',
            { class: 'strengths' },
            p.strengths.map((t) => h('li', {}, t)),
          )
        : null,
      h('h3', {}, 'Blunder rate by clock left'),
      bars(
        p.time.blunderByClock,
        (r) => r.rate,
        (r) => r.label,
        (r) => (r.rate == null ? '–' : `${r.rate}% (${r.blunders}/${r.moves})`),
      ),
      h('h3', {}, 'Seconds per move'),
      bars(
        p.time.phaseTime,
        (r) => r.avg,
        (r) => r.phase,
        (r) => (r.avg == null ? '–' : `${r.avg}s`),
      ),
      openingsTable(p),
    );
    renderImport();
    renderCoachSettings();
  }

  function openingsTable(p) {
    const rows = [
      ...p.openings.asWhite.filter((b) => b.games >= 3).map((b) => ({ name: `White: 1.${b.myMove} ${b.reply}`, ...b })),
      ...p.openings.asBlack.filter((b) => b.games >= 3).map((b) => ({ name: `Black vs 1.${b.whiteMove}`, ...b })),
    ].sort((a, b) => b.games - a.games);
    if (!rows.length) return null;
    return h(
      'div',
      {},
      h('h3', {}, 'Openings (3+ games)'),
      h(
        'table',
        { class: 'openings' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Opening'), h('th', { class: 'r' }, 'Games'), h('th', { class: 'r' }, 'Score'))),
        h(
          'tbody',
          {},
          rows
            .slice(0, 12)
            .map((r) => h('tr', {}, h('td', {}, r.name), h('td', { class: 'r' }, String(r.games)), h('td', { class: 'r' }, `${r.score}%`))),
        ),
      ),
    );
  }

  function renderCoachSettings() {
    const p = app.health.providers || {};
    const sel = h(
      'select',
      { id: 'auto-coach', onchange: (e) => app.saveSettings({ autoCoachProvider: e.target.value }) },
      h('option', { value: 'none' }, 'Nobody: just the free quick review'),
      h('option', { value: 'gemini', disabled: !p.gemini }, `Gemini (free tier)${p.gemini ? '' : ': add GEMINI_API_KEY first'}`),
      h('option', { value: 'claude', disabled: !p.claude }, `Claude (paid per use)${p.claude ? '' : ': add ANTHROPIC_API_KEY first'}`),
    );
    sel.value = app.settings.autoCoachProvider || 'none';
    fill(
      coachSettings,
      h('h3', {}, 'Coach'),
      h(
        'p',
        { class: 'muted' },
        'Every game gets a free quick review from Stockfish. You can also have an AI coach review each game automatically.',
      ),
      h('label', { class: 'row', for: 'auto-coach' }, h('span', { class: 'label' }, 'After each game, also ask'), sel),
    );
  }

  function renderImport() {
    const user = h('input', {
      type: 'text',
      id: 'cc-user',
      value: app.settings.chesscomUser || '',
      placeholder: 'chess.com username',
      autocomplete: 'off',
    });
    const count = h(
      'select',
      { id: 'cc-count' },
      [30, 60, 100, 200].map((n) => h('option', { value: String(n), selected: n === 60 }, `Last ${n} bullet games`)),
    );
    const status = h('p', { class: 'muted' });
    const btn = h('button', { type: 'button', class: 'primary', disabled: Boolean(importing) }, importing ? 'Importing…' : 'Import');
    btn.addEventListener('click', () => runImport(user.value.trim(), Number(count.value), status));
    if (importing) status.textContent = importing.text;
    fill(
      importCard,
      h('h3', {}, 'Import your chess.com games'),
      h(
        'p',
        { class: 'muted' },
        'Pulls your recent bullet games, analyzes each one with Stockfish, and adds them to your profile. Takes about a second per game.',
      ),
      h('div', { class: 'row' }, user, count, btn),
      status,
    );
  }

  async function runImport(username, limit, status) {
    if (!username) {
      status.textContent = 'Enter your chess.com username first.';
      return;
    }
    await app.saveSettings({ chesscomUser: username });
    importing = { text: 'Downloading games from chess.com…' };
    renderImport();
    try {
      let records = [];
      for (const months of [2, 6]) {
        const { pgn } = await api.chesscom(username, months);
        records = parseChessComPgns(pgn, username).filter((g) => g.speed === 'bullet');
        if (records.length >= limit) break;
      }
      const have = new Set(app.games.map((g) => g.id));
      const fresh = records
        .filter((g) => !have.has(g.id))
        .sort((a, b) => a.date.localeCompare(b.date))
        .slice(-limit);
      if (!fresh.length) {
        importing = { text: records.length ? 'All of those games are already imported.' : 'No bullet games found in the last 6 months.' };
        return;
      }
      for (let i = 0; i < fresh.length; i++) {
        importing = { text: `Analyzing game ${i + 1} of ${fresh.length}…` };
        renderImport();
        await app.saveGame(fresh[i]);
        await app.analyze(fresh[i]);
      }
      importing = { text: `Imported and analyzed ${fresh.length} games.` };
    } catch (e) {
      importing = { text: `Import failed: ${e.message}` };
    } finally {
      const text = importing?.text;
      importing = null;
      render();
      const last = importCard.querySelector('p.muted:last-child');
      if (last) last.textContent = text || '';
    }
  }

  app.on((e) => {
    if (el.hidden) return;
    if (e.type === 'profile' || e.type === 'settings') render();
  });

  return {
    el,
    show() {
      render();
    },
  };
}
