import { fill, h } from '../ui/dom.js';
import { FOCUSES } from '../profile/profile.js';
import { parseChessComPgns } from '../import/pgn.js';
import { api } from '../api.js';
import { monthlyPgnUrl } from '../import/chesscom.js';

const WEAKNESS_LABEL = { convert: 'Converting wins', gifts: 'Punishing gifts', clock: 'Clock management', opening: 'Openings' };

export function mountProfile(root, app) {
  const el = h('section', { class: 'view you' });
  const body = h('div', { class: 'you-body' });
  const importCard = h('div', { class: 'card import' });
  const coachSettings = h('div', { class: 'card coach-settings' });
  const installCard = h('div', { class: 'card install' });
  const backupCard = h('div', { class: 'card backup' });
  el.append(installCard, body, coachSettings, importCard, backupCard);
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
      renderInstall();
      renderBackup();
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
    renderInstall();
    renderBackup();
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

  function keyRow(id, label, getUrl, getLabel) {
    const keys = api.keys();
    const saved = keys[id];
    const input = h('input', {
      type: 'password',
      id: `key-${id}`,
      placeholder: saved ? `Saved (ends in ${saved.slice(-4)})` : 'Paste your API key',
      autocomplete: 'off',
      spellcheck: false,
    });
    const save = h('button', { type: 'button', class: 'primary' }, 'Save');
    save.addEventListener('click', async () => {
      const v = input.value.trim();
      if (!v) return;
      api.saveKeys({ ...api.keys(), [id]: v });
      await app.refreshHealth();
      render();
    });
    const remove = h('button', { type: 'button', hidden: !saved }, 'Remove');
    remove.addEventListener('click', async () => {
      const k = { ...api.keys() };
      delete k[id];
      api.saveKeys(k);
      if (app.settings.autoCoachProvider === id) await app.saveSettings({ autoCoachProvider: 'none' });
      await app.refreshHealth();
      render();
    });
    return h(
      'div',
      { class: 'key-row' },
      h('label', { for: `key-${id}` }, h('strong', {}, label), ' ', h('a', { href: getUrl, target: '_blank', rel: 'noopener' }, getLabel)),
      h('div', { class: 'row' }, input, save, remove),
    );
  }

  function serverRow() {
    const keys = api.keys();
    const connected = Boolean(keys.serverUrl && keys.serverCode);
    const url = h('input', {
      type: 'url',
      id: 'server-url',
      value: keys.serverUrl || '',
      placeholder: 'https://chess-partner-coach.<you>.workers.dev',
      autocomplete: 'off',
      spellcheck: false,
    });
    const code = h('input', { type: 'password', id: 'server-code', placeholder: connected ? 'Saved' : 'Access code', autocomplete: 'off' });
    const status = h('p', { class: 'muted small', role: 'status' });
    const health = app.health || {};
    if (connected && health.mode === 'server') {
      status.textContent = health.serverError
        ? `Couldn’t connect: ${health.serverError}`
        : `Connected. Gemini: ${health.providers.gemini ? 'on' : 'off'}. Claude: ${health.providers.claude ? 'on' : 'off'}.`;
      if (health.serverError) status.className = 'error small';
    }
    const connect = h('button', { type: 'button', class: 'primary' }, connected ? 'Update' : 'Connect');
    connect.addEventListener('click', async () => {
      const u = url.value.trim();
      const c = code.value || keys.serverCode || '';
      if (!/^https?:\/\//.test(u) || !c) {
        status.textContent = 'Enter the server address (starting with https://) and your access code.';
        return;
      }
      status.className = 'muted small';
      status.textContent = 'Checking…';
      try {
        await api.testServer(u, c);
        api.saveKeys({ ...api.keys(), serverUrl: u, serverCode: c });
        await app.refreshHealth();
        render();
      } catch (e) {
        status.className = 'error small';
        status.textContent = e.message;
      }
    });
    const disconnect = h('button', { type: 'button', hidden: !connected }, 'Disconnect');
    disconnect.addEventListener('click', async () => {
      const k = { ...api.keys() };
      delete k.serverUrl;
      delete k.serverCode;
      api.saveKeys(k);
      await app.refreshHealth();
      render();
    });
    return h(
      'div',
      { class: 'key-row' },
      h('label', { for: 'server-url' }, h('strong', {}, 'Your coach server'), ' (recommended: your keys stay off your devices)'),
      h('div', { class: 'row' }, url),
      h('div', { class: 'row' }, code, connect, disconnect),
      status,
    );
  }

  function renderCoachSettings() {
    const p = app.health.providers || {};
    const viaServer = app.health.mode === 'server';
    const need = viaServer ? 'add its key on your coach server first' : null;
    const sel = h(
      'select',
      { id: 'auto-coach', onchange: (e) => app.saveSettings({ autoCoachProvider: e.target.value }) },
      h('option', { value: 'none' }, 'Nobody: just the free quick review'),
      h(
        'option',
        { value: 'gemini', disabled: !p.gemini },
        `Gemini (free tier)${p.gemini ? '' : `: ${need || 'save a Gemini key first'}`}`,
      ),
      h(
        'option',
        { value: 'claude', disabled: !p.claude },
        `Claude (paid per use)${p.claude ? '' : `: ${need || 'save a Claude key first'}`}`,
      ),
    );
    sel.value = app.settings.autoCoachProvider || 'none';
    fill(
      coachSettings,
      h('h3', {}, 'Coach'),
      h(
        'p',
        { class: 'muted' },
        'Every game gets a free quick review from Stockfish, and "Copy for Claude" works without a key. For one-click AI reviews, connect your coach server, or save a key in this browser.',
      ),
      serverRow(),
      h(
        'details',
        { class: 'browser-keys', open: !viaServer && Boolean(api.keys().gemini || api.keys().claude) },
        h('summary', {}, viaServer ? 'Keys in this browser (not used while a coach server is connected)' : 'Or save keys in this browser'),
        keyRow('gemini', 'Gemini key (free tier)', 'https://aistudio.google.com/apikey', 'Get a free key'),
        keyRow('claude', 'Claude key (paid per use)', 'https://console.anthropic.com/settings/keys', 'Get a key'),
        h(
          'p',
          { class: 'muted small' },
          'Keys saved here stay in this browser and are sent only to Google or Anthropic. Don’t save a key on a computer you share or borrow.',
        ),
      ),
      h('label', { class: 'row', for: 'auto-coach' }, h('span', { class: 'label' }, 'After each game, also ask'), sel),
    );
  }

  function renderInstall() {
    const standalone = window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone;
    if (standalone) {
      installCard.hidden = true;
      return;
    }
    installCard.hidden = false;
    const btn = app.installPrompt
      ? h(
          'button',
          {
            type: 'button',
            class: 'primary',
            onclick: async () => {
              const prompt = app.installPrompt;
              app.installPrompt = null;
              prompt.prompt();
              await prompt.userChoice.catch(() => {});
              renderInstall();
            },
          },
          'Install the app',
        )
      : null;
    fill(
      installCard,
      h('h3', {}, 'Put it on your home screen'),
      h('p', { class: 'muted' }, 'It opens like a normal app, full screen, and works offline once it has loaded once.'),
      btn,
      h(
        'ul',
        { class: 'muted small install-steps' },
        h('li', {}, 'iPhone or iPad (Safari): tap Share, then Add to Home Screen.'),
        h('li', {}, 'Android (Chrome): tap ⋮, then Install app or Add to Home screen.'),
        h('li', {}, 'Computer (Chrome or Edge): click the install icon at the right end of the address bar.'),
      ),
    );
  }

  function renderBackup() {
    const download = h('button', { type: 'button' }, 'Download a backup');
    download.addEventListener('click', async () => {
      const data = await api.exportAll();
      const url = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' }));
      const a = h('a', { href: url, download: `chess-partner-backup-${new Date().toISOString().slice(0, 10)}.json` });
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
    const status = h('p', { class: 'muted small', role: 'status' });
    const file = h('input', { type: 'file', accept: '.json,application/json', id: 'restore-file', class: 'visually-hidden' });
    file.addEventListener('change', async () => {
      const f = file.files && file.files[0];
      if (!f) return;
      try {
        const n = await api.importAll(JSON.parse(await f.text()));
        app.games = await api.games();
        app.settings = { ...app.settings, ...(await api.settings()) };
        app.recomputeProfile();
        status.textContent = `Restored ${n} games.`;
      } catch (e) {
        status.textContent = `Couldn’t restore: ${e.message}`;
      }
    });
    fill(
      backupCard,
      h('h3', {}, 'Your data'),
      h(
        'p',
        { class: 'muted' },
        `Your ${app.games.length} games and settings are saved in this browser only. To move them to another device, download a backup here and restore it there. (API keys aren't included.)`,
      ),
      h('div', { class: 'buttons' }, download, h('label', { for: 'restore-file', class: 'button-link' }, 'Restore a backup'), file),
      status,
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
    const pgnFile = h('input', {
      type: 'file',
      accept: '.pgn,text/plain',
      id: 'pgn-file',
      class: 'visually-hidden',
      disabled: Boolean(importing),
    });
    pgnFile.addEventListener('change', async () => {
      const f = pgnFile.files && pgnFile.files[0];
      if (f) runImport(user.value.trim(), Number(count.value), status, await f.text());
    });
    const now = new Date();
    const name = (user.value || 'your-username').trim();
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
      h(
        'details',
        { class: 'pgn-fallback' },
        h('summary', {}, 'Import didn’t work? Use a file instead'),
        h(
          'p',
          { class: 'muted small' },
          'Open this link to download this month’s games as a file, then pick that file here: ',
          h(
            'a',
            { href: monthlyPgnUrl(name, now.getFullYear(), now.getMonth() + 1), target: '_blank', rel: 'noopener' },
            'this month’s games',
          ),
          '.',
        ),
        h('label', { for: 'pgn-file', class: 'button-link' }, 'Pick a PGN file'),
        pgnFile,
      ),
    );
  }

  async function runImport(username, limit, status, pgnText) {
    if (!username) {
      status.textContent = 'Enter your chess.com username first, so the app knows which side you played.';
      return;
    }
    await app.saveSettings({ chesscomUser: username });
    importing = { text: pgnText ? 'Reading your file…' : 'Downloading games from chess.com…' };
    renderImport();
    try {
      let records = [];
      if (pgnText) records = parseChessComPgns(pgnText, username).filter((g) => g.speed === 'bullet');
      else {
        for (const months of [2, 6]) {
          const { pgn } = await api.chesscom(username, months);
          records = parseChessComPgns(pgn, username).filter((g) => g.speed === 'bullet');
          if (records.length >= limit) break;
        }
      }
      const have = new Set(app.games.map((g) => g.id));
      const fresh = records
        .filter((g) => !have.has(g.id))
        .sort((a, b) => a.date.localeCompare(b.date))
        .slice(-limit);
      if (!fresh.length) {
        importing = { text: records.length ? 'All of those games are already imported.' : `No bullet games for ${username} found.` };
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
    if (e.type === 'profile' || e.type === 'settings' || e.type === 'health') render();
    if (e.type === 'install') renderInstall();
  });

  return {
    el,
    show() {
      render();
    },
  };
}
