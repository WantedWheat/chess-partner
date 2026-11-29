import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import { canStillCheckmate, candidateMoves } from '../src/lib/chessutil.js';
import { explainGame } from '../src/coach/explain.js';
import { chatPrompt, parseReview, coachPayload } from '../src/coach/prompt.js';
import { geminiReview, claudeReview, coachReview } from '../src/coach/providers.js';
import { soundForSan } from '../src/ui/sound.js';

// --- rules ------------------------------------------------------------------------------------

test('en passant is legal right after the double step, and gone a move later', () => {
  const c = new Chess('rnbqkbnr/ppp1pppp/8/3pP3/8/8/PPPP1PPP/RNBQKBNR b KQkq - 0 2');
  c.move('f5');
  const ep = candidateMoves(c, 'e5', 'f6');
  assert.equal(ep.length, 1);
  assert.ok(ep[0].flags.includes('e'));
  c.move('Nf3');
  c.move('a6');
  assert.equal(candidateMoves(c, 'e5', 'f6').length, 0, 'the en passant chance expired after one move');
});

test('promotion offers all four pieces', () => {
  const c = new Chess('8/4P3/8/8/8/k7/8/4K3 w - - 0 1');
  const opts = candidateMoves(c, 'e7', 'e8');
  assert.deepEqual(opts.map((m) => m.promotion).sort(), ['b', 'n', 'q', 'r']);
});

test('castling: king two squares or king onto its own rook', () => {
  const c = new Chess('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
  assert.ok(candidateMoves(c, 'e1', 'g1')[0].flags.includes('k'));
  assert.ok(candidateMoves(c, 'e1', 'h1')[0].flags.includes('k'));
  assert.ok(candidateMoves(c, 'e1', 'a1')[0].flags.includes('q'));
  c.load('r3k2r/8/8/8/8/8/5r2/R3K2R w KQkq - 0 1'); // f2 rook: castling kingside passes through check
  assert.equal(candidateMoves(c, 'e1', 'h1').length, 0);
  assert.equal(candidateMoves(c, 'e1', 'g1').length, 0);
});

test('you cannot move into check or leave your king in check', () => {
  const c = new Chess('4k3/8/8/8/8/8/3r4/4K3 w - - 0 1');
  assert.equal(candidateMoves(c, 'e1', 'd1').length, 0, 'd1 is attacked by the rook');
  assert.equal(candidateMoves(c, 'e1', 'e2').length, 0, 'e2 is attacked by the rook');
  assert.equal(candidateMoves(c, 'e1', 'd2').length, 1, 'taking the rook is fine');
});

test('automatic draws: threefold repetition, insufficient material, stalemate, 50-move rule', () => {
  const rep = new Chess();
  for (const m of ['Nf3', 'Nf6', 'Ng1', 'Ng8', 'Nf3', 'Nf6', 'Ng1', 'Ng8']) rep.move(m);
  assert.equal(rep.isThreefoldRepetition(), true);
  assert.equal(new Chess('8/8/8/4k3/8/8/8/4KB2 w - - 0 1').isInsufficientMaterial(), true);
  assert.equal(new Chess('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1').isStalemate(), true);
  assert.equal(new Chess('4k3/8/8/8/8/8/8/R3K3 w - - 100 80').isDraw(), true);
});

test('flag rule: a win needs material that could still mate', () => {
  const at = (fen) => new Chess(fen);
  assert.equal(canStillCheckmate(at('4k3/8/8/8/8/8/8/4K3 w - - 0 1'), 'w'), false, 'lone king');
  assert.equal(canStillCheckmate(at('4k3/8/8/8/8/8/4P3/4K3 w - - 0 1'), 'w'), true, 'a pawn');
  assert.equal(canStillCheckmate(at('4k3/8/8/8/8/8/8/4KN2 w - - 0 1'), 'w'), false, 'knight vs bare king');
  assert.equal(canStillCheckmate(at('4k3/7q/8/8/8/8/8/4KN2 w - - 0 1'), 'w'), true, 'knight vs queen: a helpmate exists');
  assert.equal(canStillCheckmate(at('4k3/8/8/8/8/8/8/3NKN2 w - - 0 1'), 'w'), true, 'two knights');
  assert.equal(
    canStillCheckmate(at('2b1k3/8/8/8/8/8/8/4KB2 w - - 0 1'), 'w'),
    false,
    'bishops on the same colour (f1 and c8 are both light)',
  );
  assert.equal(canStillCheckmate(at('4kb2/8/8/8/8/8/8/4KB2 w - - 0 1'), 'w'), true, 'bishops on opposite colours (f8 is dark)');
  assert.equal(canStillCheckmate(at('4k3/6p1/8/8/8/8/8/4KB2 w - - 0 1'), 'w'), true, 'bishop vs a pawn that can block');
});

// --- built-in coach ---------------------------------------------------------------------------

function gameWith(moment, extra = {}) {
  return {
    playerColor: 'w',
    result: 'loss',
    termination: 'checkmate',
    analysis: {
      moments: [moment],
      summary: {
        blunders: 1,
        mistakes: 0,
        giftsReceived: 0,
        giftsMissed: 0,
        reachedWinning: null,
        converted: false,
        flaggedWhileWinning: false,
        clockAt: {},
        longThinkShare: 10,
        ...extra,
      },
    },
  };
}

test('built-in coach spots a hung piece', () => {
  // White's knight jumps to g5, where Black's queen can simply take it.
  const fen = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 0 2';
  const r = explainGame(
    gameWith({
      ply: 2,
      n: 2,
      san: 'Ng5',
      type: 'blunder',
      wb: 55,
      wa: 20,
      clockBefore: 50000,
      spent: 5000,
      fen,
      best: ['Nc3'],
      refutation: ['Qxg5', 'd4', 'Qg6'],
    }),
  );
  assert.match(r.moments[0].title, /hung your knight/);
  assert.match(r.moments[0].explanation, /Qxg5 takes it/);
  assert.match(r.moments[0].explanation, /5\.0s/);
});

test('built-in coach spots allowed mate and a missed gift', () => {
  const scholar = 'r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR b KQkq - 3 3';
  const mate = explainGame(
    gameWith({
      ply: 5,
      n: 3,
      san: 'Nf6',
      type: 'blunder',
      wb: 40,
      wa: 0,
      clockBefore: 55000,
      spent: 900,
      fen: scholar,
      best: ['g6'],
      refutation: ['Qxf7#'],
    }),
  );
  assert.match(mate.moments[0].explanation, /mate in one: Qxf7#/);

  const gift = 'rnbqkb1r/pppp1ppp/8/4p3/4n3/2N5/PPPP1PPP/R1BQKBNR w KQkq - 0 3';
  const g = explainGame(
    gameWith(
      {
        ply: 4,
        n: 3,
        san: 'd3',
        type: 'missed_gift',
        wb: 75,
        wa: 50,
        clockBefore: 50000,
        spent: 800,
        fen: gift,
        best: ['Nxe4'],
        refutation: ['Nf6'],
      },
      { giftsReceived: 1, giftsMissed: 1 },
    ),
  );
  assert.match(g.moments[0].title, /missed a gift/);
  assert.match(g.moments[0].better, /knight on e4/);
  assert.match(g.practice, /Gift check/);
});

test('built-in coach headline for flagging while winning', () => {
  const r = explainGame({
    ...gameWith(
      { ply: 0, n: 1, san: 'e4', type: 'mistake', wb: 50, wa: 30, fen: new Chess().fen(), best: [], refutation: [] },
      { flaggedWhileWinning: true, reachedWinning: { n: 20 } },
    ),
    termination: 'time',
  });
  assert.match(r.headline, /ran out of time/);
  assert.match(r.practice, /simplify/);
});

// --- prompts and providers --------------------------------------------------------------------

const payload = coachPayload(
  {
    playerColor: 'b',
    base: 60,
    inc: 0,
    result: 'loss',
    termination: 'time',
    analysis: {
      perMove: [{ san: 'e4' }, { san: 'e5' }],
      summary: { blunders: 1 },
      moments: [{ ply: 1, n: 1, san: 'e5', type: 'blunder', wb: 50, wa: 20, best: ['c5'], refutation: ['Nf3'] }],
    },
  },
  null,
);

test('copy-for-Claude prompt carries the rules and the game facts', () => {
  const text = chatPrompt(payload);
  assert.match(text, /Use only the moves and lines given/);
  assert.match(text, /"move": "1\.\.\. e5"/);
  assert.match(text, /One thing to practise/);
});

test('parseReview handles code fences and missing fields', () => {
  const r = parseReview('```json\n{"headline":"H","moments":[{"ply":"3","title":"T","explanation":"E"}]}\n```');
  assert.deepEqual(r, { headline: 'H', moments: [{ ply: 3, title: 'T', explanation: 'E', better: undefined }], clock: '', practice: '' });
});

test('Gemini: retries older request fields after a 400, then parses JSON', async () => {
  const bodies = [];
  const fakeFetch = async (url, opts) => {
    bodies.push(JSON.parse(opts.body));
    assert.equal(opts.headers['x-goog-api-key'], 'k');
    if (bodies.length === 1) return { ok: false, status: 400, json: async () => ({ error: { message: 'Unknown name responseFormat' } }) };
    return {
      ok: true,
      status: 200,
      json: async () => ({
        candidates: [{ content: { parts: [{ text: '{"headline":"Nice","moments":[],"clock":"c","practice":"p"}' }] } }],
      }),
    };
  };
  const r = await geminiReview(payload, { key: 'k', fetchImpl: fakeFetch, model: 'gemini-test' });
  assert.equal(r.headline, 'Nice');
  assert.equal(r.provider, 'gemini');
  assert.ok(bodies[0].generationConfig.responseFormat);
  assert.equal(bodies[1].generationConfig.responseMimeType, 'application/json');
});

test('Gemini: a used-up free tier gives a clear message', async () => {
  const fakeFetch = async () => ({ ok: false, status: 429, json: async () => ({}) });
  await assert.rejects(geminiReview(payload, { key: 'k', fetchImpl: fakeFetch }), /free limit is used up/);
});

test('Claude from the browser: sends the opt-in header and reads the tool answer', async () => {
  let seen;
  const fakeFetch = async (url, opts) => {
    seen = { url, opts };
    return {
      ok: true,
      status: 200,
      json: async () => ({ model: 'm', content: [{ type: 'tool_use', input: { headline: 'H', moments: [], clock: 'c', practice: 'p' } }] }),
    };
  };
  const r = await claudeReview(payload, { key: 'sk', fetchImpl: fakeFetch });
  assert.equal(seen.url, 'https://api.anthropic.com/v1/messages');
  assert.equal(seen.opts.headers['anthropic-dangerous-direct-browser-access'], 'true');
  assert.equal(seen.opts.headers['x-api-key'], 'sk');
  assert.equal(JSON.parse(seen.opts.body).tool_choice.name, 'game_review');
  assert.deepEqual([r.headline, r.provider], ['H', 'claude']);
  const bad = async () => ({ ok: false, status: 401, json: async () => ({ error: { message: 'invalid x-api-key' } }) });
  await assert.rejects(claudeReview(payload, { key: 'x', fetchImpl: bad }), /rejected the API key/);
});

test('coachReview picks the requested provider, or the one with a key', async () => {
  const fakeFetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({ candidates: [{ content: { parts: [{ text: '{"headline":"G"}' }] } }] }),
  });
  const r = await coachReview(payload, { gemini: 'k' }, { provider: 'claude', fetchImpl: fakeFetch });
  assert.equal(r.provider, 'gemini', 'falls back to Gemini when Claude has no key');
  await assert.rejects(coachReview(payload, {}, {}), /No coach API key/);
});

test('move sounds follow the SAN', () => {
  assert.deepEqual(['e4', 'Nxe5', 'O-O', 'Qh5+', 'e8=Q', 'Qxf7#'].map(soundForSan), [
    'move',
    'capture',
    'castle',
    'check',
    'promote',
    'check',
  ]);
});
