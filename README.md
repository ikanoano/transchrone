# Transchrone

A client-side web application that visualizes public transit travel times. It draws a graph on the map showing the shortest travel time from a source station to every station nationwide.

**Demo**: https://transchrone.pages.dev/

## Features

- Pick any station as the source and compute the shortest travel time to all stations using Dijkstra's algorithm
- Color stations by travel time on a gradient (blue = near, red = far)
- Multi-source mode (Ctrl+click / long-press): displays the sum of travel times from each source
- Voronoi overlay of land price data
- Works on both mobile and desktop

## Tech Stack

- **Map**: Leaflet
- **Graph rendering**: D3.js (SVG overlay)
- **Shortest path**: Custom adjacency list + binary-heap Dijkstra
- **CSV parsing**: PapaParse
- **Modules**: ES Modules, no bundler
- **Hosting**: Cloudflare Pages

## Prerequisites

| Purpose | Tool |
|---|---|
| Station data setup | `sh` |
| Land price extraction | `bun` (must be installed at `~/.bun/bin/bun`) |
| Development server | `python3` or any other static file server |
| Deployment | `git`, `rsync`, `bun` (uses `~/.bun/bin/bunx` to launch wrangler) |

## Setup

### 1. Clone the repository

```sh
git clone <repo-url>
cd transchrone
```

### 2. Prepare station data (not tracked in git)

Station data uses the free CSVs from [ekidata.jp](https://ekidata.jp/). Place the following four files into the `ekidata/` directory:

| Filename pattern | Contents |
|---|---|
| `station*.csv` | Station data (lat/lon, station group code, etc.) |
| `join*.csv` | Station adjacency data (pairs of neighboring stations) |
| `line*free.csv` | Line data (line names, line colors, etc.) |
| `company*.csv` | Operator data |

Also place `pref.csv` (prefecture data) into `ekidata/` (download from ekidata.jp).

After placing the CSVs, generate `manifest.json`:

```sh
./generate-manifest.sh
```

### 3. Prepare land price data (not tracked in git)

1. Download the **L01 (Land Price Public Notice)** GeoJSON from [National Land Numerical Information](https://nlftp.mlit.go.jp/ksj/) (~80MB)
2. Extract it into the `L01-26_GML/` directory
3. Run the script below to extract only the columns needed (requires: bun)

```sh
./extract-chika.sh L01-26_GML/L01-26.geojson
```

Output is written to `chika/L01-26.csv` (the destination can be overridden with the second argument).

### 4. Start the development server

Since no bundler is used, any static file server will do.

```sh
# Example: Python
python3 -m http.server 8000
```

Open `http://localhost:8000` in a browser.

## Deployment

Deploy to Cloudflare Pages. Create a `.env` file in the project root with your credentials:

```sh
# .env
CLOUDFLARE_API_TOKEN=your_api_token
CLOUDFLARE_ACCOUNT_ID=your_account_id
```

Then run `deploy.sh` (it loads `.env` automatically):

```sh
./deploy.sh
```

`deploy.sh` uploads git-tracked files plus `ekidata/` and `chika/`.

## File Structure

| File | Role |
|---|---|
| `index.html` | App entry point |
| `app.js` | Map initialization, state management, computation logic |
| `graph.js` | Adjacency list, Dijkstra, MinHeap |
| `data.js` | CSV loading, graph construction |
| `view.js` | SVG rendering, search UI |
| `interaction.js` | Desktop/touch gesture handling |
| `voronoi.js` | Land price Voronoi Canvas layer |
| `utils.js` | General utilities (haversine, color helpers, etc.) |
| `generate-manifest.sh` | Generates `ekidata/manifest.json` |
| `extract-chika.sh` | Extracts land price CSV from GeoJSON |

## Data Sources

- Station data: [ekidata.jp](https://ekidata.jp/)
- Land price data: [National Land Numerical Information (L01)](https://nlftp.mlit.go.jp/ksj/)

## Development

This project was developed with [Claude Code](https://claude.com/claude-code).

## License

[MIT License](LICENSE)
