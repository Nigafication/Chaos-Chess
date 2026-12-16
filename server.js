import { createReadStream, mkdirSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { dirname, extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { ChessGame } from "./chess.js";

const root = resolve(fileURLToPath(new URL(".", import.meta.url)));
const databasePath = resolve(process.env.CHAOS_DB_PATH ?? `${root}/data/chaos-chess.sqlite`);
mkdirSync(dirname(databasePath), { recursive: true });
const database = new DatabaseSync(databasePath);
database.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY,
    username TEXT NOT NULL,
    username_key TEXT NOT NULL UNIQUE,
    password_salt TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    rating INTEGER NOT NULL DEFAULT 1200,
    wins INTEGER NOT NULL DEFAULT 0,
    losses INTEGER NOT NULL DEFAULT 0,
    draws INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS auth_sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS matches (
    id TEXT PRIMARY KEY,
    code TEXT NOT NULL UNIQUE,
    mode TEXT NOT NULL CHECK (mode IN ('online', 'local')),
    status TEXT NOT NULL CHECK (status IN ('waiting', 'active', 'finished')),
    white_user_id INTEGER REFERENCES users(id),
    black_user_id INTEGER REFERENCES users(id),
    white_name TEXT NOT NULL,
    black_name TEXT,
    state TEXT NOT NULL,
    winner TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE INDEX IF NOT EXISTS matches_waiting ON matches (mode, status, created_at);
`);
database.prepare("DELETE FROM auth_sessions WHERE expires_at <= ?").run(Date.now());

const sessions = new Map();
const authAttempts = new Map();
const MIME_TYPES = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".wasm": "application/wasm",
};
const VALID_USERNAME = /^[a-zA-Z0-9_]{3,24}$/;
const PASSWORD_BYTES = 64;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function publicUser(user) {
  return { username: user.username, rating: user.rating, wins: user.wins, losses: user.losses, draws: user.draws };
}

function requireSession(request, { accountRequired = false } = {}) {
  const token = request.headers.authorization?.replace(/^Bearer\s+/i, "");
  let session = token && sessions.get(token);
  const tokenHash = token ? createHash("sha256").update(token).digest("hex") : null;
  if (!session && tokenHash) {
    const saved = database.prepare(`
      SELECT users.id AS userId, users.username AS username, auth_sessions.expires_at AS expiresAt
      FROM auth_sessions JOIN users ON users.id = auth_sessions.user_id
      WHERE auth_sessions.token_hash = ?
    `).get(tokenHash);
    if (saved) session = { userId: saved.userId, username: saved.username, expiresAt: saved.expiresAt };
  }
  if (!session || session.expiresAt <= Date.now()) {
    if (token) sessions.delete(token);
    if (tokenHash) database.prepare("DELETE FROM auth_sessions WHERE token_hash = ?").run(tokenHash);
    throw new HttpError(401, "Please sign in to continue.");
  }
  if (accountRequired && !session.userId) throw new HttpError(401, "An account is required for online play.");
  return session;
}

function issueSession(userId, username) {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = Date.now() + 24 * 60 * 60 * 1000;
  database.prepare("INSERT INTO auth_sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)")
    .run(createHash("sha256").update(token).digest("hex"), userId, expiresAt);
  sessions.set(token, { userId, username, expiresAt });
  return token;
}

function clientAddress(request) {
  const forwarded = process.env.TRUST_PROXY === "1" ? request.headers["x-forwarded-for"] : null;
  const proxiedAddress = typeof forwarded === "string" ? forwarded.split(",")[0].trim() : "";
  return proxiedAddress || request.socket.remoteAddress || "unknown";
}

function checkAuthLimit(request) {
  const key = clientAddress(request);
  const now = Date.now();
  const attempts = (authAttempts.get(key) ?? []).filter((time) => now - time < 15 * 60 * 1000);
  if (attempts.length >= 10) {
    authAttempts.set(key, attempts);
    throw new HttpError(429, "Too many account attempts. Try again in 15 minutes.");
  }
  return () => {
    attempts.push(now);
    authAttempts.set(key, attempts);
  };
}

async function readJson(request) {
  let body = "";
  for await (const chunk of request) {
    body += chunk;
    if (body.length > 16_384) throw new HttpError(413, "Request is too large.");
  }
  try {
    return JSON.parse(body || "{}");
  } catch {
    throw new HttpError(400, "Invalid JSON request.");
  }
}

function sendJson(response, status, body) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  response.end(JSON.stringify(body));
}

function serializeGame(game) {
  return JSON.stringify({
    board: game.board,
    turn: game.turn,
    castling: game.castling,
    enPassant: game.enPassant,
    history: game.history,
    lastMove: game.lastMove,
  });
}

function restoreGame(state) {
  const game = new ChessGame();
  const saved = JSON.parse(state);
  game.board = saved.board;
  game.turn = saved.turn;
  game.castling = saved.castling;
  game.enPassant = saved.enPassant;
  game.history = saved.history;
  game.lastMove = saved.lastMove;
  return game;
}

function matchPayload(match, session) {
  const isBlack = (match.black_user_id !== null && session.userId === match.black_user_id) ||
    (match.black_name !== null && session.username === match.black_name);
  return {
    id: match.id,
    code: match.code,
    mode: match.mode,
    status: match.status,
    color: isBlack ? "black" : "white",
    white: match.white_name,
    black: match.black_name,
    state: JSON.parse(match.state),
    winner: match.winner,
  };
}

function preferredColor(value) {
  if (value === undefined) return "white";
  if (value !== "white" && value !== "black" && value !== "random") {
    throw new HttpError(400, "Choose white, black, or random.");
  }
  return value;
}

function chooseColor(preference) {
  return preference === "random" ? (randomBytes(1)[0] < 128 ? "white" : "black") : preference;
}

function createMatch(mode, session, preference) {
  const id = randomBytes(16).toString("hex");
  let code;
  do {
    code = randomBytes(3).toString("hex").toUpperCase();
  } while (database.prepare("SELECT 1 FROM matches WHERE code = ? AND status != 'finished'").get(code));
  const game = new ChessGame();
  const color = chooseColor(preference);
  const whiteUserId = color === "white" ? session.userId : null;
  const whiteName = color === "white" ? session.username : "Waiting for opponent";
  const blackUserId = color === "black" ? session.userId : null;
  const blackName = color === "black" ? session.username : null;
  database.prepare(`
    INSERT INTO matches (id, code, mode, status, white_user_id, white_name, black_user_id, black_name, state)
    VALUES (?, ?, ?, 'waiting', ?, ?, ?, ?, ?)
  `).run(id, code, mode, whiteUserId ?? null, whiteName, blackUserId ?? null, blackName, serializeGame(game));
  return database.prepare("SELECT * FROM matches WHERE id = ?").get(id);
}

function joinMatch(match, session, preference) {
  const hostColor = match.white_name === "Waiting for opponent" ? "black" : "white";
  const joiningColor = hostColor === "white" ? "black" : "white";
  if (preference !== "random" && preference !== joiningColor) {
    throw new HttpError(409, `This room is reserved for a ${joiningColor} player.`);
  }
  let result;
  if (joiningColor === "white") {
    result = database.prepare(`
      UPDATE matches SET white_user_id = ?, white_name = ?, status = 'active'
      WHERE id = ? AND status = 'waiting' AND white_name = 'Waiting for opponent'
    `).run(session.userId ?? null, session.username, match.id);
  } else {
    result = database.prepare(`
      UPDATE matches SET black_user_id = ?, black_name = ?, status = 'active'
      WHERE id = ? AND status = 'waiting' AND black_name IS NULL
    `).run(session.userId ?? null, session.username, match.id);
  }
  if (result.changes !== 1) throw new HttpError(409, "That room has already been filled.");
  return database.prepare("SELECT * FROM matches WHERE id = ?").get(match.id);
}

function updateRatings(match, result) {
  if (match.mode !== "online" || !match.white_user_id || !match.black_user_id) return;
  const white = database.prepare("SELECT rating FROM users WHERE id = ?").get(match.white_user_id);
  const black = database.prepare("SELECT rating FROM users WHERE id = ?").get(match.black_user_id);
  if (!white || !black) return;
  const expectedWhite = 1 / (1 + 10 ** ((black.rating - white.rating) / 400));
  const scoreWhite = result === "white" ? 1 : result === "draw" ? 0.5 : 0;
  const delta = Math.round(24 * (scoreWhite - expectedWhite));
  const updateWhite = database.prepare("UPDATE users SET rating = rating + ?, wins = wins + ?, losses = losses + ?, draws = draws + ? WHERE id = ?");
  const updateBlack = database.prepare("UPDATE users SET rating = rating - ?, wins = wins + ?, losses = losses + ?, draws = draws + ? WHERE id = ?");
  updateWhite.run(delta, result === "white" ? 1 : 0, result === "black" ? 1 : 0, result === "draw" ? 1 : 0, match.white_user_id);
  updateBlack.run(delta, result === "black" ? 1 : 0, result === "white" ? 1 : 0, result === "draw" ? 1 : 0, match.black_user_id);
}

async function handleApi(request, response, url) {
  if (url.pathname === "/api/register" && request.method === "POST") {
    const recordFailure = checkAuthLimit(request);
    const { username, password } = await readJson(request);
    const cleanName = typeof username === "string" ? username.trim() : "";
    if (!VALID_USERNAME.test(cleanName)) throw new HttpError(400, "Use a 3–24 character username with letters, numbers, or underscores.");
    if (typeof password !== "string" || password.length < 8 || password.length > 128) {
      throw new HttpError(400, "Password must be 8–128 characters.");
    }
    const salt = randomBytes(16).toString("hex");
    const hash = scryptSync(password, salt, PASSWORD_BYTES).toString("hex");
    try {
      const result = database.prepare("INSERT INTO users (username, username_key, password_salt, password_hash) VALUES (?, ?, ?, ?)")
        .run(cleanName, cleanName.toLowerCase(), salt, hash);
      const user = database.prepare("SELECT * FROM users WHERE id = ?").get(Number(result.lastInsertRowid));
      const token = issueSession(user.id, user.username);
      authAttempts.delete(clientAddress(request));
      sendJson(response, 201, { token, user: publicUser(user) });
      return;
    } catch (error) {
      if (error.code === "ERR_SQLITE_CONSTRAINT_UNIQUE" || error.message.includes("UNIQUE constraint failed: users.username_key")) {
        recordFailure();
        throw new HttpError(409, "That username is already taken.");
      }
      throw error;
    }
  }

  if (url.pathname === "/api/login" && request.method === "POST") {
    const recordFailure = checkAuthLimit(request);
    const { username, password } = await readJson(request);
    const cleanName = typeof username === "string" ? username.trim() : "";
    const user = database.prepare("SELECT * FROM users WHERE username_key = ?").get(cleanName.toLowerCase());
    const salt = user?.password_salt ?? "chaos-chess-invalid-account";
    const expected = user ? Buffer.from(user.password_hash, "hex") : Buffer.alloc(PASSWORD_BYTES);
    const actual = scryptSync(typeof password === "string" ? password.slice(0, 128) : "", salt, PASSWORD_BYTES);
    if (!user || !timingSafeEqual(expected, actual)) {
      recordFailure();
      throw new HttpError(401, "Username or password is incorrect.");
    }
    authAttempts.delete(clientAddress(request));
    sendJson(response, 200, { token: issueSession(user.id, user.username), user: publicUser(user) });
    return;
  }

  if (url.pathname === "/api/guest" && request.method === "POST") {
    const token = randomBytes(24).toString("base64url");
    sessions.set(token, { userId: null, username: `Guest-${randomBytes(2).toString("hex").toUpperCase()}`, expiresAt: Date.now() + 24 * 60 * 60 * 1000 });
    sendJson(response, 201, { token });
    return;
  }

  if (url.pathname === "/api/logout" && request.method === "POST") {
    const token = request.headers.authorization?.replace(/^Bearer\s+/i, "");
    if (token) {
      sessions.delete(token);
      database.prepare("DELETE FROM auth_sessions WHERE token_hash = ?")
        .run(createHash("sha256").update(token).digest("hex"));
    }
    sendJson(response, 200, { ok: true });
    return;
  }

  if (url.pathname === "/api/me" && request.method === "GET") {
    const session = requireSession(request, { accountRequired: true });
    const user = database.prepare("SELECT * FROM users WHERE id = ?").get(session.userId);
    if (!user) throw new HttpError(401, "Your session has expired.");
    sendJson(response, 200, { user: publicUser(user) });
    return;
  }

  if (url.pathname === "/api/leaderboard" && request.method === "GET") {
    const leaders = database.prepare(`
      SELECT username, rating, wins, losses, draws FROM users
      ORDER BY rating DESC, wins DESC, username_key ASC LIMIT 50
    `).all();
    sendJson(response, 200, { leaders });
    return;
  }

  if (url.pathname === "/api/matches" && request.method === "POST") {
    const input = await readJson(request);
    const mode = input.mode === "local" ? "local" : "online";
    const session = requireSession(request, { accountRequired: mode === "online" });
    const colorPreference = preferredColor(input.color);
    let match;
    if (input.action === "create") {
      match = createMatch(mode, session, colorPreference);
    } else if (input.action === "quick-match" && mode === "online") {
      const waitingMatches = database.prepare(`
        SELECT * FROM matches WHERE mode = 'online' AND status = 'waiting'
        ORDER BY created_at ASC
      `).all();
      match = waitingMatches.find((candidate) => {
        const samePlayer = candidate.white_user_id === session.userId || candidate.black_user_id === session.userId;
        const hostColor = candidate.white_name === "Waiting for opponent" ? "black" : "white";
        const acceptsColor = colorPreference === "random" || colorPreference !== hostColor;
        return !samePlayer && acceptsColor;
      });
      if (match) {
        match = joinMatch(match, session, colorPreference);
      } else {
        match = createMatch("online", session, colorPreference);
      }
    } else if (input.action === "join") {
      const code = typeof input.code === "string" ? input.code.trim().toUpperCase() : "";
      match = database.prepare("SELECT * FROM matches WHERE code = ? AND mode = ? AND status = 'waiting'").get(code, mode);
      if (!match) throw new HttpError(404, "That room is not waiting for a player.");
      if ((match.white_user_id !== null && match.white_user_id === session.userId) ||
          (match.black_user_id !== null && match.black_user_id === session.userId) ||
          match.white_name === session.username ||
          match.black_name === session.username) {
        throw new HttpError(409, "Join from a different account or device.");
      }
      match = joinMatch(match, session, colorPreference);
    } else {
      throw new HttpError(400, "Choose create, join, or quick-match.");
    }
    sendJson(response, 200, { match: matchPayload(match, session) });
    return;
  }

  const matchRoute = url.pathname.match(/^\/api\/matches\/([a-f0-9]+)(?:\/move)?$/);
  if (matchRoute) {
    const matchId = matchRoute[1];
    const match = database.prepare("SELECT * FROM matches WHERE id = ?").get(matchId);
    if (!match) throw new HttpError(404, "Match not found.");
    const session = requireSession(request, { accountRequired: match.mode === "online" });
    const isWhite = match.white_user_id !== null
      ? session.userId === match.white_user_id
      : session.username === match.white_name;
    const isBlack = match.black_user_id !== null
      ? session.userId === match.black_user_id
      : session.username === match.black_name;
    if (!isWhite && !isBlack) throw new HttpError(403, "You are not a player in this match.");

    if (request.method === "GET" && !url.pathname.endsWith("/move")) {
      sendJson(response, 200, { match: matchPayload(match, session) });
      return;
    }
    if (request.method === "POST" && url.pathname.endsWith("/move")) {
      if (match.status !== "active") throw new HttpError(409, "This match is not active.");
      const game = restoreGame(match.state);
      if ((game.turn === "white" && !isWhite) || (game.turn === "black" && !isBlack)) {
        throw new HttpError(409, "Wait for your turn.");
      }
      const { from, to, promotion } = await readJson(request);
      if (!Number.isInteger(from) || !Number.isInteger(to) || !game.move(from, to, promotion)) {
        throw new HttpError(400, "That is not a legal move.");
      }
      const status = game.status();
      const winner = status.over ? (status.result === "Draw game" ? "draw" : game.turn === "white" ? "black" : "white") : null;
      const update = database.prepare("UPDATE matches SET state = ?, status = ?, winner = ? WHERE id = ? AND status = 'active'");
      update.run(serializeGame(game), winner ? "finished" : "active", winner, matchId);
      if (winner) updateRatings(match, winner);
      const updatedMatch = database.prepare("SELECT * FROM matches WHERE id = ?").get(matchId);
      sendJson(response, 200, { match: matchPayload(updatedMatch, session) });
      return;
    }
  }

  throw new HttpError(404, "API route not found.");
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url, `http://${request.headers.host ?? "localhost"}`);
  if (url.pathname.startsWith("/api/")) {
    try {
      await handleApi(request, response, url);
    } catch (error) {
      if (error instanceof HttpError) {
        sendJson(response, error.status, { error: error.message });
      } else {
        console.error("API request failed:", error);
        sendJson(response, 500, { error: "The server could not complete that request." });
      }
    }
    return;
  }

  let pathname;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    response.writeHead(400).end("Bad request");
    return;
  }
  const requestedPath = pathname === "/" ? "/index.html" : pathname;
  const filePath = resolve(root, `.${requestedPath}`);
  if (filePath !== root && !filePath.startsWith(`${root}${sep}`)) {
    response.writeHead(403).end("Forbidden");
    return;
  }
  let stats;
  try {
    stats = statSync(filePath);
  } catch {
    response.writeHead(404).end("Not found");
    return;
  }
  if (!stats.isFile()) {
    response.writeHead(404).end("Not found");
    return;
  }
  response.writeHead(200, {
    "Content-Type": MIME_TYPES[extname(filePath)] ?? "application/octet-stream",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "same-origin",
  });
  createReadStream(filePath).pipe(response);
});

const port = Number(process.env.PORT ?? 4173);
const host = process.env.HOST ?? "127.0.0.1";
server.listen(port, host, () => {
  console.log(`CHAOS CHESS is running at http://${host}:${port}`);
  console.log(`Account database: ${databasePath}`);
});
