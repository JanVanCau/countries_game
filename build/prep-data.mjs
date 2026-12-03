// Prepares a clean GeoJSON of world countries for the game's globe.
// Input:  ne_50m_admin_0_countries.geojson (Natural Earth 50m admin-0)
// Output: prepped.geojson (only the props we need; friendly names)
// build/build-data.sh then runs mapshaper to simplify + emit TopoJSON.
//
// Geometry is kept whole (no per-continent clipping) — the game draws the
// entire world on a globe, so every coastline has to be intact.
import fs from "node:fs";

const IN = process.argv[2];
const OUT = process.argv[3];
if (!IN || !OUT) {
  console.error("usage: node prep-data.mjs <in.geojson> <out.geojson>");
  process.exit(1);
}

// UN sub-region -> continent group used for framing the globe.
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
  "Falkland Islands / Malvinas": "Falkland Islands",
  "Saint Helena": "St. Helena",
  "Indian Ocean Territories": "Indian Ocean Territories",
  "French Southern and Antarctic Lands": "Fr. Southern Territories",
};

// Natural Earth TYPEs that count as a country for the game.
const COUNTRY_TYPES = new Set(["Sovereign country", "Country", "Sovereignty"]);

// UN member states Natural Earth files under a non-country TYPE because their
// borders are contested; they're still fair game to place.
const FORCE_TARGET = new Set(["Israel"]);

// Drawn as basemap context but NOT valid drag targets (dependencies /
// non-sovereign / very-limited-recognition entities).
const NON_TARGET = new Set([
  "Aruba", "Curaçao", "Greenland", "Guernsey", "Hong Kong", "Isle of Man",
  "Jersey", "Macao", "Sint Maarten", "Åland Islands", "Northern Cyprus",
]);

// Land whose sovereignty is contested: drawn, but never resolved by name, so a
// pin dropped there falls through to the nearest real country instead of being
// scored against a name no player was asked for.
const NO_HIT = new Set([
  "Western Sahara", "Siachen Glacier", "Kosovo", "Palestine",
]);

const gj = JSON.parse(fs.readFileSync(IN, "utf8"));
const out = { type: "FeatureCollection", features: [] };
let idc = 0;
for (const f of gj.features) {
  const p = f.properties;
  const sub = p.SUBREGION;
  const rawName = p.NAME_LONG;
  const name = RENAME[rawName] || rawName;
  const inScheme = !!SUBREGION_TO_CONTINENT[sub];

  const isCountry = COUNTRY_TYPES.has(p.TYPE) || FORCE_TARGET.has(name);
  const target = isCountry && inScheme && !NON_TARGET.has(name) && !NO_HIT.has(name) ? 1 : 0;

  // continent used for framing; everything else (Antarctica, mid-ocean
  // dependencies) is context land that no turn is ever framed on
  const cont = SUBREGION_TO_CONTINENT[sub]
    || (p.CONTINENT && p.CONTINENT !== "Seven seas (open ocean)" ? p.CONTINENT : "Other");

  out.features.push({
    type: "Feature",
    properties: {
      id: idc++,
      name,
      sub: sub || "",
      cont,
      target,
      // 0 = drawn but not hit-tested by name
      hit: NO_HIT.has(name) ? 0 : 1,
    },
    geometry: f.geometry,
  });
}

fs.writeFileSync(OUT, JSON.stringify(out));
const targets = out.features.filter((f) => f.properties.target);
console.error(`features: ${out.features.length}  targets: ${targets.length}`);
const byCont = {};
for (const f of targets) {
  const c = f.properties.cont;
  byCont[c] = (byCont[c] || 0) + 1;
}
console.error("targets by continent:", JSON.stringify(byCont));
