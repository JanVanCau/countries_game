// Prepares a clean GeoJSON of world countries for the game.
// Input:  scratchpad ne10m.geojson (Natural Earth 10m admin-0 countries)
// Output: build/prepped.geojson  (only the props we need; friendly names)
// Then build/build-data.sh runs mapshaper to simplify + emit TopoJSON.
import fs from "node:fs";

const IN = process.argv[2];
const OUT = process.argv[3];
if (!IN || !OUT) {
  console.error("usage: node prep-data.mjs <in.geojson> <out.geojson>");
  process.exit(1);
}

// UN sub-region -> continent group used for the on-screen map.
const SUBREGION_TO_CONTINENT = {
  "Northern America": "North America",
  "Central America": "North America",
  "Caribbean": "North America",
  "South America": "South America",
  "Northern Europe": "Europe",
  "Western Europe": "Europe",
  "Southern Europe": "Europe",
  "Eastern Europe": "Europe",
  "Northern Africa": "Africa",
  "Western Africa": "Africa",
  "Middle Africa": "Africa",
  "Eastern Africa": "Africa",
  "Southern Africa": "Africa",
  "Western Asia": "Asia",
  "Central Asia": "Asia",
  "Southern Asia": "Asia",
  "Eastern Asia": "Asia",
  "South-Eastern Asia": "Asia",
  "Australia and New Zealand": "Oceania",
  "Melanesia": "Oceania",
  "Polynesia": "Oceania",
  "Micronesia": "Oceania",
};

// Friendlier common names (override Natural Earth's NAME_LONG).
const RENAME = {
  "Russian Federation": "Russia",
  "Republic of Korea": "South Korea",
  "Dem. Rep. Korea": "North Korea",
  "Lao PDR": "Laos",
  "Brunei Darussalam": "Brunei",
  "Republic of Cabo Verde": "Cape Verde",
  "Kingdom of eSwatini": "Eswatini",
  "The Gambia": "Gambia",
  "Czech Republic": "Czechia",
  "Federated States of Micronesia": "Micronesia",
  "Republic of Serbia": "Serbia",
  "United Republic of Tanzania": "Tanzania",
  "Macedonia": "North Macedonia",
};

// Drawn as basemap context but NOT valid drag targets (dependencies /
// non-sovereign / very-limited-recognition entities).
const NON_TARGET = new Set([
  "Aruba", "Curaçao", "Greenland", "Guernsey", "Hong Kong", "Isle of Man",
  "Jersey", "Macao", "Sint Maarten", "Åland Islands", "Northern Cyprus",
]);

const KEEP_TYPES = new Set(["Sovereign country", "Country"]);

const gj = JSON.parse(fs.readFileSync(IN, "utf8"));
const out = { type: "FeatureCollection", features: [] };
let idc = 0;
for (const f of gj.features) {
  const p = f.properties;
  if (!KEEP_TYPES.has(p.TYPE)) continue;
  const sub = p.SUBREGION;
  const cont = SUBREGION_TO_CONTINENT[sub];
  if (!cont) continue; // skip anything not in the 22-region scheme
  const rawName = p.NAME_LONG;
  const name = RENAME[rawName] || rawName;
  out.features.push({
    type: "Feature",
    properties: {
      id: idc++,
      name,
      sub,
      cont,
      target: NON_TARGET.has(name) || NON_TARGET.has(rawName) ? 0 : 1,
    },
    geometry: f.geometry,
  });
}

fs.writeFileSync(OUT, JSON.stringify(out));
const targets = out.features.filter((f) => f.properties.target);
console.error(`features: ${out.features.length}  targets: ${targets.length}`);
// summary by continent (targets only)
const byCont = {};
for (const f of targets) {
  const c = f.properties.cont;
  byCont[c] = (byCont[c] || 0) + 1;
}
console.error("targets by continent:", JSON.stringify(byCont));
