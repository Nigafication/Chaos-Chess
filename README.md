# CHAOS CHESS

A cinematic chess club with a real Stockfish 19 computer opponent, a mouse/touch-rotatable 3D WebGL board, local pass-and-play, Wi-Fi rooms, and rated online matches. Accounts, game rooms, ratings, and leaderboards are stored in SQLite on the game server.

## Run on your computer

Install Node.js 22.13 or newer, then:

```sh
npm start
```

Open [http://localhost:4173](http://localhost:4173). The SQLite database is created automatically at `data/chaos-chess.sqlite`. To use another database file, set `CHAOS_DB_PATH`.

Run the chess rules and server tests with:

```sh
npm test
```

## Game modes

- **Play with bot:** Stockfish 19 searches legal moves in a background WebAssembly worker. Hard, Very hard, Extreme, Grandmaster, and Impossible progressively raise Stockfish's playing strength and think time.
- **Play online:** create an account or sign in, then find an opponent or join a room code. Completed online games update the local Elo-style leaderboard.
- **Play local:** pass one device between players, or create/join a room over Wi-Fi. Bluetooth isn't supported by this browser implementation.
- **Choose your color:** select White, Black, or Random before starting bot, local, or online games. The board turns to your side, and online matchmaking respects your requested color.
- **3D board:** use the 2D/3D control to switch boards. Drag to rotate and scroll to zoom; use arrow keys and Enter when the 3D board has keyboard focus.
- **Review moves:** click any move in the log to see that position. Use the arrow buttons to step through the game and **Back to live** to return and keep playing.
- **Settings:** change the board view, reduce motion, and toggle move sounds.

## Wi-Fi play

On the host computer, start the server on the local network:

```sh
HOST=0.0.0.0 npm start
```

Find that computer's local IP address and open `http://<computer-ip>:4173` on the other device. Both devices must be on the same Wi-Fi network; allow Node.js through the host computer's firewall if asked.

## Public online deployment

The same server provides account registration, sign-in, matchmaking, legal-move validation, ratings, and leaderboards. To make matches reachable over the public internet, deploy the Node.js server on a publicly reachable host and put it behind HTTPS. Point players to that server's URL. Keep the SQLite file on persistent storage and set `CHAOS_DB_PATH` to its path. When behind a trusted reverse proxy, set `TRUST_PROXY=1` so the login rate limit can use the forwarded client IP. Localhost alone is only reachable from the computer running the server.

Passwords are stored as salted scrypt hashes, not plaintext. Random session tokens are stored as SHA-256 hashes in SQLite and expire after 24 hours, so signing in persists across server restarts.

## Stockfish license and source

The browser engine is Stockfish 19's single-threaded, lite neural-network WASM build from [stockfish.js v19.0.2](https://github.com/nmrugg/stockfish.js/tree/v19.0.2), based on the [official Stockfish source](https://github.com/official-stockfish/Stockfish/tree/sf_19). The upstream GPLv3 license is included in `engine/LICENSE`; the corresponding engine source is available in the linked upstream repositories. The 1.8 MB engine runs locally in the browser and does not send game positions to a third party.
