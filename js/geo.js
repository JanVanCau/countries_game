// Map data, region framing and hit-testing.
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

// The opening camera for each of the 22 regions, as [west, south, east, north].
// Curated rather than derived: a plain bounding box of every member country gets
// dragged out to Russia's far east, Alaska's Aleutians or France's overseas
// departments and leaves the region itself a speck. Boxes that cross the
// antimeridian are fine — east < west just means the box wraps.
export const REGION_VIEWS = {
  "Northern America": [-168, 18, -52, 72],
  "Central America": [-118, 5, -76, 33],
  "Caribbean": [-86, 9, -58, 28],
  "South America": [-82, -56, -34, 13],
  "Northern Europe": [-25, 49, 33, 72],
  "Western Europe": [-6, 41, 18, 56],
  "Southern Europe": [-11, 34, 30, 48],
  // Russia is a member and far too big to frame; this shows its European side
  "Eastern Europe": [11, 40, 60, 63],
  "Northern Africa": [-18, 8, 40, 38],
  "Western Africa": [-26, 1, 17, 28],
  "Middle Africa": [5, -19, 32, 24],
  "Eastern Africa": [22, -28, 62, 19],
  "Southern Africa": [10, -36, 34, -15],
  "Western Asia": [24, 11, 64, 44],
  "Central Asia": [45, 34, 88, 56],
  "Southern Asia": [42, -2, 98, 40],
  "Eastern Asia": [72, 17, 150, 54],
  "South-Eastern Asia": [91, -12, 142, 29],
  "Australia and New Zealand": [110, -50, -175, -8],
  "Melanesia": [140, -24, -176, 0],
  "Polynesia": [168, -25, -150, -5],
  "Micronesia": [130, -6, -155, 22],
};

let ALL = [];             // every drawn feature (incl. non-target context land)
let INDEX = [];           // ALL, plus what the globe and hit-testing need
let byPoint = new Map();  // country name -> its index entry

// Widest angular distance from a point to any of a geometry's vertices; lets
// hit-testing and drawing skip almost every country with one cheap comparison.
function angularRadius(geometry, from) {
  let max = 0;
  const visit = (coords, depth) => {
    if (depth === 0) {
      const d = d3.geoDistance(coords, from);
      if (d > max) max = d;
      return;
    }
    for (const c of coords) visit(c, depth - 1);
  };
  if (!geometry) return 0;
  if (geometry.type === "Polygon") visit(geometry.coordinates, 2);
  else if (geometry.type === "MultiPolygon") visit(geometry.coordinates, 3);
  return max;
}

// Where a country "is", for the purposes of a near-miss and of pointing at it:
// the centroid of its biggest landmass, not of the whole feature. France's true
// centroid is in the Atlantic (its overseas departments drag it there), and the
// same goes for the US with Hawaii, Norway with Svalbard, Ecuador with the
// Galapagos, and a dozen others.
function mainland(feature) {
  const g = feature.geometry;
  if (!g) return { point: [0, 0], radius: 0 };
  if (g.type !== "MultiPolygon" || g.coordinates.length === 1) {
    const geom = g.type === "MultiPolygon" ? { type: "Polygon", coordinates: g.coordinates[0] } : g;
    const point = d3.geoCentroid({ type: "Feature", geometry: geom });
    return { point, radius: angularRadius(geom, point) };
  }
  let best = null, bestArea = -1;
  for (const coords of g.coordinates) {
    const geom = { type: "Polygon", coordinates: coords };
    const area = d3.geoArea(geom);
    if (area > bestArea) { bestArea = area; best = geom; }
  }
  const point = d3.geoCentroid({ type: "Feature", geometry: best });
  return { point, radius: angularRadius(best, point) };
}

export async function loadCountries() {
  const res = await fetch("data/countries.topo.json");
  const topo = await res.json();
  const objName = Object.keys(topo.objects)[0];
  const fc = topojson.feature(topo, topo.objects[objName]);
  ALL = fc.features;
  byPoint = new Map();
  INDEX = ALL.map((f) => {
    const p = f.properties;
    const centroid = d3.geoCentroid(f);
    const main = mainland(f);
    const entry = {
      feature: f,
      name: p.name,
      cont: p.cont,
      sub: p.sub,
      hit: p.hit !== 0,
      target: !!p.target,
      centroid,
      radius: angularRadius(f.geometry, centroid),
      area: d3.geoArea(f),
      point: main.point,
      pointRadius: main.radius,
    };
    byPoint.set(p.name, entry);
    return entry;
  });
  return ALL;
}

// Every drawn feature with its centroid and angular radius precomputed — the
// globe draws straight from this, so the sphere maths is only ever done once.
export function featureIndex() {
  return INDEX;
}

// Where to point at a country on screen (see `mainland`).
export function anchorOf(name) {
  return byPoint.get(name)?.point || null;
}

// The regions a set of countries spans, in the order they first appear.
export function regionsOf(names) {
  const out = [];
  for (const n of names) {
    const r = byPoint.get(n)?.sub;
    if (r && !out.includes(r)) out.push(r);
  }
  return out;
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

// A ring tracing a region's view box. Densified, so the globe measures the box
// itself (edges following parallels and meridians) rather than the great circles
// four corners would imply; and wound clockwise, which is how d3-geo spells "the
// inside is in here" — anticlockwise would describe the rest of the planet.
function boxFeature(box) {
  let [w, s, e, n] = box;
  if (e < w) e += 360;                       // wraps the antimeridian
  const step = 2;
  const ring = [];
  for (let y = s; y < n; y += step) ring.push([w, y]);
  for (let x = w; x < e; x += step) ring.push([x, n]);
  for (let y = n; y > s; y -= step) ring.push([e, y]);
  for (let x = e; x > w; x -= step) ring.push([x, s]);
  ring.push([w, s]);
  return { type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [ring] } };
}

// Shapes to frame the opening view on: one box per region in play.
export function regionFitFeatures(regions) {
  return regions.map((r) => REGION_VIEWS[r]).filter(Boolean).map(boxFeature);
}

// Middle of the regions in play, for judging what else is worth having in shot.
export function regionsCentre(regions) {
  const boxes = regions.map((r) => REGION_VIEWS[r]).filter(Boolean);
  if (!boxes.length) return null;
  let sx = 0, sy = 0, sz = 0;
  for (const [w, s, e, n] of boxes) {
    const lon = (w + (e < w ? e + 360 : e)) / 2 * (Math.PI / 180);
    const lat = (s + n) / 2 * (Math.PI / 180);
    sx += Math.cos(lat) * Math.cos(lon);
    sy += Math.cos(lat) * Math.sin(lon);
    sz += Math.sin(lat);
  }
  return [Math.atan2(sy, sx) * (180 / Math.PI), Math.atan2(sz, Math.hypot(sx, sy)) * (180 / Math.PI)];
}

// Resolve a lon/lat to a country: the polygon containing it, else the nearest
// country whose centroid is close enough to count as "meant that one" (so tiny
// islands and coastlines stay reachable). The tolerance is angular, not in
// pixels, so a drop scores the same however far the globe happens to be zoomed.
const MIN_TOL = 2.0 * (Math.PI / 180);   // ~220 km, about what a whole-globe
const MAX_TOL = 4.0 * (Math.PI / 180);   // view used to allow in pixel terms

export function resolveCountry(lonlat) {
  if (!lonlat) return null;
  // Smallest container wins: a point in the Vatican is inside Italy too, and
  // the same holds for San Marino, Monaco, Liechtenstein and Lesotho. Taking
  // the first match would make every enclave in the game unplaceable.
  let inside = null, insideArea = Infinity;
  for (const e of INDEX) {
    if (!e.hit || e.area >= insideArea) continue;
    if (d3.geoDistance(e.centroid, lonlat) > e.radius + 1e-9) continue;
    if (d3.geoContains(e.feature, lonlat)) { inside = e.name; insideArea = e.area; }
  }
  if (inside) return inside;
  // Near-miss: score by how close the drop is relative to each country's own
  // reach, so a small island next door beats a huge country further off.
  let best = null, bestScore = 1;
  for (const e of INDEX) {
    if (!e.target) continue;
    const tol = Math.min(MAX_TOL, Math.max(MIN_TOL, e.pointRadius * 2));
    const score = d3.geoDistance(e.point, lonlat) / tol;
    if (score < bestScore) { bestScore = score; best = e.name; }
  }
  return best;
}
