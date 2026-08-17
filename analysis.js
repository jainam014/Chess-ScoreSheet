import { Chess } from './lib/chess.js';

const MATE_SCORE = 10000;

// Centipawn loss bands. Tune these in settings if you want a noisier or
// quieter report.
export const BANDS = [
  { key: 'blunder', glyph: '??', label: 'Blunder', min: 200 },
  { key: 'mistake', glyph: '?', label: 'Mistake', min: 90 },
  { key: 'inaccuracy', glyph: '?!', label: 'Inaccuracy', min: 40 },
];

// chess.js renamed a few methods between major versions. Bind whichever exists.
function loadPgn(chess, pgn) {
  const fn = chess.loadPgn || chess.load_pgn;
  if (!fn) throw new Error('Incompatible chess.js build in lib/chess.js');
  return fn.call(chess, pgn, { sloppy: true });
}

export function scoreToWhitePov(score, sideToMove) {
  let value;
  if (score.type === 'mate') {
    const magnitude = MATE_SCORE - Math.min(Math.abs(score.value), 100);
    value = score.value > 0 ? magnitude : -magnitude;
  } else {
    value = score.value;
  }
  return sideToMove === 'w' ? value : -value;
}

// Lichess style win percentage, used for the accuracy figure so the number
// is comparable to what you already see on chess.com and lichess.
function winPercent(cp) {
  const clamped = Math.max(-1000, Math.min(1000, cp));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * clamped)) - 1);
}

function moveAccuracy(before, after) {
  const drop = Math.max(0, before - after);
  const raw = 103.1668 * Math.exp(-0.04354 * drop) - 3.1669;
  return Math.max(0, Math.min(100, raw));
}

function uciToSan(fen, uci) {
  if (!uci || uci.length < 4) return null;
  const board = new Chess(fen);
  const move = board.move({
    from: uci.slice(0, 2),
    to: uci.slice(2, 4),
    promotion: uci.length > 4 ? uci[4] : undefined,
  });
  return move ? move.san : null;
}

function phaseOf(ply) {
  if (ply < 20) return 'opening';
  if (ply < 60) return 'middlegame';
  return 'endgame';
}

function classify(loss) {
  return BANDS.find((band) => loss >= band.min) || null;
}

/**
 * Walks a game, evaluates every position once, and reports the user's own
 * mistakes with the move the engine preferred.
 *
 * options: { engine, color, depth, multipv, movetime, skipPlies,
 *            decidedAt, onProgress }
 */
export async function analyseGame(pgn, options) {
  const {
    engine,
    color = 'w',
    depth = 14,
    multipv = 3,
    movetime = 0,
    skipPlies = 8,
    decidedAt = 700,
    onProgress = () => {},
    shouldCancel = () => false,
  } = options;

  const parser = new Chess();
  loadPgn(parser, pgn);
  const history = parser.history({ verbose: true });
  if (history.length === 0) throw new Error('No moves found in that PGN');

  // Rebuild every position so we can evaluate them in order.
  const replay = new Chess();
  const positions = [replay.fen()];
  for (const move of history) {
    replay.move(move.san);
    positions.push(replay.fen());
  }

  await engine.newGame();

  const evals = new Array(positions.length).fill(null);
  const bestLines = new Array(positions.length).fill(null);

  for (let i = 0; i < positions.length; i++) {
    if (shouldCancel()) throw new Error('cancelled');

    const fen = positions[i];
    const sideToMove = fen.split(' ')[1];

    // Terminal position, nothing to search.
    const probe = new Chess(fen);
    if (probe.isGameOver ? probe.isGameOver() : probe.game_over()) {
      evals[i] = evals[i - 1] ?? 0;
      onProgress(i + 1, positions.length);
      continue;
    }

    const result = await engine.analyse(fen, { depth, multipv, movetime });
    const top = result.lines[0];
    if (!top) {
      evals[i] = evals[i - 1] ?? 0;
      onProgress(i + 1, positions.length);
      continue;
    }

    evals[i] = scoreToWhitePov(top.score, sideToMove);
    bestLines[i] = result.lines;
    onProgress(i + 1, positions.length);
  }

  const findings = [];
  const accuracies = [];
  const counts = { blunder: 0, mistake: 0, inaccuracy: 0 };
  const byPhase = { opening: 0, middlegame: 0, endgame: 0 };
  let totalLoss = 0;
  let myMoves = 0;

  for (let ply = 0; ply < history.length; ply++) {
    const move = history[ply];
    if (move.color !== color) continue;

    const before = evals[ply];
    const after = evals[ply + 1];
    if (before === null || after === null) continue;

    const loss = move.color === 'w' ? before - after : after - before;
    myMoves++;
    totalLoss += Math.max(0, loss);

    const beforeWin = winPercent(move.color === 'w' ? before : -before);
    const afterWin = winPercent(move.color === 'w' ? after : -after);
    accuracies.push(moveAccuracy(beforeWin, afterWin));

    if (ply < skipPlies) continue;
    // If the position was already decided, centipawn loss stops meaning much.
    if (Math.abs(before) > decidedAt) continue;

    const band = classify(loss);
    if (!band) continue;

    const lines = bestLines[ply] || [];
    const bestUci = lines[0]?.pv?.[0];
    const bestSan = bestUci ? uciToSan(positions[ply], bestUci) : null;
    if (bestSan === move.san) continue;

    counts[band.key]++;
    byPhase[phaseOf(ply)]++;

    findings.push({
      ply,
      moveNumber: Math.floor(ply / 2) + 1,
      color: move.color,
      played: move.san,
      best: bestSan,
      alternatives: lines
        .slice(1)
        .map((line) => uciToSan(positions[ply], line.pv[0]))
        .filter(Boolean),
      bestLine: (lines[0]?.pv || []).slice(0, 6),
      loss: Math.round(loss),
      evalBefore: before,
      evalAfter: after,
      band,
      fen: positions[ply],
      phase: phaseOf(ply),
    });
  }

  const accuracy = accuracies.length
    ? accuracies.reduce((a, b) => a + b, 0) / accuracies.length
    : 0;

  return {
    findings,
    counts,
    byPhase,
    accuracy: Math.round(accuracy * 10) / 10,
    averageLoss: myMoves ? Math.round(totalLoss / myMoves) : 0,
    moveCount: myMoves,
    plies: history.length,
  };
}

// Rolls several analysed games into the patterns worth acting on.
export function aggregate(reports) {
  const totals = { blunder: 0, mistake: 0, inaccuracy: 0 };
  const byPhase = { opening: 0, middlegame: 0, endgame: 0 };
  const byOpening = new Map();
  let accuracySum = 0;

  for (const { report, game } of reports) {
    for (const key of Object.keys(totals)) totals[key] += report.counts[key];
    for (const key of Object.keys(byPhase)) byPhase[key] += report.byPhase[key];
    accuracySum += report.accuracy;

    const name = game.opening || game.eco || 'Unknown opening';
    const entry = byOpening.get(name) || { name, games: 0, errors: 0 };
    entry.games++;
    entry.errors += report.counts.blunder + report.counts.mistake;
    byOpening.set(name, entry);
  }

  return {
    games: reports.length,
    totals,
    byPhase,
    accuracy: reports.length ? Math.round((accuracySum / reports.length) * 10) / 10 : 0,
    openings: [...byOpening.values()].sort((a, b) => b.errors - a.errors).slice(0, 5),
  };
}
