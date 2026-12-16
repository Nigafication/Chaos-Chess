import { squareIndex } from "./chess.js";

export const STOCKFISH_LEVELS = {
  hard: { skill: 4, elo: 1400, moveTime: 350 },
  "very hard": { skill: 8, elo: 1800, moveTime: 650 },
  extreme: { skill: 13, elo: 2200, moveTime: 1100 },
  grandmaster: { skill: 18, elo: 2800, moveTime: 1700 },
  impossible: { skill: 20, elo: 3190, moveTime: 2400 },
};

function toUci(move) {
  return `${String.fromCharCode(97 + (move.from % 8))}${8 - Math.floor(move.from / 8)}` +
    `${String.fromCharCode(97 + (move.to % 8))}${8 - Math.floor(move.to / 8)}` +
    (move.promotion ? ({ queen: "q", rook: "r", bishop: "b", knight: "n" })[move.promotion] : "");
}

export function parseUciMove(value) {
  const match = /^([a-h][1-8])([a-h][1-8])([qrbn])?$/.exec(value);
  if (!match) return null;
  const promotion = { q: "queen", r: "rook", b: "bishop", n: "knight" }[match[3]] ?? null;
  return { from: squareIndex(match[1]), to: squareIndex(match[2]), promotion };
}

export class StockfishEngine {
  constructor({ workerUrl = "./engine/stockfish-19-lite-single.js", WorkerClass = globalThis.Worker } = {}) {
    if (!WorkerClass) throw new Error("Web Workers are not supported in this browser.");
    this.worker = new WorkerClass(workerUrl);
    this.waiters = [];
    this.ready = false;
    this.worker.addEventListener("message", ({ data }) => {
      for (const line of String(data).split(/\r?\n/)) {
        const cleanLine = line.trim();
        if (!cleanLine) continue;
        this.waiters = this.waiters.filter((waiter) => {
          if (!waiter.match(cleanLine)) return true;
          clearTimeout(waiter.timeout);
          waiter.resolve(cleanLine);
          return false;
        });
      }
    });
    this.worker.addEventListener("error", (event) => {
      const error = new Error(event.message || "Stockfish could not start.");
      this.waiters.splice(0).forEach((waiter) => {
        clearTimeout(waiter.timeout);
        waiter.reject(error);
      });
    });
  }

  waitFor(match, timeoutMs = 20_000) {
    return new Promise((resolve, reject) => {
      const waiter = {
        match,
        resolve,
        reject,
        timeout: setTimeout(() => {
          this.waiters = this.waiters.filter((pending) => pending !== waiter);
          reject(new Error("Stockfish took too long to respond."));
        }, timeoutMs),
      };
      this.waiters.push(waiter);
    });
  }

  async initialize() {
    if (this.ready) return;
    const initialized = this.waitFor((line) => line === "uciok");
    this.worker.postMessage("uci");
    await initialized;
    const synchronized = this.waitFor((line) => line === "readyok");
    this.worker.postMessage("isready");
    await synchronized;
    this.ready = true;
  }

  async bestMove(game, difficulty = "hard") {
    await this.initialize();
    const level = STOCKFISH_LEVELS[difficulty] ?? STOCKFISH_LEVELS.hard;
    const configured = this.waitFor((line) => line === "readyok");
    this.worker.postMessage(`setoption name Skill Level value ${level.skill}`);
    this.worker.postMessage("setoption name UCI_LimitStrength value true");
    this.worker.postMessage(`setoption name UCI_Elo value ${level.elo}`);
    this.worker.postMessage("isready");
    await configured;

    const moveHistory = game.history.map(toUci).join(" ");
    const result = this.waitFor((line) => /^bestmove\b/.test(line), level.moveTime + 15_000);
    this.worker.postMessage(`position startpos${moveHistory ? ` moves ${moveHistory}` : ""}`);
    this.worker.postMessage(`go movetime ${level.moveTime}`);
    const response = await result;
    const [, coordinateMove] = /^bestmove\s+(\S+)/.exec(response) ?? [];
    if (!coordinateMove || coordinateMove === "(none)" || coordinateMove === "0000") return null;
    return parseUciMove(coordinateMove);
  }

  close() {
    this.worker.terminate();
    this.ready = false;
  }
}

export function positionToUci(game) {
  const moves = game.history.map((move) => toUci(move));
  return `position startpos${moves.length ? ` moves ${moves.join(" ")}` : ""}`;
}
