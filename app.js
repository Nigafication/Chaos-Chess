import { Board3D } from "./board3d.js";
import { ChessGame, PIECE_GLYPHS, squareName } from "./chess.js";
import { gameAtPly } from "./replay.js";
import { STOCKFISH_LEVELS, StockfishEngine } from "./stockfish.js";

const $ = (selector) => document.querySelector(selector);
const intro = $("#intro-screen");
const app = $("#app-shell");
const lobbyPage = $("#lobby-page");
const gamePage = $("#game-page");
const boardElement = $("#board");
const turnLabel = $("#turn-label");
const turnNote = $("#turn-note");
const moveList = $("#move-list");
const moveCount = $("#move-count");
const promotionOverlay = $("#promotion-overlay");
const promotionOptions = $("#promotion-options");
const screens = [...document.querySelectorAll(".menu-screen")];
const boardCanvas = document.createElement("canvas");
boardCanvas.className = "board3d-canvas";
boardCanvas.setAttribute("aria-label", "3D chess board. Drag to rotate. Use arrow keys and Enter to move.");
boardCanvas.setAttribute("role", "application");
$(".board-frame").prepend(boardCanvas);
let board3d = null;
try {
  board3d = new Board3D(boardCanvas, handleSquareClick);
} catch (error) {
  console.error(error);
  $("#view-3d").disabled = true;
  $("#view-3d").title = "3D board requires WebGL support.";
}
let game = new ChessGame();
let selectedSquare = null;
let pendingPromotion = null;
let viewMode = localStorage.getItem("chaos-board-view-v2") === "2d" ? "2d" : "3d";
let accountToken = localStorage.getItem("chaos-account-token");
let guestToken = localStorage.getItem("chaos-guest-token");
let currentUser = null;
let accountIntent = "login";
let currentMatch = null;
let matchPollTimer = null;
let botDifficulty = "hard";
let gameMode = "local-device";
let playerColor = "white";
let botThinking = false;
let movePending = false;
let stockfishEngine = null;
let replayPly = null;
let pendingColorAction = null;

async function apiRequest(path, { method = "GET", body, token = accountToken } = {}) {
  const headers = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error ?? `Request failed (${response.status}).`);
  return result;
}

function showScreen(id) {
  screens.forEach((screen) => screen.classList.toggle("is-hidden", screen.id !== id));
  lobbyPage.classList.remove("is-hidden");
}

function showLobby(screen = "main-menu") {
  stopMatchPolling();
  currentMatch = null;
  gamePage.classList.add("is-hidden");
  lobbyPage.classList.remove("is-hidden");
  showScreen(screen);
  app.classList.remove("is-hidden");
}

function showGame({ mode = "local-device", difficulty = "hard", match = null, token = null, color = "white" } = {}) {
  stopMatchPolling();
  gameMode = mode;
  botDifficulty = difficulty;
  currentMatch = match ? { ...match, token: token ?? accountToken ?? guestToken } : null;
  playerColor = currentMatch?.color ?? color;
  game = match ? restoreGame(match.state) : new ChessGame();
  selectedSquare = null;
  botThinking = false;
  movePending = false;
  replayPly = null;
  intro.classList.add("is-hidden");
  app.classList.remove("is-hidden");
  lobbyPage.classList.add("is-hidden");
  gamePage.classList.remove("is-hidden");
  $("#game-page .game-heading .eyebrow").textContent = mode === "bot"
    ? `SOLO MATCH / ${difficulty.toUpperCase()}`
    : mode === "online" ? "ONLINE MATCH / RATED" : mode === "wifi" ? "LOCAL WI-FI MATCH" : "LOCAL MATCH / CLASSIC";
  $("#board-mode-label").textContent = mode === "online" ? "ONLINE MATCH" : mode === "wifi" ? "WI-FI MATCH" : mode === "bot" ? "VS COMPUTER" : "LOCAL GAME";
  board3d?.setOrientation(playerColor);
  board3d?.setEnabled(viewMode === "3d");
  render();
  if (match) startMatchPolling();
  if (mode === "bot") queueBotMove();
}

function setView(mode) {
  viewMode = mode === "3d" && board3d ? "3d" : "2d";
  gamePage.classList.toggle("using-3d", viewMode === "3d");
  boardElement.classList.toggle("is-3d", viewMode === "3d");
  boardElement.inert = viewMode === "3d";
  boardElement.setAttribute("aria-hidden", String(viewMode === "3d"));
  board3d?.setEnabled(viewMode === "3d");
  $("#view-2d").classList.toggle("active", mode === "2d");
  $("#view-3d").classList.toggle("active", mode === "3d");
  $("#view-2d").setAttribute("aria-pressed", String(mode === "2d"));
  $("#view-3d").setAttribute("aria-pressed", String(viewMode === "3d"));
  document.querySelectorAll(".setting-view").forEach((button) => button.classList.toggle("active", button.dataset.view === viewMode));
  localStorage.setItem("chaos-board-view-v2", viewMode);
}

function canMoveHere(piece) {
  if (replayPly !== null) return false;
  if (!piece || piece.color !== game.turn || movePending || botThinking) return false;
  if (gameMode === "bot" && piece.color !== playerColor) return false;
  if (currentMatch) return currentMatch.status === "active" && piece.color === currentMatch.color;
  return true;
}

function handleSquareClick(square) {
  if (replayPly !== null || game.status().over || botThinking || movePending || currentMatch?.status === "waiting") return;
  const piece = game.pieceAt(square);
  if (selectedSquare !== null) {
    const move = game.legalMoves(selectedSquare).find((candidate) => candidate.to === square);
    if (move) {
      const movingPiece = game.pieceAt(selectedSquare);
      if (movingPiece.type === "pawn" && (Math.floor(square / 8) === 0 || Math.floor(square / 8) === 7)) {
        openPromotion(selectedSquare, square, movingPiece.color);
      } else {
        commitMove(selectedSquare, square);
      }
      return;
    }
  }
  selectedSquare = canMoveHere(piece) ? square : null;
  renderBoard();
}

async function commitMove(from, to, promotion = "queen") {
  if (currentMatch) {
    movePending = true;
    render();
    try {
      const result = await apiRequest(`/api/matches/${currentMatch.id}/move`, {
        method: "POST",
        token: currentMatch.token,
        body: { from, to, promotion },
      });
      applyMatch(result.match);
    } catch (error) {
      $("#turn-note").textContent = error.message.toUpperCase();
      await pollMatch();
    } finally {
      movePending = false;
    }
  } else {
    if (!game.move(from, to, promotion)) return;
    playMoveSound();
  }
  selectedSquare = null;
  render();
  queueBotMove();
}

function openPromotion(from, to, color) {
  pendingPromotion = { from, to };
  promotionOptions.replaceChildren();
  ["queen", "rook", "bishop", "knight"].forEach((type) => {
    const button = document.createElement("button");
    button.className = `promotion-choice ${color}-piece`;
    button.type = "button";
    button.innerHTML = `<span>${PIECE_GLYPHS[color][type]}</span><small>${type.toUpperCase()}</small>`;
    button.addEventListener("click", () => {
      const move = pendingPromotion;
      pendingPromotion = null;
      promotionOverlay.classList.add("is-hidden");
      commitMove(move.from, move.to, type);
    });
    promotionOptions.append(button);
  });
  promotionOverlay.classList.remove("is-hidden");
}

function renderBoard() {
  const displayedGame = replayPly === null ? game : gameAtPly(game, replayPly);
  const viewingHistory = replayPly !== null;
  const legalMoves = viewingHistory || selectedSquare === null ? [] : game.legalMoves(selectedSquare);
  boardElement.replaceChildren();
  boardElement.classList.toggle("is-3d", viewMode === "3d");
  boardElement.classList.toggle("is-black-oriented", playerColor === "black");
  boardElement.inert = viewMode === "3d";
  boardElement.setAttribute("aria-hidden", String(viewMode === "3d"));
  board3d?.render(displayedGame, viewingHistory ? null : selectedSquare);
  for (let square = 0; square < 64; square += 1) {
    const row = Math.floor(square / 8);
    const col = square % 8;
    const piece = displayedGame.pieceAt(square);
    const button = document.createElement("button");
    button.type = "button";
    button.className = `square ${(row + col) % 2 === 0 ? "light-square" : "dark-square"}`;
    button.setAttribute("role", "gridcell");
    button.setAttribute("aria-label", `${squareName(square)}${piece ? ` ${piece.color} ${piece.type}` : ""}`);
    if (selectedSquare === square) button.classList.add("selected-square");
    if (displayedGame.lastMove && (displayedGame.lastMove.from === square || displayedGame.lastMove.to === square)) button.classList.add("last-move");
    const possibleMove = legalMoves.find((move) => move.to === square);
    if (possibleMove) button.classList.add(piece ? "legal-capture" : "legal-target");
    if (col === 0) {
      const rank = document.createElement("span");
      rank.className = "coordinate rank-coordinate";
      rank.textContent = String(8 - row);
      button.append(rank);
    }
    if (row === 7) {
      const file = document.createElement("span");
      file.className = "coordinate file-coordinate";
      file.textContent = "abcdefgh"[col];
      button.append(file);
    }
    if (piece) {
      const glyph = document.createElement("span");
      glyph.className = `piece ${piece.color}-piece`;
      glyph.textContent = PIECE_GLYPHS[piece.color][piece.type];
      button.append(glyph);
    }
    button.addEventListener("click", () => handleSquareClick(square));
    boardElement.append(button);
  }
}

function renderMoves() {
  moveCount.textContent = String(game.history.length).padStart(2, "0");
  $("#replay-position").textContent = replayPly === null
    ? "LIVE"
    : replayPly === 0 ? "START POSITION" : `MOVE ${replayPly} / ${game.history.length}`;
  $("#replay-previous").disabled = game.history.length === 0 || replayPly === 0;
  $("#replay-next").disabled = replayPly === null || replayPly >= game.history.length;
  $("#replay-live").disabled = replayPly === null;
  if (!game.history.length) {
    moveList.innerHTML = '<div class="empty-moves"><span>♟</span><p>Your first move<br />starts the story.</p></div>';
    return;
  }
  moveList.replaceChildren();
  for (let i = 0; i < game.history.length; i += 2) {
    const row = document.createElement("div");
    row.className = "move-row";
    const number = document.createElement("span");
    number.className = "move-number";
    number.textContent = `${String(Math.floor(i / 2) + 1).padStart(2, "0")}.`;
    row.append(number, makeMoveNotation(game.history[i], i));
    if (game.history[i + 1]) row.append(makeMoveNotation(game.history[i + 1], i + 1));
    moveList.append(row);
  }
  moveList.scrollTop = moveList.scrollHeight;
}

function makeMoveNotation(move, ply) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = `move-notation${replayPly === ply + 1 ? " current-move" : ""}`;
  button.setAttribute("aria-label", `Review move ${ply + 1}: ${move.color} ${move.piece} to ${squareName(move.to)}`);
  button.setAttribute("aria-pressed", String(replayPly === ply + 1));
  button.textContent = `${move.piece === "pawn" ? "" : PIECE_GLYPHS[move.color][move.piece]}${move.captured ? "×" : ""}${squareName(move.to)}${move.promotion ? `=${move.promotion[0].toUpperCase()}` : ""}`;
  button.addEventListener("click", () => showReplayPosition(ply + 1));
  return button;
}

function showReplayPosition(ply) {
  if (!Number.isInteger(ply) || ply < 0 || ply > game.history.length) return;
  replayPly = ply;
  selectedSquare = null;
  render();
}

function showPreviousMove() {
  if (game.history.length === 0) return;
  showReplayPosition(Math.max(0, (replayPly ?? game.history.length) - 1));
}

function showNextMove() {
  if (replayPly === null || replayPly >= game.history.length) return;
  showReplayPosition(replayPly + 1);
}

function returnToLivePosition() {
  replayPly = null;
  selectedSquare = null;
  render();
}

function render() {
  renderBoard();
  renderMoves();
  const displayedGame = replayPly === null ? game : gameAtPly(game, replayPly);
  const status = displayedGame.status();
  const playerName = displayedGame.turn === "white" ? "White" : "Black";
  const waiting = currentMatch?.status === "waiting";
  turnLabel.textContent = replayPly !== null
    ? `Reviewing ${replayPly === 0 ? "starting position" : `move ${replayPly}`}`
    : waiting
    ? `Waiting for an opponent · room ${currentMatch.code}`
    : currentMatch?.status === "finished" ? currentMatch.winner === "draw" ? "Draw game" : `${currentMatch.winner} wins`
      : status.over ? status.result : status.text ?? `${playerName} to move`;
  turnNote.textContent = replayPly !== null
    ? "HISTORY · RETURN TO LIVE TO PLAY"
    : waiting
    ? "SHARE THE ROOM CODE"
    : status.over
      ? "GAME OVER"
      : botThinking
        ? `STOCKFISH ${STOCKFISH_LEVELS[botDifficulty]?.elo ?? 1400} ELO · THINKING…`
        : status.check ? "KING IN DANGER" : "MAKE IT COUNT";
  $("#turn-bar").classList.toggle("is-check", status.check);
  $("#white-player").classList.toggle("active-player", displayedGame.turn === "white" && !status.over);
  $("#black-player").classList.toggle("active-player", displayedGame.turn === "black" && !status.over);
  $("#white-player strong").textContent = currentMatch?.white ?? (gameMode === "bot" ? (playerColor === "white" ? "You" : "CHAOS BOT") : "White");
  $("#black-player strong").textContent = currentMatch?.black ?? (gameMode === "bot" ? (playerColor === "black" ? "You" : "CHAOS BOT") : "Black");
  $("#white-player small").textContent = currentMatch?.white
    ? (currentMatch.color === "white" ? "Your seat" : "Opponent")
    : gameMode === "bot" ? (playerColor === "white" ? "Your seat" : botThinking ? "Calculating a move…" : "Waiting for your move") : "Playing at the table";
  $("#black-player small").textContent = currentMatch?.black
    ? (currentMatch.color === "black" ? "Your seat" : "Opponent")
    : gameMode === "bot" ? (playerColor === "black" ? "Your seat" : botThinking ? "Calculating a move…" : "Waiting for your move") : "Playing at the table";
}

function restoreGame(state) {
  const restored = new ChessGame();
  restored.board = state.board;
  restored.turn = state.turn;
  restored.castling = state.castling;
  restored.enPassant = state.enPassant;
  restored.history = state.history;
  restored.lastMove = state.lastMove;
  return restored;
}

function applyMatch(match) {
  const changed = !currentMatch || game.history.length !== match.state.history.length || currentMatch.status !== match.status;
  currentMatch = { ...currentMatch, ...match, token: currentMatch?.token ?? accountToken ?? guestToken };
  if (changed) game = restoreGame(match.state);
  if (match.status === "active") {
    const message = $("#match-message");
    if (message) message.textContent = `Room ${match.code} connected.`;
  }
  render();
}

function startMatchPolling() {
  stopMatchPolling();
  const tick = async () => {
    if (!currentMatch) return;
    await pollMatch();
    if (currentMatch) matchPollTimer = window.setTimeout(tick, 1200);
  };
  matchPollTimer = window.setTimeout(tick, 1200);
}

function stopMatchPolling() {
  if (matchPollTimer) window.clearTimeout(matchPollTimer);
  matchPollTimer = null;
}

async function pollMatch() {
  if (!currentMatch || movePending) return;
  try {
    const result = await apiRequest(`/api/matches/${currentMatch.id}`, { token: currentMatch.token });
    applyMatch(result.match);
  } catch (error) {
    turnNote.textContent = error.message.toUpperCase();
  }
}

async function connectToMatch(mode, action, code = "", color = "random") {
  const message = mode === "online" ? $("#match-message") : $("#wifi-message");
  try {
    let token = accountToken;
    if (mode === "online" && !token) {
      showScreen("account-menu");
      setAccountMessage("Sign in or create an account to play online.");
      return;
    }
    if (mode === "local") {
      if (!guestToken) {
        const session = await apiRequest("/api/guest", { method: "POST", body: {}, token: null });
        guestToken = session.token;
        localStorage.setItem("chaos-guest-token", guestToken);
      }
      token = guestToken;
    }
    if (message) message.textContent = action === "quick-match" ? "Finding an opponent…" : "Connecting to room…";
    const result = await apiRequest("/api/matches", { method: "POST", token, body: { action, mode, code, color } });
    showGame({ mode: mode === "online" ? "online" : "wifi", match: result.match, token });
  } catch (error) {
    if (message) message.textContent = error.message;
  }
}

function requestPlayerColor(action) {
  pendingColorAction = action;
  $("#color-description").textContent = action.mode === "online" || action.mode === "local"
    ? "Choose your preferred side. Random takes any available side."
    : "Choose the pieces you want to play. Random picks a side for you.";
  $("#color-overlay").classList.remove("is-hidden");
}

function choosePlayerColor(preference) {
  const action = pendingColorAction;
  pendingColorAction = null;
  $("#color-overlay").classList.add("is-hidden");
  if (!action) return;

  const color = preference === "random" ? (Math.random() < 0.5 ? "white" : "black") : preference;
  if (action.type === "bot") {
    showGame({ mode: "bot", difficulty: action.difficulty, color });
  } else if (action.type === "device") {
    showGame({ mode: "local-device", color });
  } else if (action.type === "connect") {
    connectToMatch(action.mode, action.action, action.code, preference);
  }
}

function queueBotMove() {
  const botColor = playerColor === "white" ? "black" : "white";
  if (gameMode !== "bot" || game.turn !== botColor || game.status().over || botThinking) return;
  botThinking = true;
  render();
  window.setTimeout(async () => {
    try {
      stockfishEngine ??= new StockfishEngine();
      const move = await stockfishEngine.bestMove(game, botDifficulty);
      if (!move || !game.legalMoves(move.from).some((legal) => legal.to === move.to)) {
        throw new Error("Stockfish returned an invalid move. Start a new game and try again.");
      }
      game.move(move.from, move.to, move.promotion ?? "queen");
      playMoveSound();
    } catch (error) {
      turnNote.textContent = error.message.toUpperCase();
    }
    botThinking = false;
    render();
  }, 80);
}

function playMoveSound() {
  if (localStorage.getItem("chaos-sound") !== "on") return;
  try {
    const context = new window.AudioContext();
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = "sine";
    oscillator.frequency.value = 340;
    gain.gain.setValueAtTime(0.055, context.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, context.currentTime + 0.075);
    oscillator.connect(gain).connect(context.destination);
    oscillator.start();
    oscillator.stop(context.currentTime + 0.08);
    oscillator.onended = () => context.close();
  } catch {
    // Audio is optional; the game remains playable when browser audio is unavailable.
  }
}

function setAccountMessage(message) {
  $("#account-message").textContent = message;
}

function updateAccountUi() {
  $("#account-button").textContent = currentUser?.username?.slice(0, 2).toUpperCase() ?? "CC";
  $("#account-button").setAttribute("aria-label", currentUser ? `Signed in as ${currentUser.username}` : "Account");
  $("#account-form").classList.toggle("is-hidden", Boolean(currentUser));
  $("#signed-in-panel").classList.toggle("is-hidden", !currentUser);
  if (currentUser) $("#signed-in-name").textContent = currentUser.username;
}

async function loadCurrentUser() {
  if (!accountToken) return updateAccountUi();
  try {
    const result = await apiRequest("/api/me");
    currentUser = result.user;
  } catch {
    accountToken = null;
    localStorage.removeItem("chaos-account-token");
  }
  updateAccountUi();
}

async function loadLeaderboard() {
  const list = $("#leaderboard-list");
  list.replaceChildren();
  try {
    const { leaders } = await apiRequest("/api/leaderboard", { token: null });
    if (!leaders.length) {
      list.innerHTML = '<p class="inline-note">No ratings yet. Create an account and win your first rated game.</p>';
      return;
    }
    leaders.forEach((leader, index) => {
      const row = document.createElement("div");
      row.className = "leaderboard-row";
      const rank = document.createElement("span");
      rank.textContent = String(index + 1).padStart(2, "0");
      const name = document.createElement("strong");
      name.textContent = leader.username;
      const rating = document.createElement("span");
      rating.textContent = leader.rating;
      const record = document.createElement("small");
      record.textContent = `${leader.wins}W · ${leader.losses}L · ${leader.draws}D`;
      row.append(rank, name, rating, record);
      list.append(row);
    });
  } catch {
    list.innerHTML = '<p class="inline-note">Leaderboard is unavailable. Make sure the game server is running.</p>';
  }
}

function setAccountIntent(intent) {
  accountIntent = intent;
  document.querySelectorAll(".account-tab").forEach((tab) => tab.classList.toggle("active", tab.dataset.accountTab === intent));
  $("#account-submit").innerHTML = `${intent === "login" ? "Sign in" : "Create account"} <span>→</span>`;
  $("#password-input").autocomplete = intent === "login" ? "current-password" : "new-password";
  setAccountMessage(intent === "register"
    ? "Username: 3–24 letters, numbers, or underscores. Password: at least 8 characters."
    : "Accounts are stored on this game server.");
}

document.querySelectorAll(".menu-back").forEach((button) => {
  button.addEventListener("click", () => showScreen(button.dataset.screen));
});
$("#enter-button").addEventListener("click", () => {
  intro.classList.add("intro-exit");
  window.setTimeout(() => {
    intro.classList.add("is-hidden");
    app.classList.remove("is-hidden");
  }, 420);
});
$("#brand-button").addEventListener("click", () => showLobby());
$("#account-button").addEventListener("click", () => showScreen("account-menu"));
$("#play-button").addEventListener("click", () => showScreen("play-menu"));
$("#bot-mode").addEventListener("click", () => showScreen("difficulty-menu"));
$("#online-mode").addEventListener("click", () => {
  showScreen("account-menu");
  setAccountMessage(currentUser ? "Sign in to find an online match." : "Sign in or create an account to play online.");
});
$("#local-mode").addEventListener("click", () => showScreen("local-menu"));
$("#leaderboards-button").addEventListener("click", () => {
  showScreen("leaderboards-menu");
  loadLeaderboard();
});
$("#settings-button").addEventListener("click", () => showScreen("settings-menu"));
document.querySelectorAll(".difficulty-card").forEach((button) => {
  button.addEventListener("click", () => requestPlayerColor({ type: "bot", difficulty: button.dataset.difficulty }));
});
$("#device-play").addEventListener("click", () => requestPlayerColor({ type: "device" }));
$("#wifi-play").addEventListener("click", () => showScreen("wifi-menu"));
$("#wifi-device-play").addEventListener("click", () => requestPlayerColor({ type: "device" }));
$("#wifi-host-button").addEventListener("click", () => requestPlayerColor({ type: "connect", mode: "local", action: "create" }));
$("#local-join-button").addEventListener("click", () => requestPlayerColor({ type: "connect", mode: "local", action: "join", code: $("#local-room-code").value }));
$("#find-match-button").addEventListener("click", () => requestPlayerColor({ type: "connect", mode: "online", action: "quick-match" }));
$("#online-join-button").addEventListener("click", () => requestPlayerColor({ type: "connect", mode: "online", action: "join", code: $("#online-room-code").value }));
document.querySelectorAll(".color-choice").forEach((button) => {
  button.addEventListener("click", () => choosePlayerColor(button.dataset.color));
});
$("#color-cancel").addEventListener("click", () => {
  pendingColorAction = null;
  $("#color-overlay").classList.add("is-hidden");
});
$("#back-button").addEventListener("click", () => showLobby());
$("#new-game-button").addEventListener("click", () => {
  replayPly = null;
  if (currentMatch) {
    turnNote.textContent = "ONLINE MATCHES CANNOT BE RESET";
    return;
  }
  stopMatchPolling();
  currentMatch = null;
  game = new ChessGame();
  selectedSquare = null;
  botThinking = false;
  gameMode = gameMode === "bot" ? "bot" : "local-device";
  render();
  queueBotMove();
});
$("#view-2d").addEventListener("click", () => setView("2d"));
$("#view-3d").addEventListener("click", () => setView("3d"));
$("#replay-previous").addEventListener("click", showPreviousMove);
$("#replay-next").addEventListener("click", showNextMove);
$("#replay-live").addEventListener("click", returnToLivePosition);
document.querySelectorAll(".setting-view").forEach((button) => button.addEventListener("click", () => setView(button.dataset.view)));
document.querySelectorAll(".account-tab").forEach((button) => button.addEventListener("click", () => setAccountIntent(button.dataset.accountTab)));
$("#account-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const submit = $("#account-submit");
  submit.disabled = true;
  try {
    const result = await apiRequest(`/api/${accountIntent === "login" ? "login" : "register"}`, {
      method: "POST",
      token: null,
      body: { username: $("#username-input").value, password: $("#password-input").value },
    });
    accountToken = result.token;
    currentUser = result.user;
    localStorage.setItem("chaos-account-token", accountToken);
    $("#password-input").value = "";
    updateAccountUi();
    setAccountMessage(`Welcome, ${currentUser.username}.`);
    $("#match-message").textContent = "Ready when you are — find an opponent or enter a room code.";
  } catch (error) {
    setAccountMessage(error.message);
  } finally {
    submit.disabled = false;
  }
});
$("#sign-out-button").addEventListener("click", async () => {
  try {
    await apiRequest("/api/logout", { method: "POST" });
  } finally {
    accountToken = null;
    currentUser = null;
    localStorage.removeItem("chaos-account-token");
    updateAccountUi();
    setAccountIntent("login");
  }
});
$("#motion-setting").addEventListener("click", (event) => {
  const enabled = event.currentTarget.getAttribute("aria-checked") !== "true";
  event.currentTarget.setAttribute("aria-checked", String(enabled));
  localStorage.setItem("chaos-reduced-motion", enabled ? "on" : "off");
  document.documentElement.classList.toggle("reduced-motion", enabled);
});
$("#sound-setting").addEventListener("click", (event) => {
  const enabled = event.currentTarget.getAttribute("aria-checked") !== "true";
  event.currentTarget.setAttribute("aria-checked", String(enabled));
  localStorage.setItem("chaos-sound", enabled ? "on" : "off");
});
$("#motion-setting").setAttribute("aria-checked", String(localStorage.getItem("chaos-reduced-motion") === "on"));
$("#sound-setting").setAttribute("aria-checked", String(localStorage.getItem("chaos-sound") === "on"));
document.documentElement.classList.toggle("reduced-motion", localStorage.getItem("chaos-reduced-motion") === "on");
setView(viewMode);
setAccountIntent("login");
updateAccountUi();
loadCurrentUser();
