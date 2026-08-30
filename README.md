# 🌍 Place the Country

A local, offline, pass-and-play geography game. Each turn a player sees a blank
continent map (white land, black borders, no labels) and drags 3 country names
onto it. Correct placements score a point.

## Run it

It's a static site — no build step, no internet. Because the browser fetches a
data file, you need to serve it over `http://` (opening `index.html` via
`file://` is blocked by the browser).

```bash
./run.sh          # serves at http://localhost:8000
# or pick a port:  ./run.sh 8137
# or any static server, e.g.:  npx serve .
```

Then open the printed URL.

## How to play

1. **Setup** — choose the number of players (2–4), rounds (3/5/10) and difficulty
   (easy/medium/hard). Optionally name the players.
2. Each **round**, every player takes a turn in sequence (hotseat — pass the
   device). A hand-off screen hides the previous player's map before the next
   one starts.
3. On your turn, **drag** each country name from the tray onto the map. Drag a
   placed pin again to move it, or drag it off the map to return it to the tray.
   Press **Submit** once all three are placed.
4. You score **1 point per correctly placed country**. The result screen shows
   the true location of each country (green) and where you dropped each name
   (green = correct, red = wrong).
5. After the final round, a **leaderboard** shows the winner.

**No country is ever repeated within a single game.**

### Difficulty

The 22 UN sub-regions are ordered easy → hard; difficulty picks which third the
countries come from (the map always shows the whole continent for context):

- **Easy** — Northern America, Australia/NZ, Western/Northern/Southern Europe,
  Northern Africa, Western Asia.
- **Medium** — Eastern Europe, South & Central America, Southern/Central/Eastern/
  South-Eastern Asia.
- **Hard** — sub-Saharan Africa, the Caribbean, Melanesia, Polynesia, Micronesia.

At the extreme setting (4 players × 10 rounds = 120 countries) a single
difficulty pool can run short; the setup screen warns you, and any turns past
the pool are shortened or skipped.

## Project layout

```
index.html              markup + screens
css/styles.css          styling
js/geo.js               map data loading, per-continent projections, hit-testing
js/game.js              game state, turn generation, scoring (no DOM)
js/app.js               UI flow + drag-to-place interaction
data/countries.topo.json  vendored world geometry (~330 KB)
vendor/                 d3 + topojson-client (vendored for offline use)
build/                  scripts used to (re)generate data/countries.topo.json
```

## Regenerating the map data (optional)

`data/countries.topo.json` is prebuilt and checked in, so you never need this to
play. To rebuild it from source you need [Natural Earth 10m admin-0 countries]
(public domain) and [mapshaper](https://github.com/mbloch/mapshaper):

```bash
# 1. download Natural Earth 10m admin-0 countries GeoJSON -> ne10m.geojson
# 2. clean + tag (friendly names, UN sub-region, continent, target flag)
node build/prep-data.mjs ne10m.geojson prepped.geojson
# 3. split by continent (writes per-continent files + bboxes)
node build/clip-continents.mjs prepped.geojson cont
# 4. clip each continent to its bbox, merge, simplify, emit TopoJSON
#    (see the bboxes in build/clip-continents.mjs; Oceania is left unclipped
#     and rotated at runtime to handle the antimeridian)
```

[Natural Earth 10m admin-0 countries]: https://www.naturalearthdata.com/downloads/10m-cultural-vectors/

## Attribution

Map geometry: [Natural Earth](https://www.naturalearthdata.com/) (public domain).
Libraries: [D3](https://d3js.org/) and [topojson-client](https://github.com/topojson/topojson-client) (ISC), vendored under `vendor/`.
