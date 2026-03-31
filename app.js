/* Transchrone - transit travel time visualization (main entry point) */

import { isReachable } from "./utils.js";
import { loadData, TRANSFER_TIME } from "./data.js";
import { buildAdjacencyList, dijkstra } from "./graph.js";
import { initVoronoi } from "./voronoi.js";
import { initView } from "./view.js";
import { initInteraction } from "./interaction.js";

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

  const mapSize = map.getSize();
  const svgEl = d3.select(graphPane).append("svg")
    .attr("width", mapSize.x)
    .attr("height", mapSize.y)
    .style("position", "absolute")
    .style("top", "0")
    .style("left", "0")
    .style("overflow", "visible")
    .style("pointer-events", "none");

  map.on("resize", () => {
    const s = map.getSize();
    svgEl.attr("width", s.x).attr("height", s.y);
  });
  const svgG = svgEl.append("g").attr("class", "leaflet-zoom-hide");

  /* --- Multi-select state --- */

  const selectedStations = new Map();

  /* --- View layer (rendering + interaction) --- */

  const view = initView(map, svgG, data, {
    onRecalculate: () => recalculateMulti(),
    getSelectedStations: () => selectedStations,
  });

  const interaction = initInteraction(map, view, {
    getSelectedStations: () => selectedStations,
  });

  /* --- Dijkstra computation --- */

  function computeGroupTimes(origin_g_cd) {
    const originMembers = stationGroupMembers.get(origin_g_cd) || [];
    if (originMembers.length === 0) return { groupTimes: new Map(), groupPrev: new Map() };
    const originSet = new Set(originMembers);

    const edges = baseEdges.map(e =>
      (e.edgeType === "transfer" && originSet.has(e.source) && originSet.has(e.target))
        ? { ...e, weight: 0 }
        : e
    );
    const adj = buildAdjacencyList(edges);

    const sources = originMembers.map(id => ({ id, dist: 0 }));
    const { dist, prev } = dijkstra(adj, sources);

    const groupTimes = new Map();
    const groupBestStation = new Map();
    for (const [station_cd, d] of dist) {
      const st = stations.get(station_cd);
      if (!st) continue;
      const old = groupTimes.get(st.station_g_cd);
      if (old === undefined || d < old) {
        groupTimes.set(st.station_g_cd, d);
        groupBestStation.set(st.station_g_cd, station_cd);
      }
    }

    /* Build group-level predecessor map by following prev chain
       until leaving the current station group */
    const groupPrev = new Map();
    for (const [g_cd, station_cd] of groupBestStation) {
      let cur = station_cd;
      while (true) {
        const p = prev.get(cur);
        if (p === undefined) break;
        const pSt = stations.get(p);
        if (!pSt) break;
        if (pSt.station_g_cd !== g_cd) {
          groupPrev.set(g_cd, pSt.station_g_cd);
          break;
        }
        cur = p;
      }
    }

    return { groupTimes, groupPrev };
  }

  function recalculateMulti() {
    const origins = [...selectedStations.entries()];
    console.log("[transchrone] recalculateMulti:", origins.map(([g, n]) => `${n}(${g})`).join(", "));
    loading.classList.add("active");

    setTimeout(() => {
      const allResults = origins.map(([g_cd]) => computeGroupTimes(g_cd));
      const allGroupTimes = allResults.map(r => r.groupTimes);
      const allGroupPrev = allResults.map(r => r.groupPrev);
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

      view.buildRenderNodes(summedTimes, selectedSet, allGroupTimes, allGroupPrev);
      view.rebuildDOM();
      interaction.bindDOM();

      const names = origins.map(([, name]) => name);
      document.getElementById("origin-label").textContent =
        names.length === 1 ? `始点: ${names[0]}` : `始点: ${names.join(" + ")}`;
      interaction.updateChips();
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

main().catch(err => {
  console.error(err);
  document.getElementById("loading").innerHTML =
    `<pre style="color:red;font-size:14px;max-width:90vw;overflow:auto">${err.stack || err}</pre>`;
  document.getElementById("loading").classList.add("active");
});
