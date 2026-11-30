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
- **Coach, four ways:**
  - **Quick review (free, always on):** plain-English notes built straight from Stockfish's findings, such as hanging pieces, forks, missed mates and missed gifts, plus clock notes.
  - **Copy for Claude (free with a Claude plan):** copies the game's engine facts and coaching instructions, ready to paste into a Claude chat.
  - **Gemini (free tier):** one-click AI review with a free Google AI Studio key.
  - **Claude (paid per use):** one-click AI review with an Anthropic API key.
- **Real chess rules.** En passant, choosing your promotion piece (or "always queen" for speed), castling by moving the king two squares or onto its rook, and no moving into check. Stalemate, threefold repetition, the 50-move rule and insufficient material are automatic draws, as on chess.com and lichess. Running out of time is a draw if your opponent couldn't possibly checkmate you.
- **Sounds** for moves, captures, castling, checks, promotions, low time and game end. You can switch them off.
- **Import** your chess.com bullet games to give the bot a head start.

## Open it

**https://wantedwheat.github.io/chess-partner/**

It runs entirely in your browser, so there's nothing to install. To put it on your home screen like a normal app:

- **iPhone or iPad (Safari):** tap Share, then **Add to Home Screen**.
- **Android (Chrome):** tap ⋮, then **Install app** (or **Add to Home screen**).
- **Computer (Chrome or Edge):** click the install icon at the right end of the address bar, or use **Install the app** on the You tab.

After the first visit it works offline too. The engine runs on your device, so you can play and review with no connection. Importing games and AI reviews need internet.

**Your data stays on your device.** Games and settings are saved in this browser (in IndexedDB, a database every browser has built in). They don't sync between your phone and your laptop. To move them, use **Download a backup** on the You tab on one device and **Restore a backup** on the other.

**AI reviews are optional.** The quick review and Copy for Claude need no key. For one-click AI reviews you need a key from one of these:

- **Gemini:** has a free tier. Create a key at [aistudio.google.com](https://aistudio.google.com/apikey). On the free tier, Google may use your requests to improve its products, and there's a daily cap.
- **Claude:** billed per use, separately from a Claude subscription, about a cent per review. Create a key at [console.anthropic.com](https://console.anthropic.com/settings/keys).

An API key is a password that lets software call the AI service. Put it on your **coach server** (below) so it never sits on your phone or laptop. Or, as a quick fallback, save it in the browser on the You tab, but not on a computer you share or borrow.

## Coach server (your keys in one safe place)

The coach server is a small function in `functions/` that holds your AI keys and asks Gemini or Claude for reviews on the app's behalf. Every device just needs its address and an **access code** you choose. It runs free on Cloudflare Workers.

**One-time setup (about 10 minutes):**

1. **Create a free Cloudflare account** at [dash.cloudflare.com](https://dash.cloudflare.com/sign-up). Open **Workers & Pages** once, so Cloudflare gives you a `workers.dev` address.
2. **Create an API token** so GitHub can deploy for you. Go to **My Profile → API Tokens → Create Token** and use the **Edit Cloudflare Workers** template. Copy the token. Also copy your **Account ID**, which is shown on the Workers & Pages page.
3. **Add both to GitHub.** In this repo, go to **Settings → Secrets and variables → Actions → New repository secret** and add `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`.
4. **Deploy.** Go to **Actions → Deploy coach function → Run workflow**. After that it redeploys by itself whenever the function changes on `main`. The run's log shows your address, something like `https://chess-partner-coach.<you>.workers.dev`.
5. **Add your secrets to the function.** In Cloudflare, go to **Workers & Pages → chess-partner-coach → Settings → Variables and Secrets** and add these as **Secret**:
   - `ACCESS_CODE`: a long passphrase only you know.
   - `GEMINI_API_KEY`, `ANTHROPIC_API_KEY`, or both.
6. **Connect the app.** On the You tab, under **Your coach server**, paste the address and your access code, then tap **Connect**. Do this once on each device.

**Keep it safe:** treat the access code like a password, since anyone with it can use your AI keys through the function. If it ever leaks, change `ACCESS_CODE` in Cloudflare. If you use Claude, consider a monthly spend limit in the Anthropic Console. Gemini's free tier simply stops at its daily cap.

**Moving to your own server later:** the function is plain standard JavaScript (`Request` in, `Response` out). The same code runs anywhere Node runs:

```bash
ACCESS_CODE=… GEMINI_API_KEY=… HOST=0.0.0.0 npm run coach:node
```

Point the app at that server's address, and add the app's site to `ALLOWED_ORIGINS`. That's the whole move. Saving games on the server and syncing between devices would be the next step after that.

## Develop

You need [Node.js](https://nodejs.org) 20 or newer, or a GitHub Codespace (Code → Codespaces → Create), which sets everything up by itself.

```bash
npm install     # also copies the engine and board graphics into public/vendor/
npm run dev     # then open http://localhost:5173
```

| Command             | What it does                                                           |
| ------------------- | ---------------------------------------------------------------------- |
| `npm run dev`       | Runs the app locally with live reload                                  |
| `npm run dev:phone` | Same, but also reachable from your phone on the same Wi-Fi             |
| `npm test`          | Runs the tests (engine, bot, analysis, profile, rules, coach, storage) |
| `npm run build`     | Builds the app into `dist/`                                            |
| `npm run preview`   | Serves the built app locally                                           |

**Publishing is automatic.** Every merge into `main` runs `.github/workflows/deploy.yml`: GitHub Actions installs, runs the tests, builds, and publishes to GitHub Pages. If the tests fail, nothing is published. Pull requests run the tests too. One-time setup: repo **Settings → Pages → Build and deployment → Source: GitHub Actions**.

## How it works

```
Your browser (all of the app)                         Called directly, only when needed
┌───────────────────────────────────────────┐
│ Board (cm-chessboard) + rules (chess.js)  │ ───▶  api.chess.com (import your games)
│ Stockfish 19 lite in a Web Worker         │ ───▶  Gemini / Claude (AI reviews, your key)
│ Games in IndexedDB, settings in storage   │
│ Service worker: offline + installable     │
└───────────────────────────────────────────┘
```

- **Stockfish runs in your browser.** A Web Worker is a background thread, so the engine thinks without freezing the page. The page talks to the engine in **UCI**, the plain-text protocol every chess engine speaks (`position …`, `go depth 10`, `bestmove e2e4`). See `src/engine/uci.js`.
- **How the bot picks a move** (`src/bot/bot.js`). It asks Stockfish for its top 8 moves (**MultiPV**, short for "multiple principal variations"). Then it picks one at random, weighted toward the better moves. Lower levels search less deeply, spread their picks more, and sometimes play a random move. That's how real low-rated bullet players hang pieces. Level ratings are rough guesses. Auto mode is what really matches the bot to you.
- **Bot think time** imitates a human: fast in the opening and on recaptures, slower in the middlegame, panicking when low on time.
- **Win chance** converts Stockfish's score to a 0–100% chance with the same formula Lichess uses. A **blunder** drops your win chance by 30+ points, a mistake by 20+ and an inaccuracy by 10+. A **gift** is an opponent move that hands you 30+ points. You **gave it back** if your next move drops 20+.
- **The profile** (`src/profile/profile.js`) is rebuilt from all your analyzed bullet and blitz games. Each weakness gets a score from 0 to 1, but only after enough games. The worst one becomes the training focus, unless you pick one yourself.
- **The quick review** (`src/coach/explain.js`) needs no AI. It replays the engine's lines with chess.js and recognises a few patterns: the reply captures a piece you left loose (and isn't just a trade), a check that also attacks a piece (a fork), a forced mate, and a capture you missed.
- **The AI coaches** (`src/coach/providers.js`) are called straight from the browser with your own key. Anthropic requires the `anthropic-dangerous-direct-browser-access` header for that. The name is a warning that the key is visible in the browser, which is fine when it's your own key on your own device. The coaches get only the chess facts: moves, engine lines, win chances and clock times. They must answer in a fixed JSON format (`REVIEW_SCHEMA` in `src/coach/prompt.js`), so the app always gets a headline, key moments, a clock note and one practice tip. They're told to use only the engine lines given, because language models are bad at calculating chess themselves. Copy for Claude builds the same prompt as plain text.

### Game records

Each game is one record in the browser's IndexedDB (and in backup files):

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
src/coach/                     free quick review (explain.js) and the shared AI prompt (prompt.js)
src/ui/sound.js                move sounds, generated with the Web Audio API (no sound files)
src/engine/                    UCI client and the Web Worker engine
src/store/, src/api.js         browser storage, backups, chess.com download, coach calls
src/coach/providers.js         Gemini and Claude calls (used by the browser and the coach server)
src/coach/remote.js            the app's client for the coach server
functions/                     the coach server: handler.js, worker.js (Cloudflare), node-server.js (Node)
wrangler.toml                  Cloudflare Workers settings; .github/workflows/coach.yml deploys it
public/sw.js, manifest         offline support and "install as an app"
.github/workflows/deploy.yml   test, build and publish to GitHub Pages
test/                          node:test tests (they run the same WASM engine in Node)
```

## Ideas for next versions

- Puzzles from your own mistakes: replay positions where you blundered or missed a gift, against the clock.
- Conversion drills: start from your own won positions with a few seconds on the clock.
- Track progress over time: blunder rate under 10 seconds, conversion rate, rating.

## License

GPL-3.0-or-later, because the app ships the Stockfish engine (GPL-3.0). The board graphics are from cm-chessboard (MIT, Wikimedia pieces CC BY-SA 3.0).
