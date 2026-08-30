// Map data, projections and hit-testing.
// Relies on global `d3` and `topojson` (loaded via vendor scripts).

// The 22 UN sub-regions ordered easy -> hard (spelling matches the data).
export const REGIONS_ORDER = [
  "Northern America",
  "Australia and New Zealand",
  "Western Europe",
  "Northern Europe",
  "Southern Europe",
  "Northern Africa",
  "Western Asia",
  "Eastern Europe",
  "South America",
  "Central America",
  "Southern Asia",
  "Central Asia",
  "Eastern Asia",
  "South-Eastern Asia",
  "Middle Africa",
  "Eastern Africa",
  "Western Africa",
  "Southern Africa",
  "Caribbean",
  "Melanesia",
  "Polynesia",
  "Micronesia",
];

// easy = first 7, medium = next 7, hard = last 8.
export const DIFFICULTY_REGIONS = {
  easy: new Set(REGIONS_ORDER.slice(0, 7)),
  medium: new Set(REGIONS_ORDER.slice(7, 14)),
  hard: new Set(REGIONS_ORDER.slice(14)),
};

// Per-continent projection tweaks. Geometry is pre-clipped to a sensible bbox
// at build time, so runtime just fits to the land. Oceania straddles the
// antimeridian, so it rotates the globe to keep the region contiguous.
export const CONTINENTS = {
  "North America": {},
  "South America": {},
  Europe: {},
  Africa: {},
  Asia: {},
  Oceania: { rotate: [-160, 0] },
};

let ALL = []; // every drawn feature (incl. non-target context)
let byContinent = new Map();

export async function loadCountries() {
  const res = await fetch("data/countries.topo.json");
  const topo = await res.json();
  const objName = Object.keys(topo.objects)[0];
  const fc = topojson.feature(topo, topo.objects[objName]);
  ALL = fc.features;
  byContinent = new Map();
  for (const f of ALL) {
    const c = f.properties.cont;
    if (!byContinent.has(c)) byContinent.set(c, []);
    byContinent.get(c).push(f);
  }
  return ALL;
}

export function continentFeatures(cont) {
  return byContinent.get(cont) || [];
}

// Valid drag targets for a difficulty, grouped by continent.
export function targetPool(difficulty) {
  const regions = DIFFICULTY_REGIONS[difficulty];
  const byCont = {};
  for (const f of ALL) {
    const p = f.properties;
    if (p.target && regions.has(p.sub)) {
      (byCont[p.cont] = byCont[p.cont] || []).push(p.name);
    }
  }
  return byCont;
}

// Compute a map "stage" sized to the continent's own aspect ratio so the land
// fills the available box cleanly (no letterboxing). Returns the projection
// plus the stage pixel size.
export function buildStage(cont, wrapW, wrapH, pad = 10) {
  const cfg = CONTINENTS[cont];
  const fitObject = { type: "FeatureCollection", features: continentFeatures(cont) };
  const mk = () => { const p = d3.geoMercator(); if (cfg.rotate) p.rotate(cfg.rotate); return p; };

  // measure the land's aspect ratio at a reference size
  const tmp = mk();
  tmp.fitExtent([[0, 0], [1000, 1000]], fitObject);
  const b = d3.geoPath(tmp).bounds(fitObject);
  const aspect = (b[1][0] - b[0][0]) / (b[1][1] - b[0][1]);

  // contain that aspect within the available wrap
  let w = wrapW, h = wrapW / aspect;
  if (h > wrapH) { h = wrapH; w = wrapH * aspect; }

  const projection = mk();
  projection.fitExtent([[pad, pad], [w - pad, h - pad]], fitObject);
  const path = d3.geoPath(projection);
  return { projection, path, w: Math.round(w), h: Math.round(h) };
}

// Resolve a lon/lat to a country: containing polygon first, else nearest
// target centroid within `tolPx` (helps tiny islands you can't land exactly on).
export function resolveCountry(cont, projection, lonlat, tolPx = 26) {
  const feats = continentFeatures(cont);
  for (const f of feats) {
    if (d3.geoContains(f, lonlat)) return f.properties.name;
  }
  const pt = projection(lonlat);
  if (!pt) return null;
  let best = null, bestD = tolPx * tolPx;
  for (const f of feats) {
    if (!f.properties.target) continue;
    const c = projection(d3.geoCentroid(f));
    if (!c) continue;
    const dx = c[0] - pt[0], dy = c[1] - pt[1];
    const d = dx * dx + dy * dy;
    if (d < bestD) { bestD = d; best = f.properties.name; }
  }
  return best;
}

export function featureByName(cont, name) {
  return continentFeatures(cont).find((f) => f.properties.name === name) || null;
}
