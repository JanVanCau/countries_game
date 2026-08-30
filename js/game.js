// Pure-ish game state: setup, turn generation, scoring. No DOM here.
import { targetPool } from "./geo.js";

const COUNTRIES_PER_TURN = 3;

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// Weighted-random continent pick, biased toward whichever still has the most
// countries left — this drains large pools first so small continents (which
// can only ever field a handful) don't get stranded with 1-2 leftovers.
function pickContinent(remaining) {
  const conts = Object.keys(remaining).filter((c) => remaining[c].length > 0);
  if (!conts.length) return null;
  const rich = conts.filter((c) => remaining[c].length >= COUNTRIES_PER_TURN);
  const pickFrom = rich.length ? rich : conts;
  const total = pickFrom.reduce((s, c) => s + remaining[c].length, 0);
  let r = Math.random() * total;
  for (const c of pickFrom) {
    r -= remaining[c].length;
    if (r <= 0) return c;
  }
  return pickFrom[pickFrom.length - 1];
}

// Build the full schedule of turns up front so "no country repeats" is trivially
// guaranteed and we know in advance if the pool runs short.
function buildTurns(players, rounds, difficulty) {
  const pool = targetPool(difficulty);
  const remaining = {};
  let poolSize = 0;
  for (const c of Object.keys(pool)) {
    remaining[c] = shuffle(pool[c]);
    poolSize += remaining[c].length;
  }
  const turns = [];
  for (let r = 0; r < rounds; r++) {
    for (let p = 0; p < players; p++) {
      const cont = pickContinent(remaining);
      const countries = cont ? remaining[cont].splice(0, COUNTRIES_PER_TURN) : [];
      turns.push({ round: r, player: p, continent: cont, countries });
    }
  }
  return { turns, poolSize };
}

export function createGame({ players, playerNames, rounds, difficulty }) {
  const { turns, poolSize } = buildTurns(players, rounds, difficulty);
  return {
    players,
    playerNames,
    rounds,
    difficulty,
    poolSize,
    scores: new Array(players).fill(0),
    turns,
    index: 0, // current turn index
  };
}

export function currentTurn(game) {
  return game.turns[game.index];
}

export function isFinished(game) {
  return game.index >= game.turns.length;
}

// placements: Map<countryName, resolvedName|null>. Returns per-country results
// and awards points on the game.
export function scoreTurn(game, placements) {
  const turn = currentTurn(game);
  const results = turn.countries.map((name) => ({
    country: name,
    resolved: placements.get(name) ?? null,
    correct: (placements.get(name) ?? null) === name,
  }));
  const gained = results.filter((r) => r.correct).length;
  game.scores[turn.player] += gained;
  return { results, gained };
}

export function advance(game) {
  game.index += 1;
}

export function leaderboard(game) {
  return game.scores
    .map((score, i) => ({ name: game.playerNames[i], score, index: i }))
    .sort((a, b) => b.score - a.score);
}
