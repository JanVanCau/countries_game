// UI, screen flow and drag-to-place interaction.
import {
  loadCountries, featureIndex, resolveCountry, targetPool,
  regionFitFeatures, regionsOf, regionsCentre, anchorOf,
} from "./geo.js";
import { createGlobe } from "./globe.js";
import { createGame, currentTurn, isFinished, scoreTurn, advance, leaderboard } from "./game.js";

const $ = (sel) => document.querySelector(sel);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

const setup = { players: 2, rounds: 5, difficulty: "easy" };
let game = null;
let tokens = [];          // [{name, placed, lonlat}]
let playGlobe = null;     // interactive globe on the play screen
let resultGlobe = null;   // read-back globe on the result screen
let drag = null;          // active drag state (dragging a country name)
let hoverName = null;     // country currently highlighted under the pointer

// ---------- screen switching ----------
const SCREENS = ["setup", "handoff", "play", "result", "final"];
function show(name) {
  for (const s of SCREENS) $("#screen-" + s).hidden = s !== name;
}

// ---------- setup screen ----------
function initSegmented() {
  document.querySelectorAll(".segmented").forEach((group) => {
    const key = group.dataset.group;
    group.querySelectorAll("button").forEach((btn) => {
      btn.addEventListener("click", () => {
        group.querySelectorAll("button").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        const v = btn.dataset.value;
        setup[key] = key === "difficulty" ? v : Number(v);
        if (key === "players") renderNameInputs();
        if (key === "difficulty") renderDifficultyDesc();
        updateWarning();
      });
    });
    // default selection
    const def = key === "difficulty" ? setup.difficulty : String(setup[key]);
    const btn = [...group.querySelectorAll("button")].find((b) => b.dataset.value === def);
    if (btn) btn.classList.add("active");
  });
}

function renderNameInputs() {
  const wrap = $("#player-names");
  wrap.innerHTML = "";
  wrap.appendChild(el("span", "label", "Player names"));
  const row = el("div", "names-row");
  for (let i = 0; i < setup.players; i++) {
    const input = el("input");
    input.type = "text";
    input.placeholder = `Player ${i + 1}`;
    input.maxLength = 16;
    input.dataset.i = i;
    row.appendChild(input);
  }
  wrap.appendChild(row);
}

const REGION_LABELS = {
  easy: "Northern America, Australia/NZ, Western/Northern/Southern Europe, Northern Africa, Western Asia",
  medium: "Eastern Europe, South & Central America, Southern/Central/Eastern/South-Eastern Asia",
  hard: "Sub-Saharan Africa, Caribbean, Melanesia, Polynesia, Micronesia",
};

function poolSizeFor(difficulty) {
  const pool = targetPool(difficulty);
  return Object.values(pool).reduce((s, arr) => s + arr.length, 0);
}

function renderDifficultyDesc() {
  $("#difficulty-desc").textContent = REGION_LABELS[setup.difficulty];
}

function updateWarning() {
  const need = setup.players * setup.rounds * 3;
  const have = poolSizeFor(setup.difficulty);
  const w = $("#setup-warning");
  if (need > have) {
    w.hidden = false;
    w.textContent = `Heads up: this setup needs ${need} countries but only ${have} exist at ${setup.difficulty} difficulty. Some later turns will have fewer (or no) countries.`;
  } else {
    w.hidden = true;
  }
}

function readPlayerNames() {
  const names = [];
  document.querySelectorAll("#player-names input").forEach((inp) => {
    const i = Number(inp.dataset.i);
    names[i] = inp.value.trim() || `Player ${i + 1}`;
  });
  return names;
}

// ---------- scoreboard ----------
function renderScoreboard() {
  const sb = $("#scoreboard");
  if (!game) { sb.hidden = true; return; }
  sb.hidden = false;
  sb.innerHTML = "";
  const active = currentTurn(game)?.player;
  game.scores.forEach((score, i) => {
    const chip = el("div", "sb-chip" + (i === active ? " active" : ""));
    chip.appendChild(el("span", "sb-name", game.playerNames[i]));
    chip.appendChild(el("span", "sb-score", String(score)));
    sb.appendChild(chip);
  });
}

// ---------- handoff ----------
function showHandoff() {
  if (isFinished(game)) return showFinal();
  const turn = currentTurn(game);
  renderScoreboard();
  $("#handoff-round").textContent = `Round ${turn.round + 1} of ${game.rounds}`;
  $("#handoff-player").textContent = game.playerNames[turn.player];
  const list = $("#handoff-countries");
  list.innerHTML = "";
  const btn = $("#handoff-btn");
  if (turn.countries.length === 0) {
    list.appendChild(el("li", "muted", "No countries left to place — this turn is skipped."));
    btn.textContent = "Continue →";
  } else {
    turn.countries.forEach((c) => list.appendChild(el("li", null, c)));
    btn.textContent = "I'm ready →";
  }
  show("handoff");
}

$("#handoff-btn").addEventListener("click", () => {
  const turn = currentTurn(game);
  if (turn.countries.length === 0) {
    // skip: score an empty turn and move on
    scoreTurn(game, new Map());
    advance(game);
    showHandoff();
  } else {
    startPlay();
  }
});

// ---------- globes ----------
function getPlayGlobe() {
  if (!playGlobe) {
    playGlobe = createGlobe({
      canvas: $("#map"),
      wrap: $("#map-wrap"),
      pinLayer: $("#pin-layer"),
    });
    playGlobe.setFeatures(featureIndex());
    // a name being dragged has to re-evaluate its target when the view moves
    playGlobe.onViewChange(() => { if (drag) refreshHover(); });
  }
  return playGlobe;
}

function getResultGlobe() {
  if (!resultGlobe) {
    resultGlobe = createGlobe({
      canvas: $("#result-map"),
      wrap: $("#result-map-wrap"),
      pinLayer: $("#result-pin-layer"),
    });
    resultGlobe.setFeatures(featureIndex());
  }
  return resultGlobe;
}

// Point the globe at the region a turn is asking about: centred on it, zoomed
// so it fills the frame, and the same opening view every time that region comes
// up. Reached with a short swing, so it's clear where on Earth we've landed.
function frameRegions(globe, regions, { extra = [], fly = true } = {}) {
  const fit = regionFitFeatures(regions);
  const cam = fit.length
    ? globe.cameraFor([...fit, ...extra])
    : { lon: 0, lat: 15, zoom: 1 };
  if (!fly) {
    globe.setCamera(cam);
    globe.setHome(cam);
    return;
  }
  // set off from a wider view to one side, so the move reads as travel
  globe.setCamera({ lon: cam.lon - 42, lat: cam.lat * 0.4, zoom: Math.min(cam.zoom, 1.15) }, { silent: true });
  globe.flyTo(cam, { duration: 820 });
}

// What the badge calls the view: the region itself when a turn draws on just
// one (most do), otherwise the continent its regions share.
function regionLabel(regions, continent) {
  return regions.length === 1 ? regions[0] : continent;
}

// ---------- play ----------
function startPlay() {
  const turn = currentTurn(game);
  const regions = regionsOf(turn.countries);
  tokens = turn.countries.map((name) => ({ name, placed: false, lonlat: null }));
  hoverName = null;
  renderScoreboard();
  $("#play-meta").textContent = `${game.playerNames[turn.player]} · Round ${turn.round + 1}/${game.rounds}`;
  $("#play-region").textContent = regionLabel(regions, turn.continent);
  show("play");
  // build the view after layout, so the wrap has its real size
  requestAnimationFrame(() => {
    const g = getPlayGlobe();
    g.resize();
    g.setState({ focus: turn.continent, filled: new Set(), answers: new Set(), hover: null, guides: [] });
    frameRegions(g, regions, { fly: true });
    renderTokens();
    updateSubmit();
  });
}

function renderTokens() {
  const tray = $("#tray");
  const pinLayer = $("#pin-layer");
  const g = getPlayGlobe();
  tray.innerHTML = "";
  pinLayer.innerHTML = "";
  const pins = [];
  for (const t of tokens) {
    if (t.placed) {
      const pin = el("div", "pin", t.name);
      pin.dataset.name = t.name;
      pin.addEventListener("pointerdown", (e) => startDrag(e, t));
      pinLayer.appendChild(pin);
      pins.push({ lonlat: t.lonlat, node: pin });
    } else {
      const chip = el("div", "chip", t.name);
      chip.dataset.name = t.name;
      chip.addEventListener("pointerdown", (e) => startDrag(e, t));
      tray.appendChild(chip);
    }
  }
  g.setPins(pins);
  updateFilled();
}

// Keep every country that currently holds a placed name filled yellow, so it's
// clear at a glance which countries have already been answered.
function updateFilled() {
  if (!playGlobe) return;
  const filled = new Set();
  for (const t of tokens) {
    if (!t.placed) continue;
    const name = resolveCountry(t.lonlat);
    if (name) filled.add(name);
  }
  playGlobe.setState({ filled });
}

function updateSubmit() {
  $("#submit-btn").disabled = !tokens.every((t) => t.placed);
}

// ---------- drag ----------
// Remove any lingering drag ghosts (belt-and-braces against a drag that was
// interrupted — e.g. by pointercancel — before it could clean up after itself).
function clearGhosts() {
  document.querySelectorAll(".chip.ghost").forEach((g) => g.remove());
}

// Highlight at most one country at a time: the one the pointer is currently over.
function setHover(name) {
  if (name === hoverName) return;
  hoverName = name;
  playGlobe.setState({ hover: name });
}

function startDrag(e, token) {
  e.preventDefault();
  if (drag) return; // ignore a second pointer while a drag is in flight
  clearGhosts();
  const ghost = el("div", "chip ghost", token.name);
  document.body.appendChild(ghost);
  drag = { token, ghost, event: e };
  playGlobe.suspend(true);
  moveGhost(e);
  window.addEventListener("pointermove", onDragMove);
  window.addEventListener("pointerup", onDragUp);
  window.addEventListener("pointercancel", onDragCancel);
}

function moveGhost(e) {
  drag.ghost.style.left = e.clientX + "px";
  drag.ghost.style.top = e.clientY + "px";
}

function endDrag() {
  clearGhosts();
  setHover(null);
  drag = null;
  playGlobe.suspend(false);
  window.removeEventListener("pointermove", onDragMove);
  window.removeEventListener("pointerup", onDragUp);
  window.removeEventListener("pointercancel", onDragCancel);
}

// Which country would this drop land on? Also called after a zoom, since the
// globe can move under a stationary pointer.
function refreshHover() {
  if (!drag) return;
  const lonlat = playGlobe.eventLonLat(drag.event);
  setHover(lonlat ? resolveCountry(lonlat) : null);
}

function onDragMove(e) {
  if (!drag) return;
  drag.event = e;
  moveGhost(e);
  refreshHover();
}

function onDragUp(e) {
  if (!drag) return;
  const { token } = drag;
  const lonlat = playGlobe.eventLonLat(e);
  if (lonlat) {
    token.placed = true;
    token.lonlat = lonlat;
  } else {
    // dropped off the globe -> send back to tray
    token.placed = false;
    token.lonlat = null;
  }
  endDrag();
  renderTokens();
  updateSubmit();
}

// A cancelled drag (touch/trackpad gesture interrupted the pointer) leaves the
// token exactly where it was — just tear down the ghost and listeners.
function onDragCancel() {
  if (!drag) return;
  endDrag();
  renderTokens();
}

// ---------- globe controls ----------
$("#zoom-in").addEventListener("click", () => { playGlobe?.stopAnim(); playGlobe?.zoomBy(1.6); });
$("#zoom-out").addEventListener("click", () => { playGlobe?.stopAnim(); playGlobe?.zoomBy(1 / 1.6); });
$("#zoom-reset").addEventListener("click", () => playGlobe?.goHome());
$("#result-zoom-in").addEventListener("click", () => { resultGlobe?.stopAnim(); resultGlobe?.zoomBy(1.6); });
$("#result-zoom-out").addEventListener("click", () => { resultGlobe?.stopAnim(); resultGlobe?.zoomBy(1 / 1.6); });
$("#result-zoom-reset").addEventListener("click", () => resultGlobe?.goHome());

// ---------- submit / result ----------
$("#submit-btn").addEventListener("click", () => {
  const placements = new Map();
  for (const t of tokens) {
    placements.set(t.name, t.placed ? resolveCountry(t.lonlat) : null);
  }
  const { results, gained } = scoreTurn(game, placements);
  showResult(results, gained);
});

function showResult(results, gained) {
  const turn = currentTurn(game);
  renderScoreboard();
  $("#result-meta").textContent = `${game.playerNames[turn.player]} · Round ${turn.round + 1}/${game.rounds}`;
  $("#result-score").textContent = `+${gained} point${gained === 1 ? "" : "s"}`;
  show("result");
  requestAnimationFrame(() => {
    const g = getResultGlobe();
    g.resize();

    // dashed links from a wrong drop to where the country actually is
    const guides = [];
    for (const t of tokens) {
      if (!t.placed) continue;
      const res = results.find((r) => r.country === t.name);
      if (res?.correct) continue;
      const c = anchorOf(t.name);
      if (c) guides.push({ from: t.lonlat, to: c });
    }
    g.setState({
      focus: turn.continent,
      answers: new Set(turn.countries),
      filled: new Set(),
      hover: null,
      guides,
    });

    // widen the opening view to take in drops and answers that sit outside the
    // region — but not one on the far side of the planet, which would zoom the
    // whole thing out to a dot
    const regions = regionsOf(turn.countries);
    const centre = regionsCentre(regions);
    const extra = [];
    const include = (ll) => {
      if (!ll) return;
      if (centre && d3.geoDistance(ll, centre) > 1.0) return;           // ~57°
      extra.push({ type: "Feature", properties: {}, geometry: { type: "Point", coordinates: ll } });
    };
    for (const t of tokens) if (t.placed) include(t.lonlat);
    for (const name of turn.countries) include(anchorOf(name));
    frameRegions(g, regions, { extra, fly: false });

    // pins showing where the player dropped each name
    const pinLayer = $("#result-pin-layer");
    pinLayer.innerHTML = "";
    const pins = [];
    for (const t of tokens) {
      if (!t.placed) continue;
      const res = results.find((r) => r.country === t.name);
      const pin = el("div", "pin " + (res.correct ? "correct" : "wrong"), t.name);
      pinLayer.appendChild(pin);
      pins.push({ lonlat: t.lonlat, node: pin });
    }
    g.setPins(pins);

    // result list
    const list = $("#result-list");
    list.innerHTML = "";
    for (const r of results) {
      const li = el("li", r.correct ? "ok" : "bad");
      li.appendChild(el("span", "mark", r.correct ? "✓" : "✗"));
      li.appendChild(el("span", "res-name", r.country));
      if (!r.correct) {
        const where = r.resolved ? `placed on ${r.resolved}` : "not on any country";
        li.appendChild(el("span", "res-note", where));
      }
      list.appendChild(li);
    }
  });
}

$("#next-btn").addEventListener("click", () => {
  advance(game);
  showHandoff();
});

// ---------- final ----------
function showFinal() {
  renderScoreboard();
  const board = $("#final-board");
  board.innerHTML = "";
  const ranked = leaderboard(game);
  const top = ranked[0].score;
  ranked.forEach((row) => {
    const li = el("li", row.score === top ? "winner" : null);
    li.appendChild(el("span", "fb-name", row.name));
    li.appendChild(el("span", "fb-score", `${row.score} pts`));
    board.appendChild(li);
  });
  show("final");
}

$("#again-btn").addEventListener("click", () => {
  game = null;
  renderScoreboard();
  show("setup");
});

// ---------- start ----------
$("#start-btn").addEventListener("click", () => {
  const names = readPlayerNames();
  game = createGame({ players: setup.players, playerNames: names, rounds: setup.rounds, difficulty: setup.difficulty });
  showHandoff();
});

// Re-fit both globes on resize; the camera is stored in lon/lat/zoom, so the
// view survives — only the pixel radius of the globe changes.
let resizeTimer = null;
window.addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    const turn = game && !isFinished(game) ? currentTurn(game) : null;
    const fit = turn ? regionFitFeatures(regionsOf(turn.countries)) : [];
    for (const g of [playGlobe, resultGlobe]) {
      if (!g) continue;
      g.resize();
      if (fit.length) g.setHome(g.cameraFor(fit));
    }
  }, 150);
});

// ---------- boot ----------
(async function boot() {
  await loadCountries();
  initSegmented();
  renderNameInputs();
  renderDifficultyDesc();
  updateWarning();
  show("setup");
})();
