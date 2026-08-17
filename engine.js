// Thin UCI wrapper around a Stockfish WASM build running in a Web Worker.
// Single threaded build only: the multi threaded one needs SharedArrayBuffer,
// which needs cross origin isolation headers you cannot set on an extension page.

const ENGINE_PATH = 'engine/stockfish.js';
const HANDSHAKE_TIMEOUT = 30000;
const SEARCH_TIMEOUT = 120000;

export class Engine {
  constructor(path = ENGINE_PATH) {
    this.path = path;
    this.worker = null;
    this.listeners = new Set();
    this.busy = false;
  }

  async start() {
    if (this.worker) return;

    this.worker = new Worker(chrome.runtime.getURL(this.path));
    this.worker.onmessage = (event) => {
      const line = typeof event.data === 'string' ? event.data : event.data?.data;
      if (typeof line !== 'string') return;
      for (const fn of [...this.listeners]) fn(line);
    };
    this.worker.onerror = (event) => {
      console.error('Engine worker failed:', event.message || event);
    };

    await this.command('uci', (line) => line.trim() === 'uciok', HANDSHAKE_TIMEOUT);
    this.post('setoption name Hash value 64');
    // The nmrugg build defaults to classical eval. This makes it fetch the
    // .nnue net that sits next to the worker script; readyok waits for it.
    this.post('setoption name Use NNUE value true');
    await this.command('isready', (line) => line.trim() === 'readyok', HANDSHAKE_TIMEOUT);
  }

  post(cmd) {
    if (!this.worker) throw new Error('Engine is not running');
    this.worker.postMessage(cmd);
  }

  command(cmd, isDone, timeoutMs) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.listeners.delete(handler);
        reject(new Error(`Engine stopped responding after: ${cmd}`));
      }, timeoutMs);

      const handler = (line) => {
        if (!isDone(line)) return;
        clearTimeout(timer);
        this.listeners.delete(handler);
        resolve();
      };

      this.listeners.add(handler);
      this.post(cmd);
    });
  }

  newGame() {
    this.post('ucinewgame');
    return this.command('isready', (l) => l.trim() === 'readyok', HANDSHAKE_TIMEOUT);
  }

  // Returns { bestmove, lines: [{ multipv, depth, score, pv }] }
  // score is { type: 'cp' | 'mate', value } relative to the side to move.
  analyse(fen, { depth = 14, multipv = 3, movetime = 0 } = {}) {
    return new Promise((resolve, reject) => {
      const collected = new Map();

      const timer = setTimeout(() => {
        this.listeners.delete(handler);
        this.busy = false;
        reject(new Error('Search timed out'));
      }, SEARCH_TIMEOUT);

      const finish = (bestmove) => {
        clearTimeout(timer);
        this.listeners.delete(handler);
        this.busy = false;
        resolve({
          bestmove,
          lines: [...collected.values()].sort((a, b) => a.multipv - b.multipv),
        });
      };

      const handler = (line) => {
        if (line.startsWith('info ') && line.includes(' pv ')) {
          const info = parseInfo(line);
          // Later iterations overwrite earlier ones, so the map ends up
          // holding the deepest result for each PV slot.
          if (info) collected.set(info.multipv, info);
        } else if (line.startsWith('bestmove')) {
          finish(line.split(/\s+/)[1]);
        }
      };

      this.busy = true;
      this.listeners.add(handler);
      this.post(`setoption name MultiPV value ${multipv}`);
      this.post(`position fen ${fen}`);
      this.post(movetime ? `go movetime ${movetime}` : `go depth ${depth}`);
    });
  }

  stop() {
    if (this.worker && this.busy) this.post('stop');
  }

  terminate() {
    if (!this.worker) return;
    this.worker.terminate();
    this.worker = null;
    this.listeners.clear();
    this.busy = false;
  }
}

function parseInfo(line) {
  const tokens = line.split(/\s+/);
  let multipv = 1;
  let depth = 0;
  let score = null;
  let pv = [];

  for (let i = 0; i < tokens.length; i++) {
    switch (tokens[i]) {
      case 'multipv':
        multipv = Number(tokens[i + 1]);
        break;
      case 'depth':
        depth = Number(tokens[i + 1]);
        break;
      case 'score':
        score = { type: tokens[i + 1], value: Number(tokens[i + 2]) };
        break;
      case 'pv':
        pv = tokens.slice(i + 1);
        i = tokens.length;
        break;
      default:
        break;
    }
  }

  if (!score || pv.length === 0) return null;
  return { multipv, depth, score, pv };
}
