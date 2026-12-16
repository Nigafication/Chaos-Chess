import { ChessGame, PIECE_GLYPHS, squareName } from "./chess.js";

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
const game = new ChessGame();
let selectedSquare = null;
let pendingPromotion = null;
let viewMode = "2d";

function showGame() {
  intro.classList.add("is-hidden");
  app.classList.remove("is-hidden");
  lobbyPage.classList.add("is-hidden");
  gamePage.classList.remove("is-hidden");
  game.reset();
  selectedSquare = null;
  render();
}

function showLobby() {
  gamePage.classList.add("is-hidden");
  lobbyPage.classList.remove("is-hidden");
}

function setView(mode) {
  viewMode = mode;
  boardElement.classList.toggle("is-3d", mode === "3d");
  $("#view-2d").classList.toggle("active", mode === "2d");
  $("#view-3d").classList.toggle("active", mode === "3d");
  $("#view-2d").setAttribute("aria-pressed", String(mode === "2d"));
  $("#view-3d").setAttribute("aria-pressed", String(mode === "3d"));
}

function handleSquareClick(square) {
  if (game.status().over) return;
  const piece = game.pieceAt(square);
  if (selectedSquare !== null) {
    const move = game.legalMoves(selectedSquare).find((candidate) => candidate.to === square);
    if (move) {
      const movingPiece = game.pieceAt(selectedSquare);
      if (movingPiece.type === "pawn" && (Math.floor(square / 8) === 0 || Math.floor(square / 8) === 7)) {
        openPromotion(selectedSquare, square, movingPiece.color);
      } else {
        game.move(selectedSquare, square);
        selectedSquare = null;
        render();
      }
      return;
    }
  }
  selectedSquare = piece?.color === game.turn ? square : null;
  renderBoard();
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
      game.move(pendingPromotion.from, pendingPromotion.to, type);
      pendingPromotion = null;
      promotionOverlay.classList.add("is-hidden");
      selectedSquare = null;
      render();
    });
    promotionOptions.append(button);
  });
  promotionOverlay.classList.remove("is-hidden");
}

function renderBoard() {
  const legalMoves = selectedSquare === null ? [] : game.legalMoves(selectedSquare);
  boardElement.replaceChildren();
  boardElement.classList.toggle("is-3d", viewMode === "3d");
  for (let square = 0; square < 64; square += 1) {
    const row = Math.floor(square / 8);
    const col = square % 8;
    const piece = game.pieceAt(square);
    const button = document.createElement("button");
    button.type = "button";
    button.className = `square ${(row + col) % 2 === 0 ? "light-square" : "dark-square"}`;
    button.setAttribute("role", "gridcell");
    button.setAttribute("aria-label", `${squareName(square)}${piece ? ` ${piece.color} ${piece.type}` : ""}`);
    if (selectedSquare === square) button.classList.add("selected-square");
    if (game.lastMove && (game.lastMove.from === square || game.lastMove.to === square)) button.classList.add("last-move");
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
  if (!game.history.length) {
    moveList.innerHTML = '<div class="empty-moves"><span>♟</span><p>Your first move<br />starts the story.</p></div>';
    return;
  }
  moveList.replaceChildren();
  for (let i = 0; i < game.history.length; i += 2) {
    const white = game.history[i];
    const black = game.history[i + 1];
    const row = document.createElement("div");
    row.className = "move-row";
    const number = document.createElement("span");
    number.className = "move-number";
    number.textContent = `${String(Math.floor(i / 2) + 1).padStart(2, "0")}.`;
    row.append(number, makeMoveNotation(white));
    if (black) row.append(makeMoveNotation(black));
    moveList.append(row);
  }
  moveList.scrollTop = moveList.scrollHeight;
}

function makeMoveNotation(move) {
  const span = document.createElement("span");
  span.className = "move-notation";
  span.textContent = `${move.piece === "pawn" ? "" : PIECE_GLYPHS[move.color][move.piece]}${move.captured ? "×" : ""}${squareName(move.to)}${move.promotion ? `=${move.promotion[0].toUpperCase()}` : ""}`;
  return span;
}

function render() {
  renderBoard();
  renderMoves();
  const status = game.status();
  const playerName = game.turn === "white" ? "White" : "Black";
  turnLabel.textContent = status.over ? status.result : status.text ?? `${playerName} to move`;
  turnNote.textContent = status.over ? "GAME OVER" : status.check ? "KING IN DANGER" : "MAKE IT COUNT";
  $("#turn-bar").classList.toggle("is-check", status.check);
  $("#white-player").classList.toggle("active-player", game.turn === "white" && !status.over);
  $("#black-player").classList.toggle("active-player", game.turn === "black" && !status.over);
}

$("#enter-button").addEventListener("click", () => {
  intro.classList.add("intro-exit");
  window.setTimeout(() => {
    intro.classList.add("is-hidden");
    app.classList.remove("is-hidden");
  }, 420);
});
$("#play-button").addEventListener("click", showGame);
$("#brand-button").addEventListener("click", showLobby);
$("#back-button").addEventListener("click", showLobby);
$("#new-game-button").addEventListener("click", () => {
  game.reset();
  selectedSquare = null;
  render();
});
$("#view-2d").addEventListener("click", () => setView("2d"));
$("#view-3d").addEventListener("click", () => setView("3d"));
