#!/usr/bin/env bash
# Rebuilds data/countries.topo.json from Natural Earth 50m admin-0 countries.
#
# The checked-in data file is prebuilt, so you only need this if you want to
# change the country roster, the resolution or the simplification level.
# Needs network access (to fetch Natural Earth and mapshaper) and node.
set -euo pipefail
cd "$(dirname "$0")/.."

WORK="${TMPDIR:-/tmp}/countries-game-build"
mkdir -p "$WORK"
SRC="$WORK/ne_50m_admin_0_countries.geojson"
URL="https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_50m_admin_0_countries.geojson"

if [ ! -s "$SRC" ]; then
  echo "» downloading Natural Earth 50m admin-0 countries"
  curl -fsSL -o "$SRC" "$URL"
fi

echo "» cleaning + tagging (friendly names, UN sub-region, continent, target flag)"
node build/prep-data.mjs "$SRC" "$WORK/prepped.geojson"

echo "» simplifying + emitting TopoJSON"
npx -y mapshaper@0.6.102 \
  "$WORK/prepped.geojson" \
  -simplify visvalingam 25% keep-shapes \
  -clean \
  -o format=topojson quantization=1e5 data/countries.topo.json

ls -lh data/countries.topo.json
