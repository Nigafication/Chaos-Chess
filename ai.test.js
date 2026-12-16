import assert from "node:assert/strict";
import test from "node:test";
import { chooseBotMove } from "./ai.js";
import { ChessGame, squareIndex } from "./chess.js";

test("each bot difficulty chooses a legal reply without changing the board", () => {
  for (const difficulty of ["hard", "very hard", "extreme", "grandmaster", "impossible"]) {
    const game = new ChessGame();
    assert.equal(game.move(squareIndex("e2"), squareIndex("e4")), true);
    const positionBefore = JSON.stringify(game.board);
    const move = chooseBotMove(game, difficulty);
    assert.ok(game.legalMoves(move.from).some((legal) => legal.to === move.to), `${difficulty} returned an illegal move`);
    assert.equal(JSON.stringify(game.board), positionBefore, `${difficulty} altered the current game`);
  }
});
