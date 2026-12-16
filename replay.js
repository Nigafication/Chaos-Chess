import { ChessGame } from "./chess.js";

export function gameAtPly(sourceGame, ply) {
  if (!Number.isInteger(ply) || ply < 0 || ply > sourceGame.history.length) {
    throw new RangeError("Move number is outside this game's history.");
  }

  const replay = new ChessGame();
  for (const move of sourceGame.history.slice(0, ply)) {
    if (!replay.move(move.from, move.to, move.promotion ?? "queen")) {
      throw new Error(`Cannot replay the move from ${move.from} to ${move.to}.`);
    }
  }
  return replay;
}
