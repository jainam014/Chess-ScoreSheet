// Chess.com public data API. No key, no auth, no rate limit headaches at this
// volume. Docs: https://www.chess.com/news/view/published-data-api

const BASE = 'https://api.chess.com/pub';

async function getJson(url) {
  const res = await fetch(url, { headers: { Accept: 'application/json' } });
  if (res.status === 404) {
    const err = new Error('not-found');
    err.code = 404;
    throw err;
  }
  if (!res.ok) {
    throw new Error(`Chess.com returned ${res.status}`);
  }
  return res.json();
}

export async function getProfile(username) {
  return getJson(`${BASE}/player/${encodeURIComponent(username.toLowerCase())}`);
}

export async function getArchives(username) {
  const data = await getJson(
    `${BASE}/player/${encodeURIComponent(username.toLowerCase())}/games/archives`
  );
  return data.archives || [];
}

// Walks archive months backwards until it has enough games.
export async function getRecentGames(username, limit = 20) {
  const archives = await getArchives(username);
  const games = [];

  for (let i = archives.length - 1; i >= 0 && games.length < limit; i--) {
    const month = await getJson(archives[i]);
    const monthGames = (month.games || [])
      .filter((g) => g.rules === 'chess' && g.pgn)
      .reverse();
    games.push(...monthGames);
  }

  return games.slice(0, limit).map((g) => normalize(g, username));
}

function normalize(game, username) {
  const me = username.toLowerCase();
  const iAmWhite = (game.white?.username || '').toLowerCase() === me;
  const mine = iAmWhite ? game.white : game.black;
  const theirs = iAmWhite ? game.black : game.white;

  return {
    id: game.url,
    url: game.url,
    pgn: game.pgn,
    color: iAmWhite ? 'w' : 'b',
    timeClass: game.time_class,
    endTime: game.end_time * 1000,
    myRating: mine?.rating,
    opponent: theirs?.username || 'Unknown',
    opponentRating: theirs?.rating,
    result: readResult(mine?.result),
    termination: mine?.result,
    eco: readEco(game.pgn),
    opening: readOpening(game.eco || readEcoUrl(game.pgn)),
  };
}

function readResult(result) {
  if (result === 'win') return 'win';
  if (['agreed', 'repetition', 'stalemate', 'insufficient', 'timevsinsufficient', '50move'].includes(result)) {
    return 'draw';
  }
  return 'loss';
}

function readEco(pgn = '') {
  const m = pgn.match(/\[ECO "([^"]+)"\]/);
  return m ? m[1] : '';
}

function readEcoUrl(pgn = '') {
  const m = pgn.match(/\[ECOUrl "([^"]+)"\]/);
  return m ? m[1] : '';
}

function readOpening(ecoUrl = '') {
  if (!ecoUrl) return '';
  const slug = ecoUrl.split('/').pop() || '';
  return slug.replace(/-/g, ' ');
}
