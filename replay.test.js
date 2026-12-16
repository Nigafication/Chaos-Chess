import assert from "node:assert/strict";
import test from "node:test";
import { ChessGame, squareIndex } from "./chess.js";
import { gameAtPly } from "./replay.js";

test("move history restores the initial position and positions between moves", () => {
  const game = new ChessGame();
  game.move(squareIndex("e2"), squareIndex("e4"));
  game.move(squareIndex("e7"), squareIndex("e5"));

  const start = gameAtPly(game, 0);
  const afterWhite = gameAtPly(game, 1);
  const afterBlack = gameAtPly(game, 2);

  assert.equal(start.pieceAt(squareIndex("e2")).type, "pawn");
  assert.equal(start.turn, "white");
  assert.equal(afterWhite.pieceAt(squareIndex("e4")).color, "white");
  assert.equal(afterWhite.pieceAt(squareIndex("e7")).color, "black");
  assert.equal(afterWhite.turn, "black");
  assert.equal(afterBlack.pieceAt(squareIndex("e5")).color, "black");
  assert.equal(afterBlack.turn, "white");
  assert.equal(game.history.length, 2);
});

test("move history correctly restores special moves and rejects invalid positions", () => {
  const game = new ChessGame();
  const play = (from, to, promotion) => assert.equal(game.move(squareIndex(from), squareIndex(to), promotion), true);
  play("e2", "e4");
  play("a7", "a6");
  play("e4", "e5");
  play("d7", "d5");
  play("e5", "d6");

  const afterEnPassant = gameAtPly(game, 5);
  assert.equal(afterEnPassant.pieceAt(squareIndex("d5")), null);
  assert.equal(afterEnPassant.pieceAt(squareIndex("d6")).color, "white");
  assert.throws(() => gameAtPly(game, 6), RangeError);
});
