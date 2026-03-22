#!/bin/sh
# Generate ekidata/manifest.json listing CSV files by category
cd "$(dirname "$0")/ekidata"

station=$(ls station*.csv 2>/dev/null | sort -r | head -1)
join=$(ls join*.csv 2>/dev/null | sort -r | head -1)
line=$(ls line*.csv 2>/dev/null | sort -r | head -1)
company=$(ls company*.csv 2>/dev/null | sort -r | head -1)

cat > manifest.json <<EOF
{
  "station": "${station}",
  "join": "${join}",
  "line": "${line}",
  "company": "${company}"
}
EOF
echo "Generated manifest.json: station=${station}, join=${join}, line=${line}, company=${company}"
