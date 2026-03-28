/* Transchrone - transit travel time visualization */

const TRANSFER_TIME = 5;
const SPEED_M_PER_MIN = 800;
const DISTANCE_FACTOR = 1.05;
const WALK_SPEED_M_PER_MIN = 60;
const WALK_DISTANCE_THRESHOLD = 600; // meters
const WALK_GRID_SIZE = 0.01; // degrees (~1km)
const INITIAL_STATION_G_CD = 1130101; // Tokyo station

/* --- CSV loading --- */

function loadCSV(path) {
  return new Promise((resolve, reject) => {
    Papa.parse(path, {
      download: true,
      header: true,
      skipEmptyLines: true,
      complete: (results) => resolve(results.data),
      error: (err) => reject(err),
    });
  });
}

/* --- Haversine distance in meters --- */

function haversine(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/* --- Color generation from line_cd --- */

function lineColorFromCd(line_cd) {
  const hue = (line_cd * 137) % 360;
  return `hsl(${hue}, 70%, 45%)`;
}

/* --- Resolve line color: use line_color_c if available, otherwise generate --- */

function getLineColor(lineColorMap, line_cd) {
  return lineColorMap.get(line_cd) || lineColorFromCd(line_cd);
}

/* --- Time-to-color mapping (HSL hue: 240=blue at 0min, 360=red at 90min+) --- */

function timeToColor(minutes) {
  const t = Math.min(minutes, 90) / 90;
  const hue = 240 + t * 120; // 240 -> 360
  return `hsl(${hue}, 90%, 50%)`;
}

/* --- Format travel time with reachability check --- */

function isReachable(travelTime) {
  return travelTime !== undefined && isFinite(travelTime);
}

function formatTravelTime(travelTime) {
  return isReachable(travelTime) ? `${Math.round(travelTime)}分` : "到達不可";
}

/* --- Main application --- */

async function main() {
  const loading = document.getElementById("loading");
  loading.classList.add("active");

  /* Load manifest to resolve CSV filenames, then load CSV data */
  const manifest = await fetch("ekidata/manifest.json").then((r) => r.json());
  console.log("[transchrone] manifest:", manifest);
  const [stationRows, joinRows, lineRows, prefRows, chikaRows] = await Promise.all([
    loadCSV(`ekidata/${manifest.station}`),
    loadCSV(`ekidata/${manifest.join}`),
    loadCSV(`ekidata/${manifest.line}`),
    loadCSV("ekidata/pref.csv"),
    loadCSV("chika/L01-26.csv"),
  ]);

  /* Build pref_cd -> pref_name map */
  const prefNameMap = new Map();
  for (const row of prefRows) {
    prefNameMap.set(Number(row.pref_cd), row.pref_name);
  }

  /* Build line color map */
  const lineColorMap = new Map();
  const lineNameMap = new Map();
  for (const row of lineRows) {
    const line_cd = Number(row.line_cd);
    const e_status = Number(row.e_status);
    if (e_status === 2) continue;
    lineColorMap.set(line_cd, row.line_color_c ? `#${row.line_color_c}` : lineColorFromCd(line_cd));
    lineNameMap.set(line_cd, row.line_name);
  }

  /* Filter active stations and build lookup */
  const stations = new Map();
  const stationGroupMembers = new Map(); // station_g_cd -> [station_cd, ...]
  for (const row of stationRows) {
    const e_status = Number(row.e_status);
    if (e_status === 2) continue;
    const station_cd = Number(row.station_cd);
    const station_g_cd = Number(row.station_g_cd);
    const line_cd = Number(row.line_cd);
    const pref_cd = Number(row.pref_cd);
    const lat = Number(row.lat);
    const lon = Number(row.lon);
    stations.set(station_cd, {
      station_cd,
      station_g_cd,
      station_name: row.station_name,
      line_cd,
      pref_cd,
      lat,
      lon,
    });
    let members = stationGroupMembers.get(station_g_cd);
    if (!members) stationGroupMembers.set(station_g_cd, members = []);
    members.push(station_cd);
  }

  /* Pre-parse join rows: resolve station_cd to station objects, skip missing */
  const joins = [];
  for (const row of joinRows) {
    const st1 = stations.get(Number(row.station_cd1));
    const st2 = stations.get(Number(row.station_cd2));
    if (!st1 || !st2) continue;
    joins.push({ st1, st2, line_cd: Number(row.line_cd) });
  }

  /* Collect distinct line_cd sets per station_g_cd */
  const groupLineSets = new Map(); // station_g_cd -> Set<line_cd>
  for (const [, st] of stations) {
    let lineSet = groupLineSets.get(st.station_g_cd);
    if (!lineSet) groupLineSets.set(st.station_g_cd, lineSet = new Set());
    lineSet.add(st.line_cd);
  }

  /* Build per-line adjacency at station_g_cd level for parallel line detection */
  const lineGroupNeighbors = new Map(); // line_cd -> Map<station_g_cd, Set<station_g_cd>>
  for (const { st1, st2, line_cd } of joins) {
    const g1 = st1.station_g_cd, g2 = st2.station_g_cd;
    if (g1 === g2) continue;
    let lineMap = lineGroupNeighbors.get(line_cd);
    if (!lineMap) lineGroupNeighbors.set(line_cd, lineMap = new Map());
    let set1 = lineMap.get(g1);
    if (!set1) lineMap.set(g1, set1 = new Set());
    let set2 = lineMap.get(g2);
    if (!set2) lineMap.set(g2, set2 = new Set());
    set1.add(g2);
    set2.add(g1);
  }

  /* Deduplicated line count: parallel lines (same neighbor signature) count as one */
  const groupLineCount = new Map(); // station_g_cd -> number
  for (const [g_cd, lineSet] of groupLineSets) {
    const signatures = new Set();
    for (const line_cd of lineSet) {
      const lineMap = lineGroupNeighbors.get(line_cd);
      const neighbors = lineMap ? lineMap.get(g_cd) : null;
      const sig = neighbors && neighbors.size > 0
        ? [...neighbors].sort((a, b) => a - b).join(",")
        : `isolated_${line_cd}`;
      signatures.add(sig);
    }
    groupLineCount.set(g_cd, signatures.size);
  }

  /* Compute average coordinates per station_g_cd and build search index */
  const groupInfo = new Map(); // station_g_cd -> { lat, lon, station_name, pref_cd }
  for (const [, st] of stations) {
    const info = groupInfo.get(st.station_g_cd);
    if (info) {
      info.latSum += st.lat;
      info.lonSum += st.lon;
      info.count++;
    } else {
      groupInfo.set(st.station_g_cd, {
        latSum: st.lat, lonSum: st.lon, count: 1,
        station_name: st.station_name, pref_cd: st.pref_cd,
      });
    }
  }
  const stationIndex = [];
  for (const [g_cd, info] of groupInfo) {
    info.lat = info.latSum / info.count;
    info.lon = info.lonSum / info.count;
    const pref_name = prefNameMap.get(info.pref_cd) || "";
    stationIndex.push({ station_g_cd: g_cd, station_name: info.station_name, pref_name, lat: info.lat, lon: info.lon });
  }

  /* Build edge list for graph (adjacency list built per Dijkstra run) */
  const baseEdges = [];

  /* Join edges (travel time based on distance) */
  for (const { st1, st2, line_cd } of joins) {
    const dist = haversine(st1.lat, st1.lon, st2.lat, st2.lon);
    const weight = (dist * DISTANCE_FACTOR) / SPEED_M_PER_MIN;
    baseEdges.push({
      source: st1.station_cd, target: st2.station_cd, weight, line_cd,
      color: getLineColor(lineColorMap, line_cd), edgeType: "join",
      source_g_cd: st1.station_g_cd, target_g_cd: st2.station_g_cd,
    });
  }

  /* Transfer edges within station groups */
  for (const [station_g_cd, members] of stationGroupMembers) {
    for (let i = 0; i < members.length; i++) {
      for (let j = i + 1; j < members.length; j++) {
        baseEdges.push({
          source: members[i], target: members[j], weight: TRANSFER_TIME,
          line_cd: 0, color: "#999", edgeType: "transfer",
          source_g_cd: station_g_cd, target_g_cd: station_g_cd,
        });
      }
    }
  }

  /* Build set of station_g_cd pairs already connected by rail (from lineGroupNeighbors) */
  const railConnectedGroups = new Set();
  for (const [, groupMap] of lineGroupNeighbors) {
    for (const [g1, neighbors] of groupMap) {
      for (const g2 of neighbors) {
        if (g1 < g2) railConnectedGroups.add(`${g1}_${g2}`);
      }
    }
  }

  /* Walk edges between nearby stations with different station_g_cd */
  const walkGrid = new Map();
  for (const [station_cd, st] of stations) {
    const key = `${Math.floor(st.lat / WALK_GRID_SIZE)},${Math.floor(st.lon / WALK_GRID_SIZE)}`;
    let cell = walkGrid.get(key);
    if (!cell) walkGrid.set(key, cell = []);
    cell.push(station_cd);
  }

  const walkEdgeSet = new Set();
  for (const [key, cellStations] of walkGrid) {
    const [row, col] = key.split(",").map(Number);
    const nearby = [];
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        const ns = walkGrid.get(`${row + dr},${col + dc}`);
        if (ns) nearby.push(...ns);
      }
    }
    for (const cd1 of cellStations) {
      const st1 = stations.get(cd1);
      for (const cd2 of nearby) {
        if (cd1 >= cd2) continue;
        const st2 = stations.get(cd2);
        if (st1.station_g_cd === st2.station_g_cd) continue;
        const pairKey = st1.station_g_cd < st2.station_g_cd
          ? `${st1.station_g_cd}_${st2.station_g_cd}`
          : `${st2.station_g_cd}_${st1.station_g_cd}`;
        if (walkEdgeSet.has(pairKey) || railConnectedGroups.has(pairKey)) continue;
        const dist = haversine(st1.lat, st1.lon, st2.lat, st2.lon);
        if (dist > WALK_DISTANCE_THRESHOLD) continue;
        walkEdgeSet.add(pairKey);
        baseEdges.push({
          source: cd1, target: cd2, weight: dist / WALK_SPEED_M_PER_MIN + TRANSFER_TIME,
          line_cd: 0, color: "#666", edgeType: "walk",
          source_g_cd: st1.station_g_cd, target_g_cd: st2.station_g_cd,
        });
      }
    }
  }
  console.log("[transchrone] walk edges added:", walkEdgeSet.size);

  /* Effective line count: for station_g_cd with only 1 line and walk edges, count as 2 */
  const walkConnectedGroups = new Set();
  for (const pairKey of walkEdgeSet) {
    const [g1, g2] = pairKey.split("_").map(Number);
    walkConnectedGroups.add(g1);
    walkConnectedGroups.add(g2);
  }
  const groupEffectiveLineCount = new Map();
  for (const [g_cd, count] of groupLineCount) {
    const effective = (count === 1 && walkConnectedGroups.has(g_cd)) ? 2 : count;
    groupEffectiveLineCount.set(g_cd, effective);
  }

  /* --- Leaflet map setup --- */

  const map = L.map("map").setView([35.681, 139.767], 10);
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    attribution: "&copy; OpenStreetMap contributors",
    maxZoom: 19,
  }).addTo(map);

  /* Voronoi land price overlay (Canvas, behind graph) */
  const voronoiPane = map.createPane("voronoiPane");
  voronoiPane.style.zIndex = 400;
  const voronoiCanvas = document.createElement("canvas");
  voronoiCanvas.style.position = "absolute";
  voronoiCanvas.style.top = "0";
  voronoiCanvas.style.left = "0";
  voronoiPane.appendChild(voronoiCanvas);

  /* D3 SVG overlay - use a custom pane with pointer-events enabled */
  const graphPane = map.createPane("graphPane");
  graphPane.style.zIndex = 450;
  graphPane.style.pointerEvents = "auto";

  const svgEl = d3.select(graphPane).append("svg")
    .style("position", "absolute")
    .style("top", "0")
    .style("left", "0")
    .style("width", "100%")
    .style("height", "100%")
    .style("overflow", "visible")
    .style("pointer-events", "none"); // SVG itself transparent, children opt-in
  const g = svgEl.append("g").attr("class", "leaflet-zoom-hide");
  console.log("[transchrone] SVG overlay initialized", { pane: graphPane, svg: svgEl.node() });

  /* --- Dijkstra --- */

  /* Pre-extract plain arrays for rendering (computed once, reused on every pan/zoom) */
  let renderNodes = []; // { station_g_cd, station_name, px, py, travelTime, travelTimes, isSelected, ... }
  let renderEdgeGroups = []; // { key, color, edgeType, segments: Float64Array }
  let renderWalkLabels = []; // { srcPx, srcPy, tgtPx, tgtPy, weight } for walk edge labels

  /* Multi-select state: station_g_cd -> station_name for each selected origin */
  let selectedStations = new Map();

  /* Minimum summed travel time across all reachable stations (used as color scale zero).
     In single-select mode this is always 0 (the origin itself). */
  let minSummedTime = 0;

  /* Cached D3 selections (set by rebuildDOM, reused by updateVisibility) */
  let selNodeGroups, selEdgeOutlines, selEdgePaths, selWalkLabels;

  /* Cached raw DOM arrays + data (set by rebuildDOM, reused by setPositions) */
  let domNodeGroups, domNodeCircles, domNodeLabels, domNodeTimes, domEdgeOutlines, domEdgePaths, domWalkLabels, domHitTestPaths;
  let nodeIndexByGCd = new Map();
  let highlightGroup = null;
  let hiddenLabels = [];

  /* Reference pixel origin when positions were last fully computed */
  let refOriginX = 0, refOriginY = 0, refScale = 1;

  /* Pre-compute CRS projected coordinates at zoom 0 for a lat/lon pair.
     On each frame, layer point = projected * 2^zoom - pixelOrigin. */
  const crs = map.options.crs;
  function projectToZoom0(lat, lon) {
    const p = crs.latLngToPoint(L.latLng(lat, lon), 0);
    return { px: p.x, py: p.y };
  }

  /* --- Land price Voronoi layer --- */

  /* Parse chika points (lat/lon/price) for Voronoi rendering */
  const chikaData = chikaRows.map(row => ({
    lat: Number(row.lat),
    lon: Number(row.lon),
    price: Number(row.price),
  }));
  console.log("[transchrone] chika points loaded:", chikaData.length);

  /* Color scale state: chikaMin/chikaMax define the price range mapped to
     reversed d3.interpolateViridis (cheap=bright yellow, expensive=dark purple).
     Log scale because prices span several orders of magnitude (5k ~ 5M yen/m²).
     Alpha also scales with price so cheap areas fade into the background. */
  const CHIKA_BASE = 5000; // price at slider position 0
  let chikaMin = CHIKA_BASE, chikaMax = 5000000;
  let chikaVisible = true;
  let chikaColors = []; // pre-computed color string per point
  let chikaAlphas = []; // pre-computed alpha per point

  function recomputeChikaColors() {
    const scale = d3.scaleLog()
      .domain([chikaMin, chikaMax])
      .range([0, 1])
      .clamp(true);
    chikaColors = chikaData.map(d => d3.interpolateViridis(1 - scale(d.price)));
    chikaAlphas = chikaData.map(d => 0.15 + 0.35 * scale(d.price));
  }
  recomputeChikaColors();

  /* Dual-range slider: maps slider value (0..7.5) to price via
     CHIKA_BASE * 10^(v/2.5), then rounds to one digit below the leading
     digit (e.g. 1,234,567 → rounds to 10,000s → 1,230,000). */
  function sliderToPrice(v) {
    const raw = CHIKA_BASE * Math.pow(10, Number(v) / 2.5);
    const step = Math.pow(10, Math.floor(Math.log10(raw)) - 1);
    return Math.round(raw / step) * step;
  }
  function formatPrice(p) { return p.toLocaleString("ja-JP"); }

  /* Control panel: toggle + dual-range slider with fill bar between thumbs */
  const chikaToggle = document.getElementById("chika-toggle");
  const chikaMinSlider = document.getElementById("chika-min");
  const chikaMaxSlider = document.getElementById("chika-max");
  const chikaMinLabel = document.getElementById("chika-min-label");
  const chikaMaxLabel = document.getElementById("chika-max-label");
  const chikaFill = document.getElementById("chika-fill");

  function updateChikaUI() {
    chikaMinLabel.textContent = formatPrice(chikaMin);
    chikaMaxLabel.textContent = formatPrice(chikaMax);
    const pct = (v) => (Number(v) / 7.5) * 100;
    chikaFill.style.left = pct(chikaMinSlider.value) + "%";
    chikaFill.style.width = (pct(chikaMaxSlider.value) - pct(chikaMinSlider.value)) + "%";
  }
  updateChikaUI();

  chikaToggle.addEventListener("change", () => {
    chikaVisible = chikaToggle.checked;
    voronoiPane.style.display = chikaVisible ? "" : "none";
    if (chikaVisible) drawVoronoi();
  });

  /* Each thumb clamps so it cannot cross the other */
  function onChikaSliderInput() {
    if (Number(chikaMinSlider.value) > Number(chikaMaxSlider.value)) {
      chikaMinSlider.value = chikaMaxSlider.value;
    }
    if (Number(chikaMaxSlider.value) < Number(chikaMinSlider.value)) {
      chikaMaxSlider.value = chikaMinSlider.value;
    }
    chikaMin = sliderToPrice(chikaMinSlider.value);
    chikaMax = sliderToPrice(chikaMaxSlider.value);
    if (chikaMax <= chikaMin) chikaMax = chikaMin + 1;
    updateChikaUI();
    recomputeChikaColors();
    if (chikaVisible) drawVoronoi();
  }
  chikaMinSlider.addEventListener("input", onChikaSliderInput);
  chikaMaxSlider.addEventListener("input", onChikaSliderInput);

  function drawVoronoi() {
    if (!chikaVisible) return;

    const size = map.getSize();
    const dpr = window.devicePixelRatio || 1;
    voronoiCanvas.width = size.x * dpr;
    voronoiCanvas.height = size.y * dpr;
    voronoiCanvas.style.width = size.x + "px";
    voronoiCanvas.style.height = size.y + "px";

    /* Position canvas at viewport top-left in layer coordinates.
       Leaflet moves _mapPane via CSS transform; this places the canvas
       so that canvas (0,0) = viewport (0,0) regardless of pan state. */
    const topLeft = map.containerPointToLayerPoint([0, 0]);
    L.DomUtil.setPosition(voronoiCanvas, topLeft);

    const ctx = voronoiCanvas.getContext("2d");
    ctx.scale(dpr, dpr);

    /* Convert geo points to container (viewport) coordinates */
    const pts = new Float64Array(chikaData.length * 2);
    for (let i = 0, n = chikaData.length; i < n; i++) {
      const cp = map.latLngToContainerPoint([chikaData[i].lat, chikaData[i].lon]);
      pts[i * 2] = cp.x;
      pts[i * 2 + 1] = cp.y;
    }

    const delaunay = new d3.Delaunay(pts);
    const voronoi = delaunay.voronoi([0, 0, size.x, size.y]);

    for (let i = 0, n = chikaData.length; i < n; i++) {
      ctx.beginPath();
      voronoi.renderCell(i, ctx);
      ctx.globalAlpha = chikaAlphas[i];
      ctx.fillStyle = chikaColors[i];
      ctx.fill();
    }
  }

  /* Compute shortest travel times from one origin to all station groups.
     Returns Map<station_g_cd, minutes>. */
  function computeGroupTimes(origin_g_cd) {
    const originMembers = stationGroupMembers.get(origin_g_cd) || [];
    if (originMembers.length === 0) return new Map();
    const originSet = new Set(originMembers);

    /* Build adjacency list, zeroing transfer weight at origin group */
    const edges = baseEdges.map(e =>
      (e.edgeType === "transfer" && originSet.has(e.source) && originSet.has(e.target))
        ? { ...e, weight: 0 }
        : e
    );
    const adj = buildAdjacencyList(edges);

    /* Run Dijkstra from all origin stations (distance 0) */
    const sources = originMembers.map(id => ({ id, dist: 0 }));
    const dist = dijkstra(adj, sources);

    /* Aggregate to station_g_cd level (keep minimum) */
    const groupTimes = new Map();
    for (const [station_cd, d] of dist) {
      const st = stations.get(station_cd);
      if (!st) continue;
      const prev = groupTimes.get(st.station_g_cd);
      if (prev === undefined || d < prev) groupTimes.set(st.station_g_cd, d);
    }
    return groupTimes;
  }

  /* Build renderEdgeGroups and renderWalkLabels from the static graph topology.
     Depends only on baseEdges/groupInfo; must be called once after map init. */
  function buildRenderEdges() {
    /* Pre-compute parallel edge offsets for join edges */
    const pairLines = new Map();
    for (const e of baseEdges) {
      if (e.edgeType !== "join") continue;
      const g1 = Math.min(e.source_g_cd, e.target_g_cd);
      const g2 = Math.max(e.source_g_cd, e.target_g_cd);
      const pk = `${g1}_${g2}`;
      let lines = pairLines.get(pk);
      if (!lines) pairLines.set(pk, lines = new Set());
      lines.add(e.line_cd);
    }
    const edgeOffsetMap = new Map();
    for (const [pk, lineSet] of pairLines) {
      const sorted = [...lineSet].sort((a, b) => a - b);
      for (let i = 0; i < sorted.length; i++) {
        edgeOffsetMap.set(`${pk}_${sorted[i]}`, { index: i, total: sorted.length });
      }
    }
    const EDGE_OFFSET_PX = 4.5;

    /* Build edge groups: one group per line_cd (join) or color (walk) */
    const edgeGroupMap = new Map();
    const walkLabels = [];
    for (const e of baseEdges) {
      if (e.edgeType === "transfer") continue;
      const srcCoords = groupInfo.get(e.source_g_cd);
      const tgtCoords = groupInfo.get(e.target_g_cd);
      const srcPx = projectToZoom0(srcCoords.lat, srcCoords.lon);
      const tgtPx = projectToZoom0(tgtCoords.lat, tgtCoords.lon);

      /* Parallel edge offset (screen-pixel fixed; zoom-independent) */
      let offNx = 0, offNy = 0, offPx = 0;
      if (e.edgeType === "join") {
        const g1 = Math.min(e.source_g_cd, e.target_g_cd);
        const g2 = Math.max(e.source_g_cd, e.target_g_cd);
        const info = edgeOffsetMap.get(`${g1}_${g2}_${e.line_cd}`);
        if (info && info.total > 1) {
          const dx = tgtPx.px - srcPx.px;
          const dy = tgtPx.py - srcPx.py;
          const len = Math.sqrt(dx * dx + dy * dy);
          if (len > 0) {
            offNx = -dy / len;
            offNy = dx / len;
            if (offNy > 0 || (offNy === 0 && offNx < 0)) { offNx = -offNx; offNy = -offNy; }
            offPx = (info.index - (info.total - 1) / 2) * EDGE_OFFSET_PX;
          }
        }
      }

      const key = e.edgeType === "walk" ? `walk_${e.color}` : `join_${e.line_cd}`;
      let grp = edgeGroupMap.get(key);
      if (!grp) {
        grp = { key, color: e.color, edgeType: e.edgeType, segments: [], offsets: [],
                line_cd: e.line_cd, stationGCds: new Set(), neighborMap: new Map() };
        edgeGroupMap.set(key, grp);
      }
      grp.segments.push(srcPx.px, srcPx.py, tgtPx.px, tgtPx.py);
      grp.offsets.push(offNx, offNy, offPx);
      if (e.edgeType === "join") {
        grp.stationGCds.add(e.source_g_cd);
        grp.stationGCds.add(e.target_g_cd);
        let srcNbrs = grp.neighborMap.get(e.source_g_cd);
        if (!srcNbrs) grp.neighborMap.set(e.source_g_cd, srcNbrs = []);
        srcNbrs.push(e.target_g_cd);
        let tgtNbrs = grp.neighborMap.get(e.target_g_cd);
        if (!tgtNbrs) grp.neighborMap.set(e.target_g_cd, tgtNbrs = []);
        tgtNbrs.push(e.source_g_cd);
      }

      if (e.edgeType === "walk") {
        walkLabels.push({
          srcPx: srcPx.px, srcPy: srcPx.py,
          tgtPx: tgtPx.px, tgtPy: tgtPx.py,
          weight: e.weight,
        });
      }
    }
    renderWalkLabels = walkLabels;
    const walkGroups = [];
    const joinGroups = [];
    for (const grp of edgeGroupMap.values()) {
      grp.segments = Float64Array.from(grp.segments);
      grp.offsets = Float64Array.from(grp.offsets);
      if (grp.edgeType === "walk") walkGroups.push(grp);
      else joinGroups.push(grp);
    }
    renderEdgeGroups = [...walkGroups, ...joinGroups];
  }

  /* Build renderNodes from summed group times and selected station set.
     allGroupTimes: array of Maps (one per origin) — stored per node for tooltip breakdown. */
  function buildRenderNodes(summedTimes, selectedSet, allGroupTimes) {
    renderNodes = [];
    for (const [g_cd, info] of groupInfo) {
      const proj = projectToZoom0(info.lat, info.lon);
      renderNodes.push({
        station_g_cd: g_cd,
        station_name: info.station_name,
        px: proj.px,
        py: proj.py,
        travelTime: summedTimes.get(g_cd),
        travelTimes: allGroupTimes.length > 1 ? allGroupTimes.map(gt => gt.get(g_cd)) : null,
        lineCount: groupEffectiveLineCount.get(g_cd) || 1,
        isSelected: selectedSet.has(g_cd),
      });
    }
  }

  /* --- Rendering --- */

  let prevDetailLevel = -1; // track zoom detail level to avoid unnecessary DOM rebuilds

  function getBaseRadius(zoom) {
    if (zoom >= 14) return 13;
    if (zoom >= 12) return 9;
    return 6;
  }


  function setPositions() {
    /* Compute and set absolute layer coordinates on all elements.
       Called on zoom change or data change (expensive, but not on pan). */
    const zoom = map.getZoom();
    const scale = Math.pow(2, zoom);
    const origin = map.getPixelOrigin();
    const ox = origin.x, oy = origin.y;
    const baseRadius = getBaseRadius(zoom);

    /* Node groups: one transform per station, per-node radius */
    for (let i = 0, n = renderNodes.length; i < n; i++) {
      const d = renderNodes[i];
      const x = d.px * scale - ox;
      const y = d.py * scale - oy;
      domNodeGroups[i].setAttribute("transform", `translate(${x},${y})`);
      const r = baseRadius * Math.pow(d.lineCount, 0.35);
      domNodeCircles[i].setAttribute("r", r);
      /* Labels are in a separate top layer; position absolutely */
      const labelX = x + r + 3;
      domNodeLabels[i].setAttribute("x", labelX);
      domNodeLabels[i].setAttribute("y", y);
    }

    cullLabels(scale, ox, oy);

    /* Remove stale highlight overlay on zoom change */
    if (highlightGroup) { highlightGroup.remove(); highlightGroup = null; }

    /* Edge paths: one d attribute per group.
       Parallel edge offsets are applied here in screen pixels so spacing
       stays constant regardless of zoom level. */
    let outlineIdx = 0, hitTestIdx = 0;
    for (let i = 0, n = renderEdgeGroups.length; i < n; i++) {
      const segs = renderEdgeGroups[i].segments;
      const offs = renderEdgeGroups[i].offsets;
      let d = "";
      for (let j = 0, oj = 0, m = segs.length; j < m; j += 4, oj += 3) {
        const onx = offs[oj], ony = offs[oj + 1], opx = offs[oj + 2];
        d += `M${segs[j] * scale - ox + onx * opx},${segs[j + 1] * scale - oy + ony * opx}L${segs[j + 2] * scale - ox + onx * opx},${segs[j + 3] * scale - oy + ony * opx}`;
      }
      domEdgePaths[i].setAttribute("d", d);
      if (renderEdgeGroups[i].edgeType === "join") {
        domEdgeOutlines[outlineIdx++].setAttribute("d", d);
        domHitTestPaths[hitTestIdx++].setAttribute("d", d);
      }
    }

    /* Walk edge labels */
    for (let i = 0, n = renderWalkLabels.length; i < n; i++) {
      const w = renderWalkLabels[i];
      domWalkLabels[i].setAttribute("x", (w.srcPx + w.tgtPx) / 2 * scale - ox);
      domWalkLabels[i].setAttribute("y", (w.srcPy + w.tgtPy) / 2 * scale - oy);
    }

    /* Record reference origin for pan offset */
    refOriginX = ox;
    refOriginY = oy;
    refScale = scale;
    g.attr("transform", null);
  }

  const LABEL_MIN_DIST = 40; // minimum pixel distance between visible labels
  let labelOrder = []; // indices sorted by lineCount descending

  function cullLabels(scale, ox, oy) {
    /* Greedy distance-based label culling: process stations in lineCount descending
       order, show label if no already-shown label is within LABEL_MIN_DIST pixels.
       Uses a spatial grid index for O(1) neighbor lookup. */
    const detail = getDetailLevel(map.getZoom());
    if (detail < 1) return;
    const D = detail >= 2 ? 0 : LABEL_MIN_DIST;
    const grid = new Map(); // "cellR,cellC" -> [{x, y}, ...]
    for (let k = 0, n = labelOrder.length; k < n; k++) {
      const i = labelOrder[k];
      const d = renderNodes[i];
      const x = d.px * scale - ox;
      const y = d.py * scale - oy;
      const cr = Math.floor(x / D);
      const cc = Math.floor(y / D);

      /* Check 9 neighboring cells for any shown label within distance D */
      let tooClose = false;
      for (let dr = -1; dr <= 1 && !tooClose; dr++) {
        for (let dc = -1; dc <= 1 && !tooClose; dc++) {
          const cell = grid.get(`${cr + dr},${cc + dc}`);
          if (!cell) continue;
          for (let j = 0; j < cell.length; j++) {
            const ex = x - cell[j].x;
            const ey = y - cell[j].y;
            if (ex * ex + ey * ey < D * D) { tooClose = true; break; }
          }
        }
      }

      if (tooClose) {
        domNodeLabels[i].style.display = "none";
        domNodeTimes[i].style.display = "none";
      } else {
        domNodeLabels[i].style.display = "";
        domNodeTimes[i].style.display = "";
      }
      /* Always register position so suppressed stations still block
         lower-priority ones from filling the gap */
      const cellKey = `${cr},${cc}`;
      const cell = grid.get(cellKey);
      if (cell) cell.push({ x, y });
      else grid.set(cellKey, [{ x, y }]);
    }
  }

  function panOffset() {
    /* On pan (same zoom): apply a single translate to <g> instead of updating every element */
    const origin = map.getPixelOrigin();
    const dx = refOriginX - origin.x;
    const dy = refOriginY - origin.y;
    g.attr("transform", `translate(${dx},${dy})`);
    /* Re-cull labels with shifted origin */
    cullLabels(refScale, origin.x, origin.y);
  }

  /* Distinguish click from drag: only fire recalculate if mouse barely moved */
  let pointerDownPos = null;
  const CLICK_THRESHOLD = 5; // px

  function onStationMouseDown(event) {
    pointerDownPos = { x: event.clientX, y: event.clientY };
  }

  function onStationClick(event, d) {
    if (pointerDownPos) {
      const dx = event.clientX - pointerDownPos.x;
      const dy = event.clientY - pointerDownPos.y;
      if (dx * dx + dy * dy > CLICK_THRESHOLD * CLICK_THRESHOLD) {
        console.log("[transchrone] click suppressed (drag detected)");
        pointerDownPos = null;
        return;
      }
    }
    pointerDownPos = null;
    console.log("[transchrone] station clicked:", d.station_name, "station_g_cd:", d.station_g_cd);
    event.stopPropagation();
    event.preventDefault();

    if (event.ctrlKey || event.metaKey) {
      /* Ctrl/Cmd+click: toggle this station in the multi-selection (keep at least one) */
      if (selectedStations.has(d.station_g_cd)) {
        if (selectedStations.size > 1) selectedStations.delete(d.station_g_cd);
      } else {
        selectedStations.set(d.station_g_cd, d.station_name);
      }
    } else {
      /* Normal click: single-select */
      selectedStations.clear();
      selectedStations.set(d.station_g_cd, d.station_name);
    }
    recalculateMulti();
  }

  /* Unique lines passing through a station group */
  function getGroupLines(station_g_cd) {
    const members = stationGroupMembers.get(station_g_cd) || [];
    const seen = new Set();
    const result = [];
    for (const station_cd of members) {
      const st = stations.get(station_cd);
      if (!st || seen.has(st.line_cd)) continue;
      seen.add(st.line_cd);
      result.push({
        line_cd: st.line_cd,
        color: getLineColor(lineColorMap, st.line_cd),
        name: lineNameMap.get(st.line_cd) || `路線${st.line_cd}`,
      });
    }
    return result;
  }

  /* Tooltip on hover */
  const tooltip = document.getElementById("tooltip");

  function positionTooltip(event) {
    tooltip.style.left = `${event.clientX + 12}px`;
    tooltip.style.top = `${event.clientY + 12}px`;
  }

  function buildTooltipHTML(d) {
    const lines = getGroupLines(d.station_g_cd).map(({ line_cd, color, name }) => {
      const lineMap = lineGroupNeighbors.get(line_cd);
      const neighbors = lineMap ? lineMap.get(d.station_g_cd) : null;
      const isTerminal = !neighbors || neighbors.size <= 1;
      const suffix = isTerminal ? ' <span style="color:#c00">【終点】</span>' : "";
      return `<div class="line-entry"><span class="line-dot" style="background:${color}"></span>${name}${suffix}</div>`;
    });

    /* Multi-select: show per-origin breakdown (e.g. "東京: 15分 + 渋谷: 20分 = 35分") */
    let timeStr;
    if (d.travelTimes) {
      const origins = [...selectedStations.entries()];
      const parts = origins.map(([, name], i) => `${name}: ${formatTravelTime(d.travelTimes[i])}`);
      timeStr = `${parts.join(" + ")} = ${formatTravelTime(d.travelTime)}`;
    } else {
      timeStr = formatTravelTime(d.travelTime);
    }
    return `<strong>${d.station_name}</strong> (${timeStr})<br>${lines.join("")}`;
  }

  function onStationMouseOver(event, d) {
    tooltip.innerHTML = buildTooltipHTML(d);
    tooltip.style.display = "block";
    positionTooltip(event);
  }

  function onStationMouseOut() {
    tooltip.style.display = "none";
  }

  /* Context menu on right-click */
  const contextMenu = document.getElementById("context-menu");

  function hideContextMenu() {
    contextMenu.style.display = "none";
  }

  function onStationContextMenu(event, d) {
    event.preventDefault();
    event.stopPropagation();
    tooltip.style.display = "none";

    const lineNames = getGroupLines(d.station_g_cd).map(l => l.name);

    contextMenu.innerHTML = "";

    /* Menu item helper */
    function addItem(label, action) {
      const div = document.createElement("div");
      div.textContent = label;
      div.addEventListener("click", () => { hideContextMenu(); action(); });
      contextMenu.appendChild(div);
    }

    addItem(`「${d.station_name}」をコピー`, () => {
      navigator.clipboard.writeText(d.station_name);
    });

    for (const name of lineNames) {
      addItem(`「${name}」をコピー`, () => {
        navigator.clipboard.writeText(name);
      });
    }

    contextMenu.style.display = "block";
    contextMenu.style.left = `${event.clientX}px`;
    contextMenu.style.top = `${event.clientY}px`;
  }

  /* Hide context menu on any click or map interaction */
  document.addEventListener("click", hideContextMenu);
  /* isMoving suppresses edge hover while the map is panning/zooming. */
  let isMoving = false;
  map.on("movestart", hideContextMenu);
  map.on("movestart", () => { isMoving = true; clearEdgeHighlight(); });

  /* Edge hover highlight: clone edge path + stations into a top-level overlay */
  function onEdgeMouseOver(event, edgeGroup) {
    if (isMoving) return;
    if (highlightGroup) highlightGroup.remove();
    const hlG = document.createElementNS("http://www.w3.org/2000/svg", "g");
    hlG.setAttribute("class", "edge-highlight");

    const edgeIdx = renderEdgeGroups.indexOf(edgeGroup);
    const pathD = domEdgePaths[edgeIdx].getAttribute("d");

    /* Edge outline */
    const outline = document.createElementNS("http://www.w3.org/2000/svg", "path");
    outline.setAttribute("d", pathD);
    outline.setAttribute("fill", "none");
    outline.setAttribute("stroke", "#fff");
    outline.setAttribute("stroke-width", "7");
    outline.setAttribute("stroke-opacity", "0.9");
    hlG.appendChild(outline);

    /* Edge path */
    const edge = document.createElementNS("http://www.w3.org/2000/svg", "path");
    edge.setAttribute("d", pathD);
    edge.setAttribute("fill", "none");
    edge.setAttribute("stroke", edgeGroup.color);
    edge.setAttribute("stroke-width", "4");
    edge.setAttribute("stroke-opacity", "1");
    hlG.appendChild(edge);

    /* Clone station circles (with time text inside); stroke in line color */
    for (const g_cd of edgeGroup.stationGCds) {
      const idx = nodeIndexByGCd.get(g_cd);
      if (idx === undefined) continue;
      const clone = domNodeGroups[idx].cloneNode(true);
      const timeText = clone.querySelector("text.node-time");
      if (timeText) timeText.style.display = "";
      const circle = clone.querySelector("circle.node");
      if (circle) {
        const outerCircle = circle.cloneNode(false);
        outerCircle.setAttribute("stroke", "#fff");
        outerCircle.setAttribute("stroke-width", "5");
        clone.insertBefore(outerCircle, circle);
        circle.setAttribute("stroke", edgeGroup.color);
        circle.setAttribute("stroke-width", "3");
      }
      hlG.appendChild(clone);
    }

    /* Clone station name labels on top, rotated perpendicular to the track */
    hiddenLabels = [];
    const zoom = map.getZoom();
    const baseRadius = getBaseRadius(zoom);
    for (const g_cd of edgeGroup.stationGCds) {
      const idx = nodeIndexByGCd.get(g_cd);
      if (idx === undefined) continue;

      /* Hide the original label, preserving its current display state for restore */
      const labelEl = domNodeLabels[idx];
      hiddenLabels.push({ el: labelEl, prev: labelEl.style.display });
      labelEl.style.display = "none";

      const clone = domNodeLabels[idx].cloneNode(true);
      clone.style.display = "";
      clone.setAttribute("font-size", "20px");
      clone.setAttribute("stroke-width", 6);

      const node = renderNodes[idx];
      const cx = node.px * refScale - refOriginX;
      const cy = node.py * refScale - refOriginY;
      const r = baseRadius * Math.pow(node.lineCount, 0.35);

      const neighbors = edgeGroup.neighborMap.get(g_cd) || [];
      const vectors = neighbors.map(ncd => {
        const ni = nodeIndexByGCd.get(ncd);
        if (ni === undefined) return null;
        const nn = renderNodes[ni];
        const dx = nn.px - node.px, dy = nn.py - node.py;
        const len = Math.sqrt(dx * dx + dy * dy);
        return len > 0 ? { x: dx / len, y: dy / len } : null;
      }).filter(Boolean);

      const { angle, flip } = labelRotation(vectors);
      clone.setAttribute("x", flip ? cx - r - 3 : cx + r + 3);
      clone.setAttribute("y", cy);
      if (flip) clone.setAttribute("text-anchor", "end");
      clone.setAttribute("transform", `rotate(${angle},${cx},${cy})`);

      hlG.appendChild(clone);
    }

    g.node().appendChild(hlG);
    highlightGroup = hlG;

    /* Tooltip: reuse same element and line-dot style as station tooltip */
    const lineName = lineNameMap.get(edgeGroup.line_cd) || `路線${edgeGroup.line_cd}`;
    tooltip.innerHTML = `<div class="line-entry"><span class="line-dot" style="background:${edgeGroup.color}"></span><strong>${lineName}</strong></div>`;
    tooltip.style.display = "block";
    positionTooltip(event);
  }

  /* Remove the highlight overlay and restore hidden labels. */
  function clearEdgeHighlight() {
    if (highlightGroup) { highlightGroup.remove(); highlightGroup = null; }
    for (const { el, prev } of hiddenLabels) el.style.display = prev;
    hiddenLabels = [];
    tooltip.style.display = "none";
  }

  function onEdgeMouseOut() {
    clearEdgeHighlight();
  }

  function rebuildDOM() {
    /* Rebuild all SVG elements (called only when data changes after recalculate) */
    g.selectAll("*").remove();

    /* Edge outlines - white border behind join edges for contrast */
    const joinGroups = renderEdgeGroups.filter((d) => d.edgeType === "join");
    selEdgeOutlines = g.selectAll("path.edge-outline")
      .data(joinGroups, (d) => d.key)
      .join("path")
      .attr("class", "edge-outline")
      .attr("fill", "none")
      .attr("stroke", "#fff")
      .attr("stroke-width", 5)
      .attr("stroke-opacity", 0.9);

    /* Edges - one <path> per color+edgeType group */
    selEdgePaths = g.selectAll("path.edge-group")
      .data(renderEdgeGroups, (d) => d.key)
      .join("path")
      .attr("class", "edge-group")
      .attr("fill", "none")
      .attr("stroke", (d) => d.color)
      .attr("stroke-width", (d) => d.edgeType === "walk" ? 0.75 : 3)
      .attr("stroke-opacity", (d) => d.edgeType === "walk" ? 0.5 : 0.85)
      .attr("stroke-dasharray", (d) => d.edgeType === "walk" ? "3,2" : null);

    /* Walk edge labels */
    selWalkLabels = g.selectAll("text.walk-label")
      .data(renderWalkLabels)
      .join("text")
      .attr("class", "walk-label")
      .attr("text-anchor", "middle")
      .attr("font-size", "9px")
      .attr("fill", "#555")
      .text((d) => `${d.weight.toFixed(1)}分`);

    /* Hit-test paths for join edges: wide invisible strokes above edges, below nodes */
    const hitTestData = renderEdgeGroups.filter(d => d.edgeType === "join");
    g.selectAll("path.edge-hit")
      .data(hitTestData, d => d.key)
      .join("path")
      .attr("class", "edge-hit")
      .attr("fill", "none")
      .attr("stroke", "transparent")
      .attr("stroke-width", 15)
      .style("pointer-events", "stroke")
      .style("cursor", "pointer")
      .on("mouseover", onEdgeMouseOver)
      .on("mousemove", positionTooltip)
      .on("mouseout", onEdgeMouseOut);

    /* Sort renderNodes by lineCount ascending so important stations render on top.
       Selected stations are always last (topmost). */
    renderNodes.sort((a, b) => {
      if (a.isSelected !== b.isSelected) return a.isSelected ? 1 : -1;
      return a.lineCount - b.lineCount;
    });

    /* Nodes - one <g> per station containing circle + time text */
    selNodeGroups = g.selectAll("g.node-group")
      .data(renderNodes, (d) => d.station_g_cd)
      .join("g")
      .attr("class", "node-group")
      .style("cursor", "pointer")
      .style("pointer-events", "auto")
      .on("mousedown", onStationMouseDown)
      .on("click", onStationClick)
      .on("mouseover", onStationMouseOver)
      .on("mousemove", positionTooltip)
      .on("mouseout", onStationMouseOut)
      .on("contextmenu", onStationContextMenu);

    /* Circle inside each node group (positioned at origin of the group) */
    selNodeGroups.append("circle")
      .attr("class", "node")
      .attr("cx", 0)
      .attr("cy", 0)
      .attr("fill", (d) =>
        d.isSelected ? "#e00"
        /* Subtract the global minimum so the closest station maps to 0 (blue),
           matching the single-origin behavior where the origin itself is 0. */
        : isReachable(d.travelTime) ? timeToColor(d.travelTime - minSummedTime)
          : "#888"
      )
      .attr("stroke", "#fff")
      .attr("stroke-width", (d) => d.isSelected ? 2 : 1);

    /* Travel time text centered inside the node circle */
    selNodeGroups.append("text")
      .attr("class", "node-time")
      .attr("x", 0)
      .attr("y", 0)
      .attr("text-anchor", "middle")
      .attr("dominant-baseline", "central")
      .attr("font-weight", "bold")
      .attr("fill", (d) => d.isSelected ? "#fff" : "#000")
      .attr("stroke", (d) => d.isSelected ? "#e00" : "#fff")
      .attr("stroke-width", 2.5)
      .attr("paint-order", "stroke")
      .text((d) => isReachable(d.travelTime) ? Math.round(d.travelTime) : "");

    /* Station name labels - separate layer on top of all nodes for z-order */
    const selLabels = g.selectAll("text.node-label")
      .data(renderNodes, (d) => d.station_g_cd)
      .join("text")
      .attr("class", "node-label")
      .attr("font-size", "16px")
      .attr("font-weight", "bold")
      .attr("fill", (d) => d.isSelected ? "#e00" : "#000")
      .attr("stroke", "#fff")
      .attr("stroke-width", 3)
      .attr("paint-order", "stroke")
      .attr("dominant-baseline", "central")
      .style("pointer-events", "none")
      .text((d) => d.station_name);

    /* Cache raw DOM arrays for setPositions */
    domNodeGroups = selNodeGroups.nodes();
    domNodeCircles = domNodeGroups.map((el) => el.querySelector("circle.node"));
    domNodeLabels = selLabels.nodes();
    domNodeTimes = domNodeGroups.map((el) => el.querySelector("text.node-time"));

    /* Build label priority order (lineCount descending) for grid-based culling.
       Selected stations always get highest priority (never culled). */
    labelOrder = new Array(renderNodes.length);
    for (let i = 0; i < labelOrder.length; i++) labelOrder[i] = i;
    labelOrder.sort((a, b) => {
      const ao = renderNodes[a].isSelected, bo = renderNodes[b].isSelected;
      if (ao !== bo) return ao ? -1 : 1;
      return renderNodes[b].lineCount - renderNodes[a].lineCount;
    });
    domEdgeOutlines = selEdgeOutlines.nodes();
    domEdgePaths = selEdgePaths.nodes();
    domWalkLabels = selWalkLabels.nodes();
    domHitTestPaths = g.selectAll("path.edge-hit").nodes();

    /* Build station_g_cd -> renderNodes index map for edge highlight */
    nodeIndexByGCd = new Map();
    for (let i = 0; i < renderNodes.length; i++) {
      nodeIndexByGCd.set(renderNodes[i].station_g_cd, i);
    }

    /* Apply visibility and positions */
    prevDetailLevel = -1;
    updateVisibility();
    setPositions();
  }

  function updateVisibility() {
    /* Switch CSS class on <g> to control visibility and sizing */
    const level = getDetailLevel(map.getZoom());
    g.attr("class", `leaflet-zoom-hide zoom-${level}`);
    prevDetailLevel = level;
  }

  function getDetailLevel(zoom) {
    if (zoom >= 14) return 2; // nodes + labels + edges + walk labels
    if (zoom >= 12) return 1; // nodes + labels + edges
    return 0; // nodes only
  }

  /* Run Dijkstra for all selected origins, sum times, then rebuild and redraw. */
  function recalculateMulti() {
    const origins = [...selectedStations.entries()]; // [[g_cd, name], ...]
    console.log("[transchrone] recalculateMulti:", origins.map(([g, n]) => `${n}(${g})`).join(", "));
    const loading = document.getElementById("loading");
    loading.classList.add("active");

    setTimeout(() => {
      const allGroupTimes = origins.map(([g_cd]) => computeGroupTimes(g_cd));
      const selectedSet = new Set(selectedStations.keys());

      /* Sum travel times across all origins; mark unreachable if any origin cannot reach */
      const summedTimes = new Map();
      for (const [g_cd] of groupInfo) {
        let sum = 0;
        let reachable = true;
        for (const gt of allGroupTimes) {
          const t = gt.get(g_cd);
          if (!isReachable(t)) { reachable = false; break; }
          sum += t;
        }
        if (reachable) summedTimes.set(g_cd, sum);
      }

      /* Minimum summed time = color scale zero (the "best location" in the network) */
      minSummedTime = summedTimes.size > 0 ? Math.min(...summedTimes.values()) : 0;

      buildRenderNodes(summedTimes, selectedSet, allGroupTimes);
      rebuildDOM();

      const names = origins.map(([, name]) => name);
      document.getElementById("origin-label").textContent =
        names.length === 1 ? `始点: ${names[0]}` : `始点: ${names.join(" + ")}`;
      console.log("[transchrone] rebuildDOM done, nodes:", renderNodes.length, "edgeGroups:", renderEdgeGroups.length);
      loading.classList.remove("active");
    }, 50);
  }

  /* On map view change:
     - zoom changed: recalculate all positions + visibility (expensive but infrequent)
     - pan only: apply single translate to <g> (O(1)) */
  const zoomLabel = document.getElementById("zoom-level");
  function updateZoomLabel() { zoomLabel.textContent = map.getZoom(); }
  updateZoomLabel();

  map.on("moveend", () => {
    updateZoomLabel();
    drawVoronoi();
    if (renderNodes.length === 0) return;
    const scale = Math.pow(2, map.getZoom());
    if (scale !== refScale) {
      const newLevel = getDetailLevel(map.getZoom());
      if (newLevel !== prevDetailLevel) {
        updateVisibility();
      }
      setPositions();
    } else {
      panOffset();
    }
    isMoving = false;
  });

  /* Search UI */
  const searchInput = document.getElementById("search-input");
  const searchResults = document.getElementById("search-results");
  const MAX_RESULTS = 20;

  searchInput.addEventListener("input", () => {
    const q = searchInput.value.trim();
    searchResults.innerHTML = "";
    if (!q) { searchResults.style.display = "none"; return; }
    const matches = stationIndex.filter((s) => s.station_name.includes(q)).slice(0, MAX_RESULTS);
    if (matches.length === 0) { searchResults.style.display = "none"; return; }
    for (const s of matches) {
      const div = document.createElement("div");
      div.textContent = s.pref_name ? `${s.station_name}（${s.pref_name}）` : s.station_name;
      div.addEventListener("click", () => {
        searchInput.value = "";
        searchResults.style.display = "none";
        map.setView([s.lat, s.lon], Math.max(map.getZoom(), 12));
        /* Search always resets to single-select */
        selectedStations.clear();
        selectedStations.set(s.station_g_cd, s.station_name);
        recalculateMulti();
      });
      searchResults.appendChild(div);
    }
    searchResults.style.display = "block";
  });

  /* Hide results on outside click */
  document.addEventListener("click", (e) => {
    if (!e.target.closest("#search")) searchResults.style.display = "none";
  });

  /* Initial draw (moveend listener is registered after setView, so it
     won't fire for the initial view — draw Voronoi explicitly here) */
  drawVoronoi();

  /* Build edge groups once (topology is static; reused across all recalculations) */
  buildRenderEdges();

  /* Initial calculation: Tokyo station as single origin */
  const tokyoStation = stations.get(1130101);
  const tokyoName = tokyoStation ? tokyoStation.station_name : "東京";
  selectedStations.set(INITIAL_STATION_G_CD, tokyoName);
  recalculateMulti();
}

main().catch(console.error);
