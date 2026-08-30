// UI, screen flow and drag-to-place interaction.
import { loadCountries, buildStage, resolveCountry, continentFeatures, targetPool } from "./geo.js";
import { createGame, currentTurn, isFinished, scoreTurn, advance, leaderboard } from "./game.js";

const $ = (sel) => document.querySelector(sel);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

const setup = { players: 2, rounds: 5, difficulty: "easy" };
let game = null;
let tokens = [];          // [{name, placed, lonlat}]
let mapCtx = null;        // {continent, projection, stage, view:{scale,tx,ty}}
let drag = null;          // active drag state (dragging a country name)
let pan = null;           // active map-pan state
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
  leaderboard(game); // (no-op ordering here; we show in player order)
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

// ---------- play ----------
function mapSize(wrap) {
  const r = wrap.getBoundingClientRect();
  return { width: Math.round(r.width), height: Math.round(r.height) };
}

function drawBasemap(svg, stage, continent, wrapW, wrapH, { answerNames = [] } = {}) {
  const { projection, path, w, h } = buildStage(continent, wrapW, wrapH);
  stage.style.width = w + "px";
  stage.style.height = h + "px";
  svg.setAttribute("width", w);
  svg.setAttribute("height", h);
  svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
  svg.innerHTML = "";
  const answers = new Set(answerNames);
  for (const f of continentFeatures(continent)) {
    const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
    p.setAttribute("d", path(f) || "");
    let cls = "country";
    if (!f.properties.target) cls += " ctx";
    if (answers.has(f.properties.name)) cls += " answer";
    p.setAttribute("class", cls);
    p.dataset.name = f.properties.name;
    const c = path.centroid(f);
    if (Number.isFinite(c[0]) && Number.isFinite(c[1])) {
      p.dataset.cx = c[0].toFixed(1);
      p.dataset.cy = c[1].toFixed(1);
    }
    svg.appendChild(p);
  }
  return { projection, w, h };
}

function startPlay() {
  const turn = currentTurn(game);
  tokens = turn.countries.map((name) => ({ name, placed: false, lonlat: null }));
  renderScoreboard();
  $("#play-meta").textContent = `${game.playerNames[turn.player]} · Round ${turn.round + 1}/${game.rounds}`;
  $("#play-region").textContent = turn.continent;
  show("play");
  // draw after layout so the wrap has its real size
  requestAnimationFrame(() => {
    const { width, height } = mapSize($("#map-wrap"));
    const { projection } = drawBasemap($("#map"), $("#map-stage"), turn.continent, width, height);
    mapCtx = { continent: turn.continent, projection, stage: $("#map-stage"), view: { scale: 1, tx: 0, ty: 0 } };
    applyView();
    renderTokens();
    updateSubmit();
  });
}

function renderTokens() {
  const tray = $("#tray");
  const pinLayer = $("#pin-layer");
  tray.innerHTML = "";
  pinLayer.innerHTML = "";
  for (const t of tokens) {
    if (t.placed) {
      const [x, y] = mapCtx.projection(t.lonlat) || [0, 0];
      const pin = el("div", "pin", t.name);
      pin.style.left = x + "px";
      pin.style.top = y + "px";
      pin.dataset.name = t.name;
      pin.addEventListener("pointerdown", (e) => startDrag(e, t));
      pinLayer.appendChild(pin);
    } else {
      const chip = el("div", "chip", t.name);
      chip.dataset.name = t.name;
      chip.addEventListener("pointerdown", (e) => startDrag(e, t));
      tray.appendChild(chip);
    }
  }
  updateFilled();
}

// Keep every country that currently holds a placed name filled yellow, so it's
// clear at a glance which countries have already been answered.
function updateFilled() {
  if (!mapCtx) return;
  const filled = new Set();
  for (const t of tokens) {
    if (!t.placed) continue;
    const name = resolveCountry(mapCtx.continent, mapCtx.projection, t.lonlat);
    if (name) filled.add(name);
  }
  $("#map").querySelectorAll("path.country").forEach((p) => {
    p.classList.toggle("filled", filled.has(p.dataset.name));
  });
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
// Passing null clears the highlight. Reverts to white/context fill automatically.
function setHover(name) {
  if (name === hoverName) return;
  hoverName = name;
  $("#map").querySelectorAll("path.country").forEach((p) => {
    p.classList.toggle("hover", name != null && p.dataset.name === name);
  });
}

// Convert a pointer event to a lon/lat on the map, honouring the current
// zoom/pan transform. Returns null if the pointer isn't over the visible map.
function pointerLonLat(e) {
  const st = mapCtx.stage.getBoundingClientRect();
  const wrap = $("#map-wrap").getBoundingClientRect();
  const left = Math.max(st.left, wrap.left), right = Math.min(st.right, wrap.right);
  const top = Math.max(st.top, wrap.top), bottom = Math.min(st.bottom, wrap.bottom);
  if (e.clientX < left || e.clientX > right || e.clientY < top || e.clientY > bottom) return null;
  const s = mapCtx.view.scale;
  const lonlat = mapCtx.projection.invert([(e.clientX - st.left) / s, (e.clientY - st.top) / s]);
  if (!lonlat || !Number.isFinite(lonlat[0]) || !Number.isFinite(lonlat[1])) return null;
  return lonlat;
}

function startDrag(e, token) {
  e.preventDefault();
  if (drag) return; // ignore a second pointer while a drag is in flight
  clearGhosts();
  const ghost = el("div", "chip ghost", token.name);
  document.body.appendChild(ghost);
  drag = { token, ghost };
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
  window.removeEventListener("pointermove", onDragMove);
  window.removeEventListener("pointerup", onDragUp);
  window.removeEventListener("pointercancel", onDragCancel);
}

function onDragMove(e) {
  if (!drag) return;
  moveGhost(e);
  // live-highlight whichever country the drop point would land on
  const lonlat = pointerLonLat(e);
  setHover(lonlat ? resolveCountry(mapCtx.continent, mapCtx.projection, lonlat) : null);
}

function onDragUp(e) {
  if (!drag) return;
  const { token } = drag;
  const lonlat = pointerLonLat(e);
  if (lonlat) {
    token.placed = true;
    token.lonlat = lonlat;
  } else {
    // dropped outside the map -> send back to tray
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

// ---------- zoom & pan ----------
// The whole stage (svg + pins) is scaled/translated with a CSS transform, so
// pins stay glued to their countries for free. Drop-point maths divides by the
// scale (see pointerLonLat) to stay in the projection's own coordinate space.
const MIN_SCALE = 1, MAX_SCALE = 8;

function applyView() {
  if (!mapCtx) return;
  const { view, stage } = mapCtx;
  stage.style.transform = `translate(${view.tx}px, ${view.ty}px) scale(${view.scale})`;
  // pins live inside the scaled stage; the inverse factor keeps them screen-sized
  stage.style.setProperty("--inv", 1 / view.scale);
}

// Keep the map from being panned off into empty space.
function clampPan() {
  if (!mapCtx) return;
  const wrap = $("#map-wrap").getBoundingClientRect();
  const st = mapCtx.stage.getBoundingClientRect();
  let dx = 0, dy = 0;
  if (st.width <= wrap.width) {
    if (st.left < wrap.left) dx = wrap.left - st.left;
    else if (st.right > wrap.right) dx = wrap.right - st.right;
  } else {
    if (st.left > wrap.left) dx = wrap.left - st.left;
    else if (st.right < wrap.right) dx = wrap.right - st.right;
  }
  if (st.height <= wrap.height) {
    if (st.top < wrap.top) dy = wrap.top - st.top;
    else if (st.bottom > wrap.bottom) dy = wrap.bottom - st.bottom;
  } else {
    if (st.top > wrap.top) dy = wrap.top - st.top;
    else if (st.bottom < wrap.bottom) dy = wrap.bottom - st.bottom;
  }
  if (dx || dy) { mapCtx.view.tx += dx; mapCtx.view.ty += dy; applyView(); }
}

// Zoom around a fixed screen point (cx, cy) so it stays under the cursor.
function zoomAt(cx, cy, factor) {
  if (!mapCtx) return;
  const v = mapCtx.view;
  const next = Math.max(MIN_SCALE, Math.min(MAX_SCALE, v.scale * factor));
  if (next === v.scale) return;
  const st = mapCtx.stage.getBoundingClientRect();
  const ratio = next / v.scale;
  v.tx += (cx - st.left) * (1 - ratio);
  v.ty += (cy - st.top) * (1 - ratio);
  v.scale = next;
  applyView();
  clampPan();
}

function zoomFromButton(factor) {
  const wrap = $("#map-wrap").getBoundingClientRect();
  zoomAt(wrap.left + wrap.width / 2, wrap.top + wrap.height / 2, factor);
}

function resetView() {
  if (!mapCtx) return;
  mapCtx.view = { scale: 1, tx: 0, ty: 0 };
  applyView();
}

$("#zoom-in").addEventListener("click", () => zoomFromButton(1.5));
$("#zoom-out").addEventListener("click", () => zoomFromButton(1 / 1.5));
$("#zoom-reset").addEventListener("click", resetView);

$("#map-wrap").addEventListener("wheel", (e) => {
  if ($("#screen-play").hidden || !mapCtx) return;
  e.preventDefault();
  zoomAt(e.clientX, e.clientY, e.deltaY < 0 ? 1.12 : 1 / 1.12);
}, { passive: false });

// Pan by dragging empty map (not a pin, not the zoom buttons, not mid name-drag).
$("#map-wrap").addEventListener("pointerdown", (e) => {
  if ($("#screen-play").hidden || !mapCtx || drag) return;
  if (e.target.closest(".pin") || e.target.closest(".zoom-controls")) return;
  pan = { x: e.clientX, y: e.clientY, tx: mapCtx.view.tx, ty: mapCtx.view.ty };
  $("#map-wrap").classList.add("panning");
  window.addEventListener("pointermove", onPanMove);
  window.addEventListener("pointerup", onPanEnd);
  window.addEventListener("pointercancel", onPanEnd);
});

function onPanMove(e) {
  if (!pan) return;
  mapCtx.view.tx = pan.tx + (e.clientX - pan.x);
  mapCtx.view.ty = pan.ty + (e.clientY - pan.y);
  applyView();
}

function onPanEnd() {
  pan = null;
  $("#map-wrap").classList.remove("panning");
  clampPan();
  window.removeEventListener("pointermove", onPanMove);
  window.removeEventListener("pointerup", onPanEnd);
  window.removeEventListener("pointercancel", onPanEnd);
}

// ---------- submit / result ----------
$("#submit-btn").addEventListener("click", () => {
  const placements = new Map();
  for (const t of tokens) {
    placements.set(t.name, t.placed ? resolveCountry(mapCtx.continent, mapCtx.projection, t.lonlat) : null);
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
    const { width, height } = mapSize($("#result-map-wrap"));
    const { projection } = drawBasemap($("#result-map"), $("#result-stage"), turn.continent, width, height, { answerNames: turn.countries });
    // pins showing where the player dropped each name
    const pinLayer = $("#result-pin-layer");
    pinLayer.innerHTML = "";
    for (const t of tokens) {
      if (!t.placed) continue;
      const res = results.find((r) => r.country === t.name);
      const [x, y] = projection(t.lonlat) || [0, 0];
      const pin = el("div", "pin " + (res.correct ? "correct" : "wrong"), t.name);
      pin.style.left = x + "px";
      pin.style.top = y + "px";
      pinLayer.appendChild(pin);
    }
    // result list
    const list = $("#result-list");
    list.innerHTML = "";
    for (const r of results) {
      const li = el("li", r.correct ? "ok" : "bad");
      li.appendChild(el("span", "mark", r.correct ? "✓" : "✗"));
      const txt = el("span", "res-name", r.country);
      li.appendChild(txt);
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

// redraw current map on resize (pins reposition from stored lon/lat)
let resizeTimer = null;
window.addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    if (!$("#screen-play").hidden && mapCtx) {
      const { width, height } = mapSize($("#map-wrap"));
      const { projection } = drawBasemap($("#map"), $("#map-stage"), mapCtx.continent, width, height);
      mapCtx = { ...mapCtx, projection, view: { scale: 1, tx: 0, ty: 0 } };
      applyView();
      hoverName = null;
      renderTokens();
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
