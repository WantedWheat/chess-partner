# Chess Partner

A smart buddy to help you play and learn chess. It's a bullet sparring partner that learns your weak spots and trains them, with a Stockfish review and a Claude coach after every game.

- **Play** 1+0, 1+1, 2+1 or 3+0 against a bot with a real clock. The bot uses its own clock too, so either side can flag. Premoves work.
- **Bot level 1–20**, with an **Auto** mode that moves the level up after a win and down after a loss, so you win about half your games.
- **Learns you.** Every game updates your profile: how often you convert winning positions, how often you miss your opponent's blunders, how you use your clock, and how you score in each opening. Each game, the bot trains your weakest area:
  - **Converting wins:** when you're winning, it fights back, avoids trades and plays fast to pressure your clock.
  - **Punishing gifts:** it hangs a piece on purpose now and then. Can you spot it?
  - **Clock management:** it keeps a quick middlegame pace.
  - **Openings:** it steers into the opening you score worst in.
- **Review.** Stockfish checks every move. You get blunders, missed gifts, time per stage of the game and a win-chance graph. Click any moment to see the better move on the board.
- **Coach.** Claude turns the engine's numbers into a plain-English review: what went wrong, what to look for and one thing to practise.
- **Import** your chess.com bullet games to give the bot a head start.

## Setup

You need [Node.js](https://nodejs.org) 20 or newer.

```bash
git clone <this repo>
cd <repo folder>
npm install              # also copies the engine and board graphics into public/vendor/
cp .env.example .env     # then paste your Anthropic API key into .env (optional, for coach reviews)
npm run dev
```

Open http://localhost:5173.

The coach needs an **Anthropic API key**: a password that lets this app call Claude directly. Create one at [console.anthropic.com](https://console.anthropic.com). It is billed per use, separately from a Claude subscription, and a review costs about a cent. Everything else works without a key.

**No Node on this computer?** Open the repo in a GitHub Codespace (Code → Codespaces → Create). It installs everything by itself. Then run `npm run dev` in its terminal, and the app opens in a new browser tab. Add your API key as a Codespaces secret named `ANTHROPIC_API_KEY` (GitHub Settings → Codespaces → Secrets), or put it in a `.env` file inside the codespace.

**Play on your phone:** run `npm run dev:phone` on your computer. Then open the "Network" address Vite prints (something like `http://192.168.1.20:5173`) from a phone on the same Wi-Fi.

### Other commands

| Command             | What it does                                                           |
| ------------------- | ---------------------------------------------------------------------- |
| `npm run dev`       | Runs the app (Vite on :5173) and the local server (:8787) together     |
| `npm run dev:phone` | Same, but also reachable from other devices on your Wi-Fi              |
| `npm test`          | Runs the tests (engine, bot, analysis, profile, import, server, clock) |
| `npm run build`     | Builds the app into `dist/`                                            |
| `npm start`         | Serves the built app and the API from one server on :8787              |

## How it works

```
Browser                                            Your computer
┌──────────────────────────────────────────┐      ┌───────────────────────────────┐
│ Board (cm-chessboard) + rules (chess.js) │      │ server/index.js (Express)     │
│ Stockfish 19 lite in a Web Worker        │ ───▶ │  • saves games in data/       │
│  • the bot's moves                       │ /api │  • fetches chess.com games    │
│  • post-game analysis                    │      │  • calls Claude for reviews   │
└──────────────────────────────────────────┘      └───────────────────────────────┘
```

- **Stockfish runs in your browser.** A Web Worker is a background thread, so the engine thinks without freezing the page. The page talks to the engine in **UCI**, the plain-text protocol every chess engine speaks (`position …`, `go depth 10`, `bestmove e2e4`). See `src/engine/uci.js`.
- **How the bot picks a move** (`src/bot/bot.js`). It asks Stockfish for its top 8 moves (**MultiPV**, short for "multiple principal variations"). Then it picks one at random, weighted toward the better moves. Lower levels search less deeply, spread their picks more, and sometimes play a random move. That's how real low-rated bullet players hang pieces. Level ratings are rough guesses. Auto mode is what really matches the bot to you.
- **Bot think time** imitates a human: fast in the opening and on recaptures, slower in the middlegame, panicking when low on time.
- **Win chance** converts Stockfish's score to a 0–100% chance with the same formula Lichess uses. A **blunder** drops your win chance by 30+ points, a mistake by 20+ and an inaccuracy by 10+. A **gift** is an opponent move that hands you 30+ points. You **gave it back** if your next move drops 20+.
- **The profile** (`src/profile/profile.js`) is rebuilt from all your analyzed bullet and blitz games. Each weakness gets a score from 0 to 1, but only after enough games. The worst one becomes the training focus, unless you pick one yourself.
- **The coach** (`server/coach.js`) sends Claude only the chess facts: moves, engine lines, win chances and clock times. Claude must answer through a fixed review format (a "tool" with a JSON schema), so the app always gets a headline, key moments, a clock note and one practice tip. Claude is told to use only the engine lines it's given, because language models are bad at calculating chess themselves.

### Game records

Each game is one JSON file in `data/games/` (ignored by git):

```js
{
  id, source: 'app' | 'chesscom', date, playerColor: 'w' | 'b', base, inc, speed,
  result: 'win' | 'loss' | 'draw', termination: 'checkmate' | 'time' | 'resign' | …,
  opponent: { name, rating?, level? }, botLevel?, focus?,
  moves: [{ uci, san, by: 'player' | 'opp', clockMs, spentMs?, kind?, premove? }],
  analysis?: { evals, best, perMove, moments, summary },   // added after Stockfish runs
  coach?: { headline, moments, clock, practice }          // added after the coach runs
}
```

## Project layout

```
index.html, src/main.js        app shell, state, analysis queue
src/views/                     Play, Review and You screens
src/play/                      game controller (input, premoves, bot turns) and the clock
src/bot/bot.js                 level settings, move choice, gifts, think time
src/analysis/analyze.js        Stockfish on every position, then the stats
src/profile/profile.js         weaknesses, strengths, training focus, opening plan, auto level
src/import/pgn.js              chess.com PGN → game records
src/engine/                    UCI client and the Web Worker engine
server/                        Express API, JSON storage, Claude coach
test/                          node:test tests (they run the same WASM engine in Node)
```

## Ideas for next versions

- Puzzles from your own mistakes: replay positions where you blundered or missed a gift, against the clock.
- Conversion drills: start from your own won positions with a few seconds on the clock.
- Sounds, a low-time warning, and an option to choose the promotion piece (it always promotes to a queen now).
- Track progress over time: blunder rate under 10 seconds, conversion rate, rating.

## License

GPL-3.0-or-later, because the app ships the Stockfish engine (GPL-3.0). The board graphics are from cm-chessboard (MIT, Wikimedia pieces CC BY-SA 3.0).
