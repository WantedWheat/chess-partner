// Runs one game against the bot: board input, premoves, clocks, bot turns, game end.
import { Chess } from 'chess.js';
import { Chessboard, COLOR, INPUT_EVENT_TYPE, FEN } from 'cm-chessboard/src/Chessboard.js';
import { Markers } from 'cm-chessboard/src/extensions/markers/Markers.js';
import { PromotionDialog, PROMOTION_DIALOG_RESULT_TYPE } from 'cm-chessboard/src/extensions/promotion-dialog/PromotionDialog.js';
import { ChessClock } from './clock.js';
import { chooseMove, botThinkMs } from '../bot/bot.js';
import { openingBookSan } from '../profile/profile.js';
import { canStillCheckmate, candidateMoves, moveToUci, other, playUci, speedOf } from '../lib/chessutil.js';

export const ASSETS_URL = `${(import.meta.env && import.meta.env.BASE_URL) || '/'}vendor/cm-chessboard/`;
export const LAST_MOVE = { class: 'marker-last-move', slice: 'markerSquare' };
export const PREMOVE = { class: 'marker-premove', slice: 'markerSquare' };
export const CHECK = { class: 'marker-check', slice: 'markerSquare' };

const now = () => performance.now();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function makeBoard(el, { input = false } = {}) {
  return new Chessboard(el, {
    position: FEN.start,
    assetsUrl: ASSETS_URL,
    style: { cssClass: 'green', showCoordinates: true, animationDuration: input ? 90 : 150, pieces: { file: 'pieces/standard.svg' } },
    extensions: input
      ? [{ class: Markers, props: { autoMarkers: null } }, { class: PromotionDialog }]
      : [{ class: Markers, props: { autoMarkers: null } }],
  });
}

export class PlayController {
  /**
   * @param {object} o
   * @param {HTMLElement} o.boardEl
   * @param {import('../engine/uci.js').UciEngine} o.engine
   * @param {(e: object) => void} [o.onUpdate] called on moves, ticks and state changes
   * @param {(record: object) => void} [o.onGameOver] called with the finished game record
   */
  constructor({ boardEl, engine, onUpdate = () => {}, onGameOver = () => {}, options = () => ({}) }) {
    this.engine = engine;
    this.options = options; // () => ({ autoQueen })
    this.onUpdate = onUpdate;
    this.onGameOver = onGameOver;
    this.board = makeBoard(boardEl, { input: true });
    this.game = null;
  }

  get isPlaying() {
    return Boolean(this.game && !this.game.over);
  }

  start({ base, inc, color = 'random', level, focus = 'none', profile = null }) {
    this.abort();
    const playerColor = color === 'random' ? (Math.random() < 0.5 ? 'w' : 'b') : color;
    const g = {
      id: 'app-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      chess: new Chess(),
      playerColor,
      botColor: other(playerColor),
      base,
      inc,
      level,
      focus,
      profile,
      moves: [],
      over: false,
      giftsLeft: focus === 'gifts' ? 2 : 0,
      premove: null,
      botWp: 50,
      startedAt: new Date().toISOString(),
    };
    g.clock = new ChessClock(base * 1000, inc * 1000, {
      onFlag: (c) => this._flag(g, c),
      onTick: (w, b) => this.onUpdate({ type: 'tick', w, b }),
    });
    this.game = g;
    this.board.removeMarkers();
    this.board.setOrientation(playerColor === 'w' ? COLOR.white : COLOR.black);
    this.board.setPosition(FEN.start, false);
    this.board.disableMoveInput();
    this.board.enableMoveInput((e) => this._input(e), playerColor === 'w' ? COLOR.white : COLOR.black);
    this.engine.newGame();
    this.onUpdate({ type: 'start', game: g });
    this.onUpdate({ type: 'tick', w: base * 1000, b: base * 1000 });
    if (g.botColor === 'w') this._botTurn(g);
  }

  /** Ends the current game without saving it (e.g. when starting a new one). */
  abort() {
    const g = this.game;
    if (g && !g.over) {
      g.over = true;
      g.aborted = true;
      g.clock.stop();
    }
    this.board.disableMoveInput();
  }

  resign() {
    const g = this.game;
    if (!g || g.over) return;
    if (g.moves.length < 2) {
      this.abort();
      this.onUpdate({ type: 'aborted' });
      return;
    }
    this._end(g, 'loss', 'resign');
  }

  // --- input -------------------------------------------------------------------------------

  _input(e) {
    const g = this.game;
    if (!g || g.over) return false;
    switch (e.type) {
      case INPUT_EVENT_TYPE.moveInputStarted:
        return !this.board.isPromotionDialogShown(); // finish picking a piece first
      case INPUT_EVENT_TYPE.validateMoveInput: {
        if (g.chess.turn() !== g.playerColor) {
          this._setPremove(g, e.squareFrom, e.squareTo);
          if (this.board.getPiece(e.squareTo)?.[0] === g.playerColor) setTimeout(() => this.board.cancelMoveInput(), 0);
          return false;
        }
        const options = this._candidates(g, e.squareFrom, e.squareTo);
        if (!options.length) return false;
        if (options.length > 1 && !this.options().autoQueen) {
          this._askPromotion(g, e.squareFrom, e.squareTo);
          return true; // the pawn sits on the last rank while you pick
        }
        const mv = g.chess.move(options.find((m) => !m.promotion || m.promotion === 'q') || options[0]);
        this._syncAfterInput = /[ekqp]/.test(mv.flags); // castling, en passant, promotion: redraw the board
        this._afterPlayerMove(g, mv, false);
        return true;
      }
      case INPUT_EVENT_TYPE.moveInputCanceled:
        if (g.premove && g.chess.turn() !== g.playerColor) this._clearPremove(g);
        return undefined;
      case INPUT_EVENT_TYPE.moveInputFinished:
        if (this._syncAfterInput) {
          this._syncAfterInput = false;
          this.board.setPosition(g.chess.fen(), false);
        }
        return undefined;
      default:
        return undefined;
    }
  }

  _candidates(g, from, to) {
    return candidateMoves(g.chess, from, to);
  }

  /** Plays from→to if legal (promotions become queens: used for premoves). */
  _tryMove(g, from, to) {
    const options = this._candidates(g, from, to);
    if (!options.length) return null;
    return g.chess.move(options.find((m) => !m.promotion || m.promotion === 'q') || options[0]);
  }

  _askPromotion(g, from, to) {
    this.board.showPromotionDialog(to, g.playerColor === 'w' ? COLOR.white : COLOR.black, (result) => {
      if (this.game !== g || g.over) return;
      if (result.type === PROMOTION_DIALOG_RESULT_TYPE.pieceSelected) {
        const mv = g.chess.move({ from, to, promotion: result.piece[1] });
        this.board.setPosition(g.chess.fen(), false);
        this._afterPlayerMove(g, mv, false);
      } else {
        this.board.setPosition(g.chess.fen(), false); // cancelled: pawn goes back
      }
    });
  }

  _setPremove(g, from, to) {
    g.premove = { from, to };
    this.board.removeMarkers(PREMOVE);
    this.board.addMarker(PREMOVE, from);
    this.board.addMarker(PREMOVE, to);
    this.onUpdate({ type: 'premove', premove: g.premove });
  }

  _clearPremove(g) {
    g.premove = null;
    this.board.removeMarkers(PREMOVE);
    this.onUpdate({ type: 'premove', premove: null });
  }

  _markMove(g, mv) {
    this.board.removeMarkers(LAST_MOVE);
    this.board.removeMarkers(CHECK);
    this.board.addMarker(LAST_MOVE, mv.from);
    this.board.addMarker(LAST_MOVE, mv.to);
    if (g.chess.inCheck()) {
      const king = g.chess.findPiece({ type: 'k', color: g.chess.turn() })[0];
      if (king) this.board.addMarker(CHECK, king);
    }
  }

  // --- turns -------------------------------------------------------------------------------

  _afterPlayerMove(g, mv, premove) {
    const spent = g.clock.press(g.playerColor, g.moves.length < 2);
    g.moves.push({
      uci: moveToUci(mv),
      san: mv.san,
      by: 'player',
      clockMs: Math.round(g.clock.ms[g.playerColor]),
      spentMs: spent,
      premove: premove || undefined,
    });
    this._markMove(g, mv);
    this.onUpdate({ type: 'move', game: g });
    if (this._checkGameOver(g)) return;
    this._botTurn(g);
  }

  async _botTurn(g) {
    const t0 = now();
    const fen = g.chess.fen();
    const legal = g.chess.moves({ verbose: true });
    const last = g.moves[g.moves.length - 1];
    const isRecapture = Boolean(last && last.san.includes('x') && legal.some((m) => m.captured && m.to === last.uci.slice(2, 4)));
    const think = botThinkMs({
      clockMs: g.clock.remaining(g.botColor),
      incMs: g.inc * 1000,
      moveNumber: g.chess.moveNumber(),
      legalCount: legal.length,
      isRecapture,
      focus: g.focus,
      playerWinning: g.botWp <= 20,
    });

    let bookMove = null;
    if (g.focus === 'opening') {
      const san = openingBookSan(g.profile, g.botColor, g.chess.history());
      const m = san && legal.find((x) => x.san === san);
      if (m) bookMove = moveToUci(m);
    }

    let choice;
    try {
      choice = await chooseMove(this.engine, fen, {
        level: g.level,
        focus: g.focus,
        giftsLeft: g.giftsLeft,
        moveNumber: g.chess.moveNumber(),
        bookMove,
        movetime: Math.max(80, think * 0.8),
      });
    } catch (err) {
      console.error('Bot move failed, playing a random move', err);
      choice = { uci: moveToUci(legal[Math.floor(Math.random() * legal.length)]), kind: 'error' };
    }
    if (this.game !== g || g.over) return;
    if (choice.bestWp != null) g.botWp = choice.bestWp;

    const wait = think - (now() - t0);
    if (wait > 0) await sleep(wait);
    if (this.game !== g || g.over) return;

    let mv = playUci(g.chess, choice.uci);
    if (!mv) mv = g.chess.move(legal[0]);
    if (choice.kind === 'gift') g.giftsLeft--;
    const spent = g.clock.press(g.botColor, g.moves.length < 2);
    g.moves.push({
      uci: moveToUci(mv),
      san: mv.san,
      by: 'opp',
      clockMs: Math.round(g.clock.ms[g.botColor]),
      spentMs: spent,
      kind: choice.kind,
    });
    this.board.setPosition(g.chess.fen(), true);
    this._markMove(g, mv);
    this.onUpdate({ type: 'move', game: g });
    if (this._checkGameOver(g)) return;

    if (g.premove) {
      const pm = g.premove;
      this._clearPremove(g);
      const m2 = this._tryMove(g, pm.from, pm.to);
      if (m2) {
        this.board.setPosition(g.chess.fen(), false);
        this._afterPlayerMove(g, m2, true);
      }
    }
  }

  // --- endings -----------------------------------------------------------------------------

  _checkGameOver(g) {
    const c = g.chess;
    if (c.isCheckmate()) return this._end(g, c.turn() === g.playerColor ? 'loss' : 'win', 'checkmate');
    if (c.isStalemate()) return this._end(g, 'draw', 'stalemate');
    if (c.isInsufficientMaterial()) return this._end(g, 'draw', 'insufficient');
    if (c.isThreefoldRepetition()) return this._end(g, 'draw', 'repetition');
    if (c.isDraw()) return this._end(g, 'draw', '50-move');
    return false;
  }

  _flag(g, color) {
    if (g.over || this.game !== g) return;
    if (!canStillCheckmate(g.chess, other(color))) this._end(g, 'draw', 'time-vs-insufficient');
    else this._end(g, color === g.playerColor ? 'loss' : 'win', 'time');
  }

  _end(g, result, termination) {
    g.over = true;
    g.result = result;
    g.termination = termination;
    g.clock.stop();
    this.board.disableMoveInput();
    this._clearPremove(g);
    this.onUpdate({ type: 'end', game: g });
    this.onGameOver(this.toRecord(g));
    return true;
  }

  toRecord(g = this.game) {
    return {
      id: g.id,
      source: 'app',
      date: g.startedAt,
      playerColor: g.playerColor,
      base: g.base,
      inc: g.inc,
      speed: speedOf(g.base, g.inc),
      result: g.result,
      termination: g.termination,
      opponent: { name: `Bot level ${g.level}`, level: g.level },
      botLevel: g.level,
      focus: g.focus,
      moves: g.moves,
    };
  }
}
