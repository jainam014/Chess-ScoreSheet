import { getRecentGames } from './api.js';
import { Engine } from './engine.js';
import { analyseGame } from './analysis.js';

const el = (id) => document.getElementById(id);

const ui = {
  screens: {
    account: el('screen-account'),
    games: el('screen-games'),
    running: el('screen-running'),
    report: el('screen-report'),
  },
  settings: el('settings'),
  settingsToggle: el('settings-toggle'),
  depth: el('depth'),
  depthValue: el('depth-value'),
  threshold: el('threshold'),
  skipPlies: el('skip-plies'),
  accountForm: el('account-form'),
  username: el('username'),
  accountError: el('account-error'),
  gamesUser: el('games-user'),
  changeUser: el('change-user'),
  gamesList: el('games-list'),
  gamesEmpty: el('games-empty'),
  runningLabel: el('running-label'),
  runningDetail: el('running-detail'),
  progressFill: el('progress-fill'),
  cancel: el('cancel'),
  backToGames: el('back-to-games'),
  reportLink: el('report-link'),
  accuracy: el('accuracy'),
  countBlunder: el('count-blunder'),
  countMistake: el('count-mistake'),
  countInaccuracy: el('count-inaccuracy'),
  reportMeta: el('report-meta'),
  findings: el('findings'),
  findingsClean: el('findings-clean'),
};

const state = {
  username: '',
  games: [],
  engine: new Engine(),
  cancelled: false,
};

function show(name) {
  for (const [key, node] of Object.entries(ui.screens)) {
    node.hidden = key !== name;
  }
}

/* Settings ---------------------------------------------------------------- */

async function loadSettings() {
  const stored = await chrome.storage.local.get([
    'username',
    'depth',
    'threshold',
    'skipPlies',
  ]);
  if (stored.depth) ui.depth.value = stored.depth;
  if (stored.threshold) ui.threshold.value = stored.threshold;
  if (stored.skipPlies !== undefined) ui.skipPlies.value = stored.skipPlies;
  ui.depthValue.value = ui.depth.value;
  return stored;
}

function saveSettings() {
  chrome.storage.local.set({
    depth: Number(ui.depth.value),
    threshold: Number(ui.threshold.value),
    skipPlies: Number(ui.skipPlies.value),
  });
}

ui.settingsToggle.addEventListener('click', () => {
  const open = ui.settings.hidden;
  ui.settings.hidden = !open;
  ui.settingsToggle.setAttribute('aria-expanded', String(open));
});

ui.depth.addEventListener('input', () => {
  ui.depthValue.value = ui.depth.value;
});

for (const input of [ui.depth, ui.threshold, ui.skipPlies]) {
  input.addEventListener('change', saveSettings);
}

/* Account ----------------------------------------------------------------- */

ui.accountForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const name = ui.username.value.trim();
  if (!name) return;
  ui.accountError.hidden = true;
  await loadGames(name);
});

ui.changeUser.addEventListener('click', () => {
  ui.username.value = state.username;
  show('account');
});

async function loadGames(username) {
  ui.accountError.hidden = true;
  const submit = ui.accountForm.querySelector('button');
  submit.disabled = true;
  submit.textContent = 'Loading';

  try {
    const games = await getRecentGames(username, 20);
    state.username = username;
    state.games = games;
    chrome.storage.local.set({ username });
    renderGames();
    show('games');
  } catch (err) {
    ui.accountError.textContent =
      err.code === 404
        ? 'No Chess.com account with that username.'
        : `Could not load games: ${err.message}`;
    ui.accountError.hidden = false;
    show('account');
  } finally {
    submit.disabled = false;
    submit.textContent = 'Load games';
  }
}

function renderGames() {
  ui.gamesUser.textContent = state.username;
  ui.gamesList.replaceChildren();
  ui.gamesEmpty.hidden = state.games.length > 0;

  for (const game of state.games) {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = `game game--${game.result}`;

    const bar = document.createElement('span');
    bar.className = 'game__result';

    const middle = document.createElement('span');
    const who = document.createElement('span');
    who.className = 'game__opponent';
    who.textContent = game.opponent;
    const sub = document.createElement('span');
    sub.className = 'game__sub';
    sub.textContent = `${game.color === 'w' ? 'White' : 'Black'} · ${game.timeClass} · ${game.opponentRating ?? '?'}`;
    middle.append(who, document.createElement('br'), sub);

    const when = document.createElement('span');
    when.className = 'game__date';
    when.textContent = formatDate(game.endTime);

    row.append(bar, middle, when);
    row.addEventListener('click', () => runAnalysis(game));
    ui.gamesList.append(row);
  }
}

function formatDate(ms) {
  const d = new Date(ms);
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

/* Analysis ---------------------------------------------------------------- */

ui.cancel.addEventListener('click', () => {
  state.cancelled = true;
  state.engine.stop();
  show('games');
});

ui.backToGames.addEventListener('click', () => show('games'));

async function runAnalysis(game) {
  state.cancelled = false;
  show('running');
  ui.progressFill.style.width = '0%';
  ui.runningLabel.textContent = 'Starting the engine';
  ui.runningDetail.textContent = '';

  const depth = Number(ui.depth.value);
  const threshold = Number(ui.threshold.value);
  const skipPlies = Number(ui.skipPlies.value);
  const started = Date.now();

  try {
    await state.engine.start();
    ui.runningLabel.textContent = `Reviewing your game against ${game.opponent}`;

    const report = await analyseGame(game.pgn, {
      engine: state.engine,
      color: game.color,
      depth,
      multipv: 3,
      skipPlies,
      shouldCancel: () => state.cancelled,
      onProgress: (done, total) => {
        const pct = Math.round((done / total) * 100);
        ui.progressFill.style.width = `${pct}%`;
        const elapsed = (Date.now() - started) / 1000;
        const rate = done / Math.max(elapsed, 0.1);
        const left = Math.max(0, Math.round((total - done) / Math.max(rate, 0.01)));
        ui.runningDetail.textContent = `position ${done} of ${total} · about ${left}s left`;
      },
    });

    renderReport(game, report, threshold);
    show('report');
  } catch (err) {
    if (err.message === 'cancelled') return;
    ui.runningLabel.textContent = `Analysis failed: ${err.message}`;
    ui.runningDetail.textContent = 'Check that the Stockfish files are in engine/.';
  }
}

function renderReport(game, report, threshold) {
  ui.reportLink.href = game.url;
  ui.accuracy.textContent = report.accuracy.toFixed(1);
  ui.countBlunder.textContent = report.counts.blunder;
  ui.countMistake.textContent = report.counts.mistake;
  ui.countInaccuracy.textContent = report.counts.inaccuracy;
  ui.reportMeta.textContent = `${game.opponent} · ${report.moveCount} of your moves · average loss ${report.averageLoss} cp`;

  const shown = report.findings.filter((f) => f.loss >= threshold);
  ui.findings.replaceChildren();
  ui.findingsClean.hidden = shown.length > 0;

  for (const finding of shown) {
    ui.findings.append(renderFinding(finding));
  }
}

function renderFinding(finding) {
  const wrap = document.createElement('article');
  wrap.className = `finding finding--${finding.band.key}`;

  const glyph = document.createElement('span');
  glyph.className = 'finding__glyph';
  glyph.textContent = finding.band.glyph;

  const move = document.createElement('div');
  move.className = 'finding__move';

  const number = document.createElement('span');
  number.className = 'finding__number';
  number.textContent = `${finding.moveNumber}.${finding.color === 'w' ? '' : '..'}`;

  const played = document.createElement('span');
  played.className = 'finding__played';
  played.textContent = finding.played;

  const arrow = document.createElement('span');
  arrow.className = 'finding__arrow';
  arrow.textContent = '\u2192';

  const best = document.createElement('span');
  best.className = 'finding__best';
  best.textContent = finding.best || '?';

  move.append(number, played, arrow, best);

  const line = document.createElement('div');
  line.className = 'finding__line';
  line.textContent = finding.bestLine.join(' ');

  const loss = document.createElement('div');
  loss.className = 'finding__loss';
  const swing = document.createElement('b');
  swing.textContent = `${(finding.loss / 100).toFixed(1)}`;
  loss.append(
    document.createTextNode(`${finding.band.label}, cost you `),
    swing,
    document.createTextNode(
      ` pawns. Eval went ${formatEval(finding.evalBefore)} to ${formatEval(finding.evalAfter)}.`
    )
  );

  wrap.append(glyph, move, line, loss);
  return wrap;
}

function formatEval(cp) {
  if (Math.abs(cp) > 9000) return cp > 0 ? 'mate for White' : 'mate for Black';
  const pawns = cp / 100;
  return `${pawns >= 0 ? '+' : ''}${pawns.toFixed(1)}`;
}

/* Boot -------------------------------------------------------------------- */

(async function init() {
  const stored = await loadSettings();
  if (stored.username) {
    ui.username.value = stored.username;
    await loadGames(stored.username);
  } else {
    show('account');
  }
})();
