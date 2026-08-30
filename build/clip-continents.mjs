// Clip each continent's features to a curated bbox so runtime can simply
// fit-to-land without Russia's far east / Alaska's Aleutians blowing up the
// frame. Uses d3-geo's clipRectangle-free approach via a bbox polygon
// intersection performed by mapshaper (called separately); here we just split
// the prepped GeoJSON by continent and tag each with its clip bbox.
import fs from "node:fs";

const IN = process.argv[2];
const OUT_DIR = process.argv[3];

// [west, south, east, north] per continent map.
export const BOXES = {
  "North America": [-172, 5, -50, 74],
  "South America": [-82, -56, -33, 14],
  Europe: [-25, 33, 46, 72],
  Africa: [-19, -36, 52, 38],
  Asia: [25, -11, 150, 60],
  Oceania: [110, -50, 205, 25], // rotated at runtime; bbox in raw lon (0-360-ish)
};

const gj = JSON.parse(fs.readFileSync(IN, "utf8"));
const byCont = {};
for (const f of gj.features) {
  const c = f.properties.cont;
  (byCont[c] = byCont[c] || []).push(f);
}
fs.mkdirSync(OUT_DIR, { recursive: true });
for (const [cont, feats] of Object.entries(byCont)) {
  const fc = { type: "FeatureCollection", features: feats };
  const fname = cont.replace(/\s+/g, "_") + ".geojson";
  fs.writeFileSync(`${OUT_DIR}/${fname}`, JSON.stringify(fc));
  console.log(`${cont}\t${feats.length} features\tbbox=${BOXES[cont].join(",")}\t-> ${fname}`);
}
fs.writeFileSync(`${OUT_DIR}/boxes.json`, JSON.stringify(BOXES));
