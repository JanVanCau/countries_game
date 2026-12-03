// A Google-Earth-like interactive globe.
//
// One orthographic projection drawn on a <canvas>: drag to spin, wheel/pinch to
// zoom (anchored on the pointer), double-click to zoom in, and `flyTo` to frame
// a region. The camera is a point on the sphere (lon/lat) plus a zoom factor;
// north always stays up, so the map never ends up disorientingly tilted.
//
// Relies on the global `d3` (vendored).

const PAD = 8;                 // px of breathing room around the globe at zoom 1
const MIN_ZOOM = 1;            // 1 = whole globe fits the viewport
const MAX_ZOOM = 80;           // enough that San Marino and Monaco are hittable
const MIN_COS_LAT = 0.15;      // stops longitude spin exploding at the poles
const MIN_LAND_PX = 4;         // smallest a country is ever drawn (see drawBatch)
const HALF_PI = Math.PI / 2;
const DEG = 180 / Math.PI;
const RAD = Math.PI / 180;

const COLORS = {
  space: "#0b1220",
  ocean: "#1c4f7c",
  oceanLimb: "#0e2a45",
  glow: "rgba(120, 180, 255, 0.55)",
  graticule: "rgba(255, 255, 255, 0.14)",
  land: "#f7f9fb",
  landCtx: "#cdd6df",          // land outside the region being asked about
  border: "#2b3440",
  answer: "#86efac",
  answerLine: "#15803d",
  filled: "#fde68a",
  filledLine: "#b45309",
  hover: "#fcd34d",
  hoverLine: "#b45309",
  sphereLine: "rgba(255,255,255,0.35)",
  guide: "rgba(220, 38, 38, 0.9)",
};

function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
function wrapLon(lon) { return ((lon + 540) % 360) - 180; }
function easeInOut(t) { return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; }

export function createGlobe({ canvas, wrap, pinLayer = null }) {
  const projection = d3.geoOrthographic().clipAngle(90);
  const ctx = canvas.getContext("2d");
  const path = d3.geoPath(projection, ctx);
  const graticule = d3.geoGraticule10();
  const sphere = { type: "Sphere" };

  let features = [];              // the shared index from geo.featureIndex()
  let focusCont = null;           // continent drawn as "in play" (white)
  let filled = new Set();         // countries holding a placed name
  let answers = new Set();        // correct locations (result screen)
  let hover = null;               // country under the pointer
  let guides = [];                // [{from:[lon,lat], to:[lon,lat]}] result-screen links
  let cam = { lon: 0, lat: 20, zoom: 1 };
  let home = { ...cam };          // what the reset button returns to
  let size = { w: 300, h: 300, base: 140 };
  let frame = null;               // pending rAF
  let anim = null;                // running flyTo
  let pins = [];                  // [{lonlat, node}]
  let onChange = null;

  // ---------- camera ----------
  function applyCamera() {
    projection
      .rotate([-cam.lon, -cam.lat, 0])
      .scale(size.base * cam.zoom)
      .translate([size.w / 2, size.h / 2]);
  }

  function setCamera(next, { silent = false } = {}) {
    cam.lon = wrapLon(next.lon ?? cam.lon);
    cam.lat = clamp(next.lat ?? cam.lat, -90, 90);
    cam.zoom = clamp(next.zoom ?? cam.zoom, MIN_ZOOM, MAX_ZOOM);
    applyCamera();
    if (!silent && onChange) onChange(view());
    schedule();
  }

  function view() { return { ...cam, min: MIN_ZOOM, max: MAX_ZOOM }; }

  // Move the globe by a pixel offset, as if the surface were dragged.
  function panBy(dx, dy) {
    const s = projection.scale();
    const cos = Math.max(MIN_COS_LAT, Math.cos(cam.lat * RAD));
    setCamera({
      lon: cam.lon - (dx / s) * DEG / cos,
      lat: cam.lat + (dy / s) * DEG,
    });
  }

  // the on-screen hint has served its purpose once the globe has been moved
  function markTouched() { wrap.classList.add("globe-touched"); }

  // ---------- coordinate helpers ----------
  function insideDisc(px, py) {
    const [tx, ty] = projection.translate();
    const dx = px - tx, dy = py - ty;
    return dx * dx + dy * dy <= projection.scale() * projection.scale();
  }

  // Screen point (relative to the canvas) -> [lon, lat], or null off the globe.
  function screenToLonLat(px, py) {
    if (!insideDisc(px, py)) return null;
    const ll = projection.invert([px, py]);
    if (!ll || !Number.isFinite(ll[0]) || !Number.isFinite(ll[1])) return null;
    return [wrapLon(ll[0]), ll[1]];
  }

  // Pointer event -> [lon, lat], or null when it's off the globe or outside the
  // canvas (which is how a dropped name knows to go back to the tray).
  function eventLonLat(e) {
    const r = canvas.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    if (x < 0 || y < 0 || x > r.width || y > r.height) return null;
    return screenToLonLat(x, y);
  }

  function isVisible(lonlat) {
    return d3.geoDistance(lonlat, [cam.lon, cam.lat]) < HALF_PI - 1e-6;
  }

  // [lon, lat] -> screen point, or null when it's on the far side.
  function lonLatToScreen(lonlat) {
    if (!isVisible(lonlat)) return null;
    const p = projection(lonlat);
    return p && Number.isFinite(p[0]) ? p : null;
  }

  // Zoom keeping the surface point under (px, py) pinned there. The camera model
  // has no closed-form inverse, so nudge it with a couple of pan iterations.
  function zoomAt(px, py, factor) {
    markTouched();
    const anchor = screenToLonLat(px, py);
    const before = cam.zoom;
    setCamera({ zoom: cam.zoom * factor }, { silent: true });
    if (cam.zoom !== before && anchor) {
      for (let i = 0; i < 4; i++) {
        const p = lonLatToScreen(anchor);
        if (!p) break;
        const ex = px - p[0], ey = py - p[1];
        if (Math.abs(ex) < 0.4 && Math.abs(ey) < 0.4) break;
        panBy(ex, ey);
      }
    }
    if (onChange) onChange(view());
    schedule();
  }

  function zoomBy(factor) { zoomAt(size.w / 2, size.h / 2, factor); }

  // ---------- framing ----------
  // Camera that fits `fitFeatures` in the viewport, centred on them.
  function cameraFor(fitFeatures, { pad = 22, maxZoom = 14 } = {}) {
    const fc = { type: "FeatureCollection", features: fitFeatures };
    const [[x0, y0], [x1, y1]] = d3.geoBounds(fc);
    let lo = x0, hi = x1;
    if (hi < lo) hi += 360;                       // crosses the antimeridian
    const lon = wrapLon((lo + hi) / 2);
    const lat = clamp((y0 + y1) / 2, -80, 80);

    // Measure the region at unit scale from the centred camera, then pick the
    // zoom that fits it symmetrically (so the camera point stays screen-centre).
    const saveRot = projection.rotate(), saveScale = projection.scale(), saveT = projection.translate();
    projection.rotate([-lon, -lat, 0]).scale(1).translate([0, 0]);
    const b = d3.geoPath(projection).bounds(fc);
    projection.rotate(saveRot).scale(saveScale).translate(saveT);

    const halfW = Math.max(Math.abs(b[0][0]), Math.abs(b[1][0]), 1e-6);
    const halfH = Math.max(Math.abs(b[0][1]), Math.abs(b[1][1]), 1e-6);
    const usableW = Math.max(40, size.w / 2 - pad), usableH = Math.max(40, size.h / 2 - pad);
    const scale = Math.min(usableW / halfW, usableH / halfH);
    return { lon, lat, zoom: clamp(scale / size.base, MIN_ZOOM, maxZoom) };
  }

  // Animate to a camera (a short Google-Earth-style swing).
  function flyTo(target, { duration = 900, setHome: markHome = true } = {}) {
    if (markHome) home = { ...target };
    if (anim) { cancelAnimationFrame(anim.raf); anim = null; }
    const from = { ...cam };
    const interp = d3.geoInterpolate([from.lon, from.lat], [target.lon, target.lat]);
    const dist = d3.geoDistance([from.lon, from.lat], [target.lon, target.lat]);
    if (duration <= 0 || (dist < 0.02 && Math.abs(from.zoom - target.zoom) < 0.05)) {
      setCamera(target);
      return;
    }
    const t0 = performance.now();
    const step = (now) => {
      const t = Math.min(1, (now - t0) / duration);
      const e = easeInOut(t);
      const [lon, lat] = interp(e);
      // dip out and back in so the far side of the swing isn't a blur
      const arc = 1 - 0.35 * Math.min(1, dist) * Math.sin(Math.PI * t);
      setCamera({ lon, lat, zoom: (from.zoom + (target.zoom - from.zoom) * e) * arc }, { silent: true });
      if (t < 1 && anim) anim.raf = requestAnimationFrame(step);
      else { anim = null; setCamera(target); }
    };
    anim = { raf: requestAnimationFrame(step) };
  }

  function stopAnim() {
    if (anim) { cancelAnimationFrame(anim.raf); anim = null; }
  }

  function goHome() { stopAnim(); flyTo(home, { duration: 550, setHome: false }); }

  // ---------- data ----------
  // `index` comes from geo.featureIndex(): each entry carries the feature plus
  // the centroid and angular radius that culling and hit-testing need.
  function setFeatures(index) {
    features = index;
    schedule();
  }

  function setState({ focus, filled: fill, answers: ans, hover: hov, guides: gd } = {}) {
    if (focus !== undefined) focusCont = focus;
    if (fill !== undefined) filled = fill;
    if (ans !== undefined) answers = ans;
    if (hov !== undefined) hover = hov;
    if (gd !== undefined) guides = gd;
    schedule();
  }

  // ---------- pins ----------
  // Pins are DOM nodes overlaid on the canvas; they're repositioned every frame
  // from their lon/lat, and hidden when they swing round the back of the globe.
  function setPins(list) {
    pins = list;
    placePins();
  }

  function placePins() {
    if (!pinLayer) return;
    for (const p of pins) {
      const s = lonLatToScreen(p.lonlat);
      if (!s || s[0] < -40 || s[1] < -40 || s[0] > size.w + 40 || s[1] > size.h + 40) {
        p.node.style.visibility = "hidden";
      } else {
        p.node.style.visibility = "visible";
        p.node.style.left = s[0] + "px";
        p.node.style.top = s[1] + "px";
      }
    }
  }

  // ---------- rendering ----------
  function schedule() {
    if (frame) return;
    frame = requestAnimationFrame(() => { frame = null; draw(); });
  }

  function drawSphereBackdrop() {
    const [tx, ty] = projection.translate();
    const r = projection.scale();
    // atmosphere halo, only worth drawing while the limb is on screen
    if (r < Math.max(size.w, size.h)) {
      const glow = ctx.createRadialGradient(tx, ty, r * 0.985, tx, ty, r * 1.13);
      glow.addColorStop(0, COLORS.glow);
      glow.addColorStop(1, "rgba(120, 180, 255, 0)");
      ctx.beginPath();
      ctx.arc(tx, ty, r * 1.14, 0, 2 * Math.PI);
      ctx.fillStyle = glow;
      ctx.fill();
    }
    // ocean, shaded towards the limb so the sphere reads as a sphere
    const sea = ctx.createRadialGradient(tx - r * 0.25, ty - r * 0.3, r * 0.05, tx, ty, r * 1.05);
    sea.addColorStop(0, "#2f7fb5");
    sea.addColorStop(0.55, COLORS.ocean);
    sea.addColorStop(1, COLORS.oceanLimb);
    ctx.beginPath();
    path(sphere);
    ctx.fillStyle = sea;
    ctx.fill();
  }

  // One path per country. Collecting them into a single giant path instead
  // measures slower: the rasterizer ends up walking every edge for every
  // scanline of a path that spans the whole canvas.
  //
  // A country smaller than a few pixels also gets a dot at its main landmass,
  // the way an atlas gives every island a minimum symbol size. Without it a
  // region like Micronesia draws as blank ocean, and Nauru is a country you
  // cannot see until you have already found it.
  function drawBatch(entries, fill, stroke, width) {
    ctx.fillStyle = fill;
    ctx.strokeStyle = stroke;
    ctx.lineWidth = width;
    for (const e of entries) {
      ctx.beginPath();
      path(e.feature);
      if (2 * Math.sin(e.pointRadius / 2) * projection.scale() < MIN_LAND_PX) {
        const p = lonLatToScreen(e.point);
        if (p) { ctx.moveTo(p[0] + MIN_LAND_PX / 2, p[1]); ctx.arc(p[0], p[1], MIN_LAND_PX / 2, 0, 2 * Math.PI); }
      }
      ctx.fill();
      ctx.stroke();
    }
  }

  // A highlighted country can be a couple of pixels of island. Ring it, so
  // "this is the one you're about to drop on" — or "this is where it was" — is
  // legible without zooming in first.
  function ringIfTiny(entry, colour) {
    const across = 2 * Math.sin(Math.max(entry.pointRadius, 1e-5) / 2) * projection.scale();
    if (across > 5) return;
    const p = lonLatToScreen(entry.point);
    if (!p) return;
    ctx.beginPath();
    ctx.arc(p[0], p[1], 9, 0, 2 * Math.PI);
    ctx.strokeStyle = colour;
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  function onScreen(entry) {
    const d = d3.geoDistance(entry.centroid, [cam.lon, cam.lat]);
    if (d - entry.radius > HALF_PI) return false;      // wholly on the far side
    if (cam.zoom <= 1.2 || d >= HALF_PI) return true;  // whole globe visible, or can't cheaply test
    const p = projection(entry.centroid);
    if (!p || !Number.isFinite(p[0])) return true;
    const r = 2 * Math.sin(entry.radius / 2) * projection.scale() + 4;
    return !(p[0] + r < 0 || p[1] + r < 0 || p[0] - r > size.w || p[1] - r > size.h);
  }

  function draw() {
    const dpr = window.devicePixelRatio || 1;
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size.w, size.h);
    ctx.fillStyle = COLORS.space;
    ctx.fillRect(0, 0, size.w, size.h);

    drawSphereBackdrop();

    ctx.beginPath();
    path(graticule);
    ctx.strokeStyle = COLORS.graticule;
    ctx.lineWidth = 0.6;
    ctx.stroke();

    // base land: the region in play is white, the rest of the world is muted
    const focus = [], other = [], special = [];
    for (const e of features) {
      if (!onScreen(e)) continue;
      if (answers.has(e.name) || filled.has(e.name) || e.name === hover) special.push(e);
      else if (!focusCont || e.cont === focusCont) focus.push(e);
      else other.push(e);
    }
    drawBatch(other, COLORS.landCtx, COLORS.border, 0.55);
    drawBatch(focus, COLORS.land, COLORS.border, 0.55);
    // highlighted countries last so their outline is never overdrawn
    for (const e of special) {
      let fill = COLORS.land, stroke = COLORS.border, w = 1;
      if (answers.has(e.name)) { fill = COLORS.answer; stroke = COLORS.answerLine; }
      if (filled.has(e.name)) { fill = COLORS.filled; stroke = COLORS.filledLine; }
      if (e.name === hover) { fill = COLORS.hover; stroke = COLORS.hoverLine; w = 1.3; }
      drawBatch([e], fill, stroke, w);
      ringIfTiny(e, stroke);
    }

    // result-screen links between a dropped pin and the country it belonged to
    if (guides.length) {
      ctx.save();
      ctx.setLineDash([5, 4]);
      ctx.strokeStyle = COLORS.guide;
      ctx.lineWidth = 1.6;
      for (const g of guides) {
        ctx.beginPath();
        path({ type: "LineString", coordinates: [g.from, g.to] });
        ctx.stroke();
      }
      ctx.restore();
    }

    // sphere edge
    ctx.beginPath();
    path(sphere);
    ctx.strokeStyle = COLORS.sphereLine;
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.restore();
    placePins();
  }

  // ---------- sizing ----------
  // The canvas is stretched over its panel by CSS; this only has to keep the
  // backing store in step with the size CSS gave it.
  function resize() {
    const r = canvas.getBoundingClientRect();
    const w = Math.max(120, Math.round(r.width));
    const h = Math.max(120, Math.round(r.height));
    const dpr = window.devicePixelRatio || 1;
    size = { w, h, base: Math.min(w, h) / 2 - PAD };
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    applyCamera();
    schedule();
  }

  // ---------- interaction ----------
  const pointers = new Map();     // active pointers, for drag + pinch
  let dragging = null;
  let pinch = null;
  let suspended = false;          // true while a country name is being dragged

  function local(e) {
    const r = canvas.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  }

  function onPointerDown(e) {
    if (suspended || e.target.closest?.(".pin, .globe-controls, button")) return;
    markTouched();
    // capture keeps the spin alive when the pointer wanders off the canvas;
    // it throws for pointers the browser doesn't consider active, which is not
    // a reason to abandon the gesture
    try { canvas.setPointerCapture(e.pointerId); } catch { /* not capturable */ }
    pointers.set(e.pointerId, local(e));
    stopAnim();
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      pinch = { dist: Math.hypot(a[0] - b[0], a[1] - b[1]) };
      dragging = null;
    } else if (pointers.size === 1) {
      const at = local(e);
      dragging = { id: e.pointerId, last: at, anchor: screenToLonLat(at[0], at[1]) };
      wrap.classList.add("spinning");
    }
  }

  function onPointerMove(e) {
    if (!pointers.has(e.pointerId)) return;
    const p = local(e);
    pointers.set(e.pointerId, p);
    if (pinch && pointers.size >= 2) {
      const [a, b] = [...pointers.values()];
      const dist = Math.hypot(a[0] - b[0], a[1] - b[1]);
      if (pinch.dist > 4 && dist > 4) {
        zoomAt((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, dist / pinch.dist);
      }
      pinch.dist = dist;
      return;
    }
    if (dragging && dragging.id === e.pointerId) dragTo(p);
  }

  // Keep the spot the drag started on under the cursor, the way a hand on a real
  // globe would. Stepping the camera by the pixel delta alone lags behind on a
  // long drag, because a pixel is worth more longitude the further you go.
  function dragTo(p) {
    if (dragging.anchor) {
      let moved = false;
      for (let i = 0; i < 5; i++) {
        const at = lonLatToScreen(dragging.anchor);
        if (!at) break;
        const ex = p[0] - at[0], ey = p[1] - at[1];
        moved = true;
        if (Math.abs(ex) < 0.3 && Math.abs(ey) < 0.3) break;
        panBy(ex, ey);
      }
      if (moved) { dragging.last = p; return; }
      dragging.anchor = null;            // it has gone round the back
    }
    panBy(p[0] - dragging.last[0], p[1] - dragging.last[1]);
    dragging.last = p;
    dragging.anchor = screenToLonLat(p[0], p[1]);   // re-grab where we are now
  }

  function onPointerUp(e) {
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinch = null;
    if (dragging && dragging.id === e.pointerId) {
      dragging = null;
      wrap.classList.remove("spinning");
    }
    if (pointers.size === 1) {
      // one finger left after a pinch: carry on as a drag
      const [id] = [...pointers.keys()];
      const at = pointers.get(id);
      dragging = { id, last: at, anchor: screenToLonLat(at[0], at[1]) };
    }
  }

  function onWheel(e) {
    e.preventDefault();
    stopAnim();
    const [px, py] = local(e);
    // trackpad pinch arrives as a ctrl-wheel; both get the same treatment
    const step = e.deltaMode === 1 ? e.deltaY * 12 : e.deltaY;
    zoomAt(px, py, Math.exp(-clamp(step, -220, 220) * (e.ctrlKey ? 0.008 : 0.0022)));
  }

  function onDblClick(e) {
    if (suspended) return;
    const [px, py] = local(e);
    stopAnim();
    zoomAt(px, py, 1.9);
  }

  canvas.addEventListener("pointerdown", onPointerDown);
  canvas.addEventListener("pointermove", onPointerMove);
  canvas.addEventListener("pointerup", onPointerUp);
  canvas.addEventListener("pointercancel", onPointerUp);
  canvas.addEventListener("wheel", onWheel, { passive: false });
  canvas.addEventListener("dblclick", onDblClick);

  return {
    resize,
    setFeatures,
    setState,
    setPins,
    screenToLonLat,
    eventLonLat,
    lonLatToScreen,
    cameraFor,
    flyTo,
    setCamera,
    goHome,
    setHome(c) { home = { ...c }; },
    stopAnim,
    zoomBy,
    // pause globe gestures while a country name is mid-drag
    suspend(v) { suspended = v; if (v) { pointers.clear(); dragging = null; pinch = null; wrap.classList.remove("spinning"); } },
    onViewChange(cb) { onChange = cb; },
  };
}
