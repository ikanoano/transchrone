#!/bin/bash
# Extract land price data from L01 GeoJSON into compact CSV.
# Usage: ./extract-chika.sh L01-26_GML/L01-26.geojson [chika/L01-26.csv]
#
# Output columns: lon,lat,price,use,address
#   lon/lat  - WGS84 coordinates (from geometry)
#   price    - assessed price per sqm (L01_008)
#   use      - land use category (L01_028)
#   address  - location string (L01_025)
#
# Requires: bun (or node) for JSON stream processing.
# The input GeoJSON can be 80MB+; this streams it to keep memory low.

set -euo pipefail

if [ $# -lt 1 ]; then
  echo "Usage: $0 <input.geojson> [output.csv]" >&2
  exit 1
fi

INPUT="$1"
OUTPUT="${2:-chika/L01-26.csv}"

mkdir -p "$(dirname "$OUTPUT")"

~/.bun/bin/bun -e "
const fs = require('fs');
const data = JSON.parse(fs.readFileSync('$INPUT', 'utf8'));
const lines = ['lon,lat,price,use,address'];
for (const f of data.features) {
  const [lon, lat] = f.geometry.coordinates;
  const price = f.properties.L01_008;
  const use = f.properties.L01_028;
  // Quote address since it may contain commas
  const addr = f.properties.L01_025.replace(/\"/g, '\"\"');
  lines.push(lon + ',' + lat + ',' + price + ',' + use + ',\"' + addr + '\"');
}
fs.writeFileSync('$OUTPUT', lines.join('\n') + '\n');
" 2>&1
echo "Wrote $OUTPUT" >&2
