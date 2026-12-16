# CHAOS CHESS

A cinematic chess club with a search-based computer opponent, local pass-and-play, Wi-Fi rooms, and rated online matches. The web app has no third-party runtime dependencies. Accounts, game rooms, ratings, and leaderboards are stored in SQLite on the game server.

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

- **Play with bot:** choose Hard, Very hard, Extreme, Grandmaster, or Impossible. The bot searches legal moves with alpha-beta pruning, a position evaluation, and a larger search budget at higher difficulties.
- **Play online:** create an account or sign in, then find an opponent or join a room code. Completed online games update the local Elo-style leaderboard.
- **Play local:** pass one device between players, or create/join a room over Wi-Fi. Bluetooth isn't supported by this browser implementation.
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
