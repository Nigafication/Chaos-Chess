import test from "node:test";
import assert from "node:assert/strict";
import { ChessGame, squareIndex, squareName } from "./chess.js";

test("initial position exposes only the legal opening moves", () => {
  const game = new ChessGame();
  assert.equal(game.allLegalMoves().length, 20);
  assert.equal(game.legalMoves(squareIndex("e2")).length, 2);
  assert.equal(game.move(squareIndex("e2"), squareIndex("e4")), true);
  assert.equal(game.turn, "black");
  assert.equal(game.pieceAt(squareIndex("e4")).type, "pawn");
  assert.equal(game.enPassant, squareIndex("e3"));
});

test("pieces cannot make a move that leaves their king in check", () => {
  const game = new ChessGame();
  game.board = Array(64).fill(null);
  game.board[squareIndex("e1")] = { color: "white", type: "king" };
  game.board[squareIndex("e2")] = { color: "white", type: "rook" };
  game.board[squareIndex("e8")] = { color: "black", type: "rook" };
  game.board[squareIndex("a8")] = { color: "black", type: "king" };
  assert.equal(game.legalMoves(squareIndex("e2")).some((move) => move.to === squareIndex("d2")), false);
  assert.equal(game.legalMoves(squareIndex("e2")).some((move) => move.to === squareIndex("e3")), true);
});

test("checkmate is identified after the classic two-move mate", () => {
  const game = new ChessGame();
  const play = (from, to) => assert.equal(game.move(squareIndex(from), squareIndex(to)), true);
  play("f2", "f3");
  play("e7", "e5");
  play("g2", "g4");
  play("d8", "h4");
  assert.deepEqual(game.status(), { over: true, check: true, text: "White is checkmated", result: "black wins" });
});

test("en passant captures the passed pawn and promotions replace the pawn", () => {
  const game = new ChessGame();
  game.move(squareIndex("e2"), squareIndex("e4"));
  game.move(squareIndex("a7"), squareIndex("a6"));
  game.move(squareIndex("e4"), squareIndex("e5"));
  game.move(squareIndex("d7"), squareIndex("d5"));
  assert.equal(game.move(squareIndex("e5"), squareIndex("d6")), true);
  assert.equal(game.pieceAt(squareIndex("d5")), null);
  assert.equal(game.pieceAt(squareIndex("d6")).color, "white");

  game.board = Array(64).fill(null);
  game.board[squareIndex("a1")] = { color: "white", type: "king" };
  game.board[squareIndex("h8")] = { color: "black", type: "king" };
  game.board[squareIndex("a7")] = { color: "white", type: "pawn" };
  game.turn = "white";
  assert.equal(game.move(squareIndex("a7"), squareIndex("a8"), "knight"), true);
  assert.deepEqual(game.pieceAt(squareIndex("a8")), { color: "white", type: "knight" });
});

test("square names round-trip to their board coordinates", () => {
  for (let square = 0; square < 64; square += 1) {
    assert.equal(squareIndex(squareName(square)), square);
  }
});
