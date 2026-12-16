import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";

let serverProcess;
let baseUrl;
let temporaryDirectory;
let databasePath;

async function unusedPort() {
  const listener = createServer();
  listener.listen(0, "127.0.0.1");
  await once(listener, "listening");
  const { port } = listener.address();
  await new Promise((resolve, reject) => listener.close((error) => error ? reject(error) : resolve()));
  return port;
}

async function waitForServer() {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    try {
      const response = await fetch(`${baseUrl}/api/leaderboard`);
      if (response.ok) return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  throw new Error("The test server did not start.");
}

async function startServer(port) {
  serverProcess = spawn(process.execPath, ["--experimental-sqlite", "server.js"], {
    cwd: new URL(".", import.meta.url),
    env: { ...process.env, HOST: "127.0.0.1", PORT: String(port), CHAOS_DB_PATH: databasePath },
    stdio: "ignore",
  });
  await waitForServer();
}

async function stopServer() {
  if (!serverProcess) return;
  const child = serverProcess;
  serverProcess = null;
  child.kill();
  await once(child, "exit");
}

async function request(path, { method = "GET", token, body } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}

async function createAccount(username) {
  const { status, body } = await request("/api/register", {
    method: "POST",
    body: { username, password: "a secure test password" },
  });
  assert.equal(status, 201);
  return body;
}

before(async () => {
  temporaryDirectory = mkdtempSync(join(tmpdir(), "chaos-chess-test-"));
  const port = await unusedPort();
  baseUrl = `http://127.0.0.1:${port}`;
  databasePath = join(temporaryDirectory, "test.sqlite");
  await startServer(port);
});

after(async () => {
  await stopServer();
  if (temporaryDirectory) rmSync(temporaryDirectory, { recursive: true, force: true });
});

test("accounts are stored, passwords are not returned, and login is case-insensitive", async () => {
  const username = `Tester_${Date.now().toString().slice(-7)}`;
  const registration = await createAccount(username);
  assert.equal(registration.user.username, username);
  assert.equal(Object.hasOwn(registration.user, "password_hash"), false);

  const duplicate = await request("/api/register", {
    method: "POST",
    body: { username: username.toLowerCase(), password: "another secure password" },
  });
  assert.equal(duplicate.status, 409);

  const login = await request("/api/login", {
    method: "POST",
    body: { username: username.toLowerCase(), password: "a secure test password" },
  });
  assert.equal(login.status, 200);
  assert.equal(login.body.user.username, username);
});

test("account sessions survive server restarts and can be signed out", async () => {
  const account = await createAccount(`Restart_${Date.now().toString().slice(-5)}`);
  const port = Number(new URL(baseUrl).port);
  await stopServer();
  await startServer(port);

  const restoredSession = await request("/api/me", { token: account.token });
  assert.equal(restoredSession.status, 200);
  assert.equal(restoredSession.body.user.username, account.user.username);

  const logout = await request("/api/logout", { method: "POST", token: account.token });
  assert.equal(logout.status, 200);
  const expiredSession = await request("/api/me", { token: account.token });
  assert.equal(expiredSession.status, 401);
});

test("online matches require accounts, alternate legal moves, and update the leaderboard", async () => {
  const alice = await createAccount(`Alice_${Date.now().toString().slice(-5)}`);
  const bob = await createAccount(`Bobby_${Date.now().toString().slice(-5)}`);

  const unauthenticated = await request("/api/matches", { method: "POST", body: { action: "quick-match" } });
  assert.equal(unauthenticated.status, 401);

  const waiting = await request("/api/matches", {
    method: "POST",
    token: alice.token,
    body: { action: "quick-match", mode: "online", color: "white" },
  });
  assert.equal(waiting.body.match.status, "waiting");
  assert.equal(waiting.body.match.color, "white");

  const paired = await request("/api/matches", {
    method: "POST",
    token: bob.token,
    body: { action: "quick-match", mode: "online", color: "black" },
  });
  assert.equal(paired.body.match.id, waiting.body.match.id);
  assert.equal(paired.body.match.status, "active");
  assert.equal(paired.body.match.color, "black");

  const gameId = waiting.body.match.id;
  const moves = [["f2", "f3"], ["e7", "e5"], ["g2", "g4"], ["d8", "h4"]];
  const index = (square) => (8 - Number(square[1])) * 8 + "abcdefgh".indexOf(square[0]);
  for (let turn = 0; turn < moves.length; turn += 1) {
    const [from, to] = moves[turn];
    const result = await request(`/api/matches/${gameId}/move`, {
      method: "POST",
      token: turn % 2 === 0 ? alice.token : bob.token,
      body: { from: index(from), to: index(to) },
    });
    assert.equal(result.status, 200);
  }

  const finalState = await request(`/api/matches/${gameId}`, { token: alice.token });
  assert.equal(finalState.body.match.status, "finished");
  assert.equal(finalState.body.match.winner, "black");
  const leaderboard = await request("/api/leaderboard");
  assert.equal(leaderboard.body.leaders[0].username, bob.user.username);
  assert.ok(leaderboard.body.leaders[0].rating > 1200);
});

test("local Wi-Fi rooms allow guest players without an online account", async () => {
  const host = await request("/api/guest", { method: "POST", body: {} });
  const joiner = await request("/api/guest", { method: "POST", body: {} });
  const room = await request("/api/matches", {
    method: "POST",
    token: host.body.token,
    body: { action: "create", mode: "local", color: "black" },
  });
  assert.equal(room.status, 200);
  assert.equal(room.body.match.status, "waiting");
  assert.equal(room.body.match.color, "black");

  const joined = await request("/api/matches", {
    method: "POST",
    token: joiner.body.token,
    body: { action: "join", mode: "local", code: room.body.match.code, color: "white" },
  });
  assert.equal(joined.body.match.status, "active");
  assert.equal(joined.body.match.color, "white");
});

test("room color preference is validated and incompatible players cannot join", async () => {
  const host = await createAccount(`Color_${Date.now().toString().slice(-5)}`);
  const joiner = await createAccount(`Side_${Date.now().toString().slice(-5)}`);
  const room = await request("/api/matches", {
    method: "POST",
    token: host.token,
    body: { action: "create", mode: "online", color: "black" },
  });
  assert.equal(room.body.match.color, "black");

  const incompatible = await request("/api/matches", {
    method: "POST",
    token: joiner.token,
    body: { action: "join", mode: "online", code: room.body.match.code, color: "black" },
  });
  assert.equal(incompatible.status, 409);

  const invalidPreference = await request("/api/matches", {
    method: "POST",
    token: joiner.token,
    body: { action: "quick-match", mode: "online", color: "green" },
  });
  assert.equal(invalidPreference.status, 400);
});
