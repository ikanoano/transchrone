/* Transchrone - transit travel time visualization (main entry point) */

import { isReachable } from "./utils.js";
import { loadData, TRANSFER_TIME } from "./data.js";
import { buildAdjacencyList, dijkstra } from "./graph.js";
import { initVoronoi } from "./voronoi.js";
import { initView } from "./view.js";

const INITIAL_STATION_G_CD = 1130101; // Tokyo station

async function main() {
  const loading = document.getElementById("loading");
  loading.classList.add("active");

  const data = await loadData();
  const { stations, stationGroupMembers, groupInfo, baseEdges } = data;

  /* --- Leaflet map setup --- */

  const map = L.map("map").setView([35.681, 139.767], 10);
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    attribution: "&copy; OpenStreetMap contributors",
    maxZoom: 19,
  }).addTo(map);

  /* --- Voronoi land price layer --- */

  const { drawVoronoi } = initVoronoi(map, data.chikaRows);

  /* --- D3 SVG overlay --- */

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
    .style("pointer-events", "none");
  const svgG = svgEl.append("g").attr("class", "leaflet-zoom-hide");

  /* --- Multi-select state --- */

  const selectedStations = new Map();

  /* --- View layer (rendering + interaction) --- */

  const view = initView(map, svgG, data, {
    onRecalculate: () => recalculateMulti(),
    getSelectedStations: () => selectedStations,
  });

  /* --- Dijkstra computation --- */

  function computeGroupTimes(origin_g_cd) {
    const originMembers = stationGroupMembers.get(origin_g_cd) || [];
    if (originMembers.length === 0) return new Map();
    const originSet = new Set(originMembers);

    const edges = baseEdges.map(e =>
      (e.edgeType === "transfer" && originSet.has(e.source) && originSet.has(e.target))
        ? { ...e, weight: 0 }
        : e
    );
    const adj = buildAdjacencyList(edges);

    const sources = originMembers.map(id => ({ id, dist: 0 }));
    const dist = dijkstra(adj, sources);

    const groupTimes = new Map();
    for (const [station_cd, d] of dist) {
      const st = stations.get(station_cd);
      if (!st) continue;
      const prev = groupTimes.get(st.station_g_cd);
      if (prev === undefined || d < prev) groupTimes.set(st.station_g_cd, d);
    }
    return groupTimes;
  }

  function recalculateMulti() {
    const origins = [...selectedStations.entries()];
    console.log("[transchrone] recalculateMulti:", origins.map(([g, n]) => `${n}(${g})`).join(", "));
    loading.classList.add("active");

    setTimeout(() => {
      const allGroupTimes = origins.map(([g_cd]) => computeGroupTimes(g_cd));
      const selectedSet = new Set(selectedStations.keys());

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

      view.buildRenderNodes(summedTimes, selectedSet, allGroupTimes);
      view.rebuildDOM();

      const names = origins.map(([, name]) => name);
      document.getElementById("origin-label").textContent =
        names.length === 1 ? `始点: ${names[0]}` : `始点: ${names.join(" + ")}`;
      console.log("[transchrone] rebuildDOM done");
      loading.classList.remove("active");
    }, 50);
  }

  /* --- Map events --- */

  const zoomLabel = document.getElementById("zoom-level");
  function updateZoomLabel() { zoomLabel.textContent = map.getZoom(); }
  updateZoomLabel();

  map.on("moveend", () => {
    updateZoomLabel();
    drawVoronoi();
  });

  /* --- Initial draw --- */

  drawVoronoi();
  view.buildRenderEdges();

  const tokyoStation = stations.get(1130101);
  const tokyoName = tokyoStation ? tokyoStation.station_name : "東京";
  selectedStations.set(INITIAL_STATION_G_CD, tokyoName);
  recalculateMulti();
}

main().catch(console.error);
