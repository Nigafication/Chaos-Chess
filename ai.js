const VALUES = { pawn: 100, knight: 320, bishop: 335, rook: 500, queen: 900, king: 0 };
const MAX_NODES = {
  hard: 2_500,
  "very hard": 5_000,
  extreme: 9_000,
  grandmaster: 15_000,
  impossible: 24_000,
};
const TARGET_DEPTH = {
  hard: 2,
  "very hard": 3,
  extreme: 4,
  grandmaster: 5,
  impossible: 6,
};

function evaluate(game) {
  let score = 0;
  const bishops = { white: 0, black: 0 };
  for (let square = 0; square < 64; square += 1) {
    const piece = game.board[square];
    if (!piece) continue;
    const row = Math.floor(square / 8);
    const col = square % 8;
    const centerDistance = Math.abs(3.5 - row) + Math.abs(3.5 - col);
    const sign = piece.color === "white" ? 1 : -1;
    let position = (7 - centerDistance) * (piece.type === "pawn" ? 3 : 5);
    if (piece.type === "pawn") position += (piece.color === "white" ? 6 - row : row - 1) * 8;
    if (piece.type === "king" && game.history.length < 20) position -= (7 - centerDistance) * 5;
    if (piece.type === "bishop") bishops[piece.color] += 1;
    score += sign * (VALUES[piece.type] + position);
  }
  if (bishops.white >= 2) score += 25;
  if (bishops.black >= 2) score -= 25;
  return score;
}

function cloneGame(game) {
  const copy = Object.create(Object.getPrototypeOf(game));
  copy.board = game.board.map((piece) => (piece ? { ...piece } : null));
  copy.turn = game.turn;
  copy.castling = { ...game.castling };
  copy.enPassant = game.enPassant;
  copy.history = game.history.slice();
  copy.lastMove = game.lastMove ? { ...game.lastMove } : null;
  return copy;
}

function orderMoves(game, moves) {
  return moves.sort((a, b) => {
    const score = (move) => {
      const target = game.pieceAt(move.to);
      const attacker = game.pieceAt(move.from);
      return (target ? 10 * VALUES[target.type] - VALUES[attacker.type] : 0) +
        (move.promotion ? VALUES[move.promotion] : 0) +
        (move.castle ? 20 : 0);
    };
    return score(b) - score(a);
  });
}

function minimax(game, depth, alpha, beta, maximizing, context) {
  context.nodes += 1;
  if (context.nodes >= context.nodeLimit) {
    context.exhausted = true;
    return evaluate(game);
  }

  const moves = orderMoves(game, game.allLegalMoves(game.turn));
  if (moves.length === 0) {
    if (game.isInCheck(game.turn)) return maximizing ? -100_000 - depth : 100_000 + depth;
    return 0;
  }
  if (depth === 0) return evaluate(game);

  if (maximizing) {
    let best = -Infinity;
    for (const move of moves) {
      const next = cloneGame(game);
      next.move(move.from, move.to, move.promotion);
      best = Math.max(best, minimax(next, depth - 1, alpha, beta, false, context));
      alpha = Math.max(alpha, best);
      if (beta <= alpha || context.exhausted) break;
    }
    return best;
  }

  let best = Infinity;
  for (const move of moves) {
    const next = cloneGame(game);
    next.move(move.from, move.to, move.promotion);
    best = Math.min(best, minimax(next, depth - 1, alpha, beta, true, context));
    beta = Math.min(beta, best);
    if (beta <= alpha || context.exhausted) break;
  }
  return best;
}

export function chooseBotMove(game, difficulty = "hard") {
  const moves = orderMoves(game, game.allLegalMoves(game.turn));
  if (moves.length === 0) return null;
  const level = TARGET_DEPTH[difficulty] ? difficulty : "hard";
  const context = { nodes: 0, nodeLimit: MAX_NODES[level], exhausted: false };
  const maximizing = game.turn === "white";
  let bestMove = moves[0];
  for (const move of moves) {
    if (context.nodes >= context.nodeLimit) break;
    const next = cloneGame(game);
    next.move(move.from, move.to, move.promotion);
    const score = minimax(next, TARGET_DEPTH[level] - 1, -Infinity, Infinity, !maximizing, context);
    if ((maximizing && score > (context.bestScore ?? -Infinity)) ||
        (!maximizing && score < (context.bestScore ?? Infinity))) {
      context.bestScore = score;
      bestMove = move;
    }
    if (context.exhausted) break;
  }
  return bestMove;
}

export const BOT_DIFFICULTIES = Object.keys(TARGET_DEPTH);
