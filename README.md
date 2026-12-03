# 🌍 Place the Country

A local, offline, pass-and-play geography game. Each turn a player gets an
interactive globe — spin it, zoom it, Google-Earth style — opened on the region
in question, and drags 3 country names onto it. Land is blank: white for the
continent in play, grey elsewhere, no labels. Correct placements score a point.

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
3. The globe opens **centred on the region you're being asked about**, zoomed so
   it fills the frame. **Drag** to spin, **scroll** or **pinch** to zoom on the
   spot under the pointer, **double-click** to zoom in, and press **⟳** to fly
   back to the opening view.
4. **Drag** each country name from the tray onto the globe. The country under
   the drop point highlights as you go, and one too small to see is ringed.
   Drag a placed pin again to move it, or drag it off the globe to return it to
   the tray. Press **Submit** once all three are placed.
5. You score **1 point per correctly placed country**. The result screen shows
   the true location of each country (green) and where you dropped each name
   (green = correct, red = wrong), with a dashed line from each miss to where
   the country actually is. It's a globe too, so you can go and look.
6. After the final round, a **leaderboard** shows the winner.

A drop counts for the country whose borders it lands inside — the smallest one,
so enclaves like San Marino beat the country around them. Just off a coast or
near a small island still counts, within roughly 220 km of a country's own
centre; how far you happen to be zoomed in never changes the score.

**No country is ever repeated within a single game.**

### Difficulty

The 22 UN sub-regions are ordered easy → hard; difficulty picks which third the
countries come from (the globe opens on the region in play, and the whole
continent stays highlighted for context):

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
js/globe.js             the globe: orthographic canvas renderer, spin/zoom, fly-to
js/geo.js               map data loading, region view boxes, hit-testing
js/game.js              game state, turn generation, scoring (no DOM)
js/app.js               UI flow + drag-to-place interaction
data/countries.topo.json  vendored world geometry (~260 KB)
vendor/                 d3 + topojson-client (vendored for offline use)
build/                  scripts used to (re)generate data/countries.topo.json
```

`js/globe.js` knows nothing about the game: it draws a world and takes a camera
(a lon/lat point plus a zoom factor, north always up). `js/geo.js` holds the
curated opening view for each of the 22 regions — a plain lon/lat box, because a
bounding box of the member countries gets dragged out to Russia's far east or
France's overseas departments and leaves the region itself a speck.

## Regenerating the map data (optional)

`data/countries.topo.json` is prebuilt and checked in, so you never need this to
play. It holds the whole world, unclipped — a globe has no off-screen edges to
hide geometry behind. 242 features: 196 placeable countries plus context land
(Antarctica, Greenland, dependencies) that is drawn but never asked for.

To rebuild it you need network access (for [Natural Earth 50m admin-0
countries], public domain, and [mapshaper](https://github.com/mbloch/mapshaper)
via `npx`) and node:

```bash
./build/build-data.sh
```

That fetches Natural Earth 50m admin-0 countries, runs `build/prep-data.mjs` to
cut it down to the properties the game needs (friendly name, UN sub-region,
continent, whether it's a valid target), then simplifies and quantises it into
TopoJSON. Edit the simplification percentage in the script if you want more or
less coastline detail.

[Natural Earth 50m admin-0 countries]: https://www.naturalearthdata.com/downloads/50m-cultural-vectors/

## Attribution

Map geometry: [Natural Earth](https://www.naturalearthdata.com/) (public domain).
Libraries: [D3](https://d3js.org/) and [topojson-client](https://github.com/topojson/topojson-client) (ISC), vendored under `vendor/`.
