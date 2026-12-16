import assert from "node:assert/strict";
import test from "node:test";
import { parseUciMove, positionToUci, STOCKFISH_LEVELS } from "./stockfish.js";
import { ChessGame, squareIndex } from "./chess.js";

test("Stockfish UCI moves are parsed with all promotion types", () => {
  assert.deepEqual(parseUciMove("e2e4"), {
    from: squareIndex("e2"),
    to: squareIndex("e4"),
    promotion: null,
  });
  assert.deepEqual(parseUciMove("a7a8n"), {
    from: squareIndex("a7"),
    to: squareIndex("a8"),
    promotion: "knight",
  });
  assert.equal(parseUciMove("(none)"), null);
});

test("Stockfish UCI position includes played moves and difficulty increases", () => {
  const game = new ChessGame();
  game.move(squareIndex("e2"), squareIndex("e4"));
  game.move(squareIndex("e7"), squareIndex("e5"));
  assert.equal(positionToUci(game), "position startpos moves e2e4 e7e5");

  const levels = Object.values(STOCKFISH_LEVELS);
  for (let index = 1; index < levels.length; index += 1) {
    assert.ok(levels[index].skill > levels[index - 1].skill);
    assert.ok(levels[index].elo > levels[index - 1].elo);
    assert.ok(levels[index].moveTime > levels[index - 1].moveTime);
  }
});
