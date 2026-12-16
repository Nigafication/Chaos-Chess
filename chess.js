const KNIGHT_STEPS = [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]];
const KING_STEPS = [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]];
const SLIDERS = {
  bishop: [[-1, -1], [-1, 1], [1, -1], [1, 1]],
  rook: [[-1, 0], [0, -1], [0, 1], [1, 0]],
  queen: [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]],
};
const PROMOTIONS = ["queen", "rook", "bishop", "knight"];

export const PIECE_GLYPHS = {
  white: { king: "♔", queen: "♕", rook: "♖", bishop: "♗", knight: "♘", pawn: "♙" },
  black: { king: "♚", queen: "♛", rook: "♜", bishop: "♝", knight: "♞", pawn: "♟" },
};

export const squareName = (index) => `${"abcdefgh"[index % 8]}${8 - Math.floor(index / 8)}`;
export const squareIndex = (name) => (8 - Number(name[1])) * 8 + "abcdefgh".indexOf(name[0]);
const inBounds = (row, col) => row >= 0 && row < 8 && col >= 0 && col < 8;
const opposite = (color) => (color === "white" ? "black" : "white");
const makeMove = (from, to, extra = {}) => ({ from, to, ...extra });

export class ChessGame {
  constructor() {
    this.reset();
  }

  reset() {
    const backRow = ["rook", "knight", "bishop", "queen", "king", "bishop", "knight", "rook"];
    this.board = Array(64).fill(null);
    for (let col = 0; col < 8; col += 1) {
      this.board[col] = { color: "black", type: backRow[col] };
      this.board[8 + col] = { color: "black", type: "pawn" };
      this.board[48 + col] = { color: "white", type: "pawn" };
      this.board[56 + col] = { color: "white", type: backRow[col] };
    }
    this.turn = "white";
    this.castling = { whiteKing: true, whiteQueen: true, blackKing: true, blackQueen: true };
    this.enPassant = null;
    this.history = [];
    this.lastMove = null;
  }

  pieceAt(square) {
    return this.board[square] ?? null;
  }

  legalMoves(from) {
    const piece = this.pieceAt(from);
    if (!piece || piece.color !== this.turn) return [];
    return this.pseudoMoves(from).filter((move) => {
      const next = this.board.slice();
      this.applyToBoard(next, move, this.enPassant);
      return !this.isInCheck(piece.color, next);
    });
  }

  allLegalMoves(color = this.turn) {
    const previousTurn = this.turn;
    this.turn = color;
    const moves = [];
    this.board.forEach((piece, from) => {
      if (piece?.color === color) {
        this.legalMoves(from).forEach((move) => moves.push(move));
      }
    });
    this.turn = previousTurn;
    return moves;
  }

  pseudoMoves(from) {
    const piece = this.board[from];
    if (!piece) return [];
    const row = Math.floor(from / 8);
    const col = from % 8;
    const moves = [];
    const addTarget = (r, c, extra = {}) => {
      if (!inBounds(r, c)) return false;
      const to = r * 8 + c;
      const target = this.board[to];
      if (!target) {
        moves.push(makeMove(from, to, extra));
        return true;
      }
      if (target.color !== piece.color && target.type !== "king") moves.push(makeMove(from, to, extra));
      return false;
    };

    if (piece.type === "pawn") {
      const direction = piece.color === "white" ? -1 : 1;
      const startRow = piece.color === "white" ? 6 : 1;
      const oneRow = row + direction;
      if (inBounds(oneRow, col) && !this.board[oneRow * 8 + col]) {
        moves.push(makeMove(from, oneRow * 8 + col));
        const twoRow = row + direction * 2;
        if (row === startRow && !this.board[twoRow * 8 + col]) {
          moves.push(makeMove(from, twoRow * 8 + col));
        }
      }
      for (const dc of [-1, 1]) {
        const targetRow = row + direction;
        const targetCol = col + dc;
        if (!inBounds(targetRow, targetCol)) continue;
        const to = targetRow * 8 + targetCol;
        if (this.board[to]?.color === opposite(piece.color) && this.board[to].type !== "king") {
          moves.push(makeMove(from, to));
        } else if (to === this.enPassant) {
          moves.push(makeMove(from, to, { enPassant: true, captureSquare: to - direction * 8 }));
        }
      }
    } else if (piece.type === "knight" || piece.type === "king") {
      const steps = piece.type === "knight" ? KNIGHT_STEPS : KING_STEPS;
      for (const [dr, dc] of steps) addTarget(row + dr, col + dc);
      if (piece.type === "king") this.addCastlingMoves(from, piece, moves);
    } else {
      for (const [dr, dc] of SLIDERS[piece.type]) {
        let r = row + dr;
        let c = col + dc;
        while (inBounds(r, c)) {
          const canContinue = addTarget(r, c);
          if (!canContinue) break;
          r += dr;
          c += dc;
        }
      }
    }
    return moves;
  }

  addCastlingMoves(from, piece, moves) {
    const home = piece.color === "white" ? 60 : 4;
    if (from !== home || this.isInCheck(piece.color)) return;
    const side = piece.color === "white" ? "white" : "black";
    const enemy = opposite(piece.color);
    const options = [
      { key: `${side}King`, rook: home + 3, empty: [home + 1, home + 2], safe: [home + 1, home + 2], to: home + 2, rookTo: home + 1 },
      { key: `${side}Queen`, rook: home - 4, empty: [home - 1, home - 2, home - 3], safe: [home - 1, home - 2], to: home - 2, rookTo: home - 1 },
    ];
    for (const option of options) {
      if (!this.castling[option.key] || this.board[option.rook]?.type !== "rook" || this.board[option.rook]?.color !== piece.color) continue;
      if (option.empty.some((square) => this.board[square]) || option.safe.some((square) => this.isSquareAttacked(square, enemy))) continue;
      moves.push(makeMove(from, option.to, { castle: true, rookFrom: option.rook, rookTo: option.rookTo }));
    }
  }

  isSquareAttacked(square, byColor, board = this.board) {
    const targetRow = Math.floor(square / 8);
    const targetCol = square % 8;
    for (let from = 0; from < 64; from += 1) {
      const piece = board[from];
      if (!piece || piece.color !== byColor) continue;
      const row = Math.floor(from / 8);
      const col = from % 8;
      const dr = targetRow - row;
      const dc = targetCol - col;
      if (piece.type === "pawn" && dr === (byColor === "white" ? -1 : 1) && Math.abs(dc) === 1) return true;
      if (piece.type === "knight" && KNIGHT_STEPS.some(([r, c]) => r === dr && c === dc)) return true;
      if (piece.type === "king" && Math.max(Math.abs(dr), Math.abs(dc)) === 1) return true;
      const directions = SLIDERS[piece.type];
      if (directions?.some(([stepRow, stepCol]) => {
        if (stepRow !== 0 && stepCol !== 0 && Math.abs(dr) !== Math.abs(dc)) return false;
        if (stepRow === 0 && dr !== 0) return false;
        if (stepCol === 0 && dc !== 0) return false;
        if ((dr !== 0 && Math.sign(dr) !== stepRow) || (dc !== 0 && Math.sign(dc) !== stepCol)) return false;
        const distance = Math.max(Math.abs(dr), Math.abs(dc));
        for (let step = 1; step < distance; step += 1) {
          if (board[(row + stepRow * step) * 8 + col + stepCol * step]) return false;
        }
        return distance > 0;
      })) return true;
    }
    return false;
  }

  isInCheck(color, board = this.board) {
    const king = board.findIndex((piece) => piece?.color === color && piece.type === "king");
    return king < 0 || this.isSquareAttacked(king, opposite(color), board);
  }

  applyToBoard(board, move, enPassant = this.enPassant) {
    const piece = board[move.from];
    board[move.to] = move.promotion ? { ...piece, type: move.promotion } : piece;
    board[move.from] = null;
    if (move.enPassant) board[move.captureSquare] = null;
    if (move.castle) {
      board[move.rookTo] = board[move.rookFrom];
      board[move.rookFrom] = null;
    }
    return enPassant;
  }

  move(from, to, promotion = "queen") {
    const move = this.legalMoves(from).find((candidate) => candidate.to === to);
    if (!move) return false;
    const piece = this.board[from];
    const captured = this.board[to] ?? (move.enPassant ? this.board[move.captureSquare] : null);
    const chosenMove = { ...move };
    if (piece.type === "pawn" && (Math.floor(to / 8) === 0 || Math.floor(to / 8) === 7)) {
      chosenMove.promotion = PROMOTIONS.includes(promotion) ? promotion : "queen";
    }
    this.applyToBoard(this.board, chosenMove);
    if (piece.type === "king") {
      this.castling[`${piece.color}King`] = false;
      this.castling[`${piece.color}Queen`] = false;
    }
    if (piece.type === "rook") this.disableRookCastle(piece.color, from);
    if (captured?.type === "rook") this.disableRookCastle(captured.color, move.enPassant ? move.captureSquare : to);
    this.enPassant = piece.type === "pawn" && Math.abs(to - from) === 16 ? (from + to) / 2 : null;
    this.history.push({
      color: piece.color,
      piece: piece.type,
      from,
      to,
      captured: captured?.type ?? null,
      promotion: chosenMove.promotion ?? null,
      castle: move.castle ?? false,
    });
    this.lastMove = { from, to };
    this.turn = opposite(this.turn);
    return true;
  }

  disableRookCastle(color, square) {
    const home = color === "white" ? 56 : 0;
    if (square === home) this.castling[`${color}Queen`] = false;
    if (square === home + 7) this.castling[`${color}King`] = false;
  }

  status() {
    const inCheck = this.isInCheck(this.turn);
    const hasMoves = this.allLegalMoves(this.turn).length > 0;
    if (!hasMoves && inCheck) return { over: true, check: true, text: `${this.turn === "white" ? "White" : "Black"} is checkmated`, result: `${opposite(this.turn)} wins` };
    if (!hasMoves) return { over: true, check: false, text: "Stalemate", result: "Draw game" };
    if (inCheck) return { over: false, check: true, text: `${this.turn === "white" ? "White" : "Black"} is in check`, result: null };
    return { over: false, check: false, text: null, result: null };
  }
}
