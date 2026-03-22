/* Transchrone - transit travel time visualization */

const TRANSFER_TIME = 5;
const SPEED_M_PER_MIN = 800;
const DISTANCE_FACTOR = 1.05;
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

/* --- Time-to-color mapping (HSL hue: 240=blue at 0min, 360=red at 90min+) --- */

function timeToColor(minutes) {
  const t = Math.min(minutes, 90) / 90;
  const hue = 240 + t * 120; // 240 -> 360
  return `hsl(${hue}, 90%, 50%)`;
}

/* --- Main application --- */

async function main() {
  const loading = document.getElementById("loading");
  loading.classList.add("active");

  /* Load all CSV data */
  const [stationRows, joinRows, lineRows] = await Promise.all([
    loadCSV("ekidata/station20240426free.csv"),
    loadCSV("ekidata/join20240426.csv"),
    loadCSV("ekidata/line20240426free.csv"),
  ]);

  /* Build line color map */
  const lineColorMap = new Map();
  const lineNameMap = new Map();
  for (const row of lineRows) {
    const line_cd = Number(row.line_cd);
    const e_status = Number(row.e_status);
    if (e_status === 2) continue;
    const color = row.line_color_c
      ? `#${row.line_color_c}`
      : lineColorFromCd(line_cd);
    lineColorMap.set(line_cd, color);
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
    const lat = Number(row.lat);
    const lon = Number(row.lon);
    stations.set(station_cd, {
      station_cd,
      station_g_cd,
      station_name: row.station_name,
      line_cd,
      lat,
      lon,
    });
    if (!stationGroupMembers.has(station_g_cd)) {
      stationGroupMembers.set(station_g_cd, []);
    }
    stationGroupMembers.get(station_g_cd).push(station_cd);
  }

  /* Build Cytoscape graph */
  const cyElements = [];

  /* Add station nodes */
  for (const [station_cd, st] of stations) {
    cyElements.push({
      group: "nodes",
      data: {
        id: String(station_cd),
        station_cd,
        station_g_cd: st.station_g_cd,
        station_name: st.station_name,
        line_cd: st.line_cd,
        lat: st.lat,
        lon: st.lon,
      },
    });
  }

  /* Add join edges (travel time based on distance) */
  for (const row of joinRows) {
    const station_cd1 = Number(row.station_cd1);
    const station_cd2 = Number(row.station_cd2);
    const line_cd = Number(row.line_cd);
    const st1 = stations.get(station_cd1);
    const st2 = stations.get(station_cd2);
    if (!st1 || !st2) continue;

    const dist = haversine(st1.lat, st1.lon, st2.lat, st2.lon);
    const travelTime = (dist * DISTANCE_FACTOR) / SPEED_M_PER_MIN;
    const color = lineColorMap.get(line_cd) || lineColorFromCd(line_cd);

    cyElements.push({
      group: "edges",
      data: {
        id: `j_${station_cd1}_${station_cd2}`,
        source: String(station_cd1),
        target: String(station_cd2),
        weight: travelTime,
        line_cd,
        color,
        edgeType: "join",
      },
    });
  }

  /* Add transfer edges within station groups */
  for (const [station_g_cd, members] of stationGroupMembers) {
    for (let i = 0; i < members.length; i++) {
      for (let j = i + 1; j < members.length; j++) {
        cyElements.push({
          group: "edges",
          data: {
            id: `t_${members[i]}_${members[j]}`,
            source: String(members[i]),
            target: String(members[j]),
            weight: TRANSFER_TIME,
            line_cd: 0,
            color: "#999",
            edgeType: "transfer",
          },
        });
      }
    }
  }

  const baseCy = cytoscape({ elements: cyElements, headless: true });

  /* --- Leaflet map setup --- */

  const map = L.map("map", { preferCanvas: true }).setView([35.681, 139.767], 10);
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    attribution: "&copy; OpenStreetMap contributors",
    maxZoom: 19,
  }).addTo(map);

  /* D3 SVG overlay */
  const svgLayer = L.svg({ interactive: true });
  svgLayer.addTo(map);
  const svg = d3.select(map.getPanes().overlayPane).select("svg");
  const g = svg.append("g").attr("class", "leaflet-zoom-hide");

  /* --- Dijkstra and rendering --- */

  let currentGroupCd = INITIAL_STATION_G_CD;

  function runDijkstra(origin_g_cd) {
    /* Copy graph for computation */
    const cy = cytoscape({
      elements: JSON.parse(JSON.stringify(baseCy.json().elements)),
      headless: true,
    });

    /* Zero out transfer edges at origin group */
    const originMembers = stationGroupMembers.get(origin_g_cd) || [];
    const originSet = new Set(originMembers.map(String));
    cy.edges().forEach((edge) => {
      if (
        edge.data("edgeType") === "transfer" &&
        originSet.has(edge.data("source")) &&
        originSet.has(edge.data("target"))
      ) {
        edge.data("weight", 0);
      }
    });

    /* Run Dijkstra from first member of origin group */
    if (originMembers.length === 0) return null;
    const sourceNode = cy.getElementById(String(originMembers[0]));
    const dijkstra = cy
      .elements()
      .dijkstra({ root: sourceNode, weight: (edge) => edge.data("weight") });

    /* Collect shortest times per station_g_cd */
    const groupTimes = new Map();
    cy.nodes().forEach((node) => {
      const g_cd = node.data("station_g_cd");
      const dist = dijkstra.distanceTo(node);
      if (!groupTimes.has(g_cd) || dist < groupTimes.get(g_cd)) {
        groupTimes.set(g_cd, dist);
      }
    });

    /* Attach times back to nodes */
    cy.nodes().forEach((node) => {
      const g_cd = node.data("station_g_cd");
      node.data("travelTime", groupTimes.get(g_cd));
    });

    return cy;
  }

  function render(cy) {
    g.selectAll("*").remove();
    if (!cy) return;

    const zoom = map.getZoom();
    const showDetails = zoom >= 12;
    const showEdgeLabels = zoom >= 14;

    /* Prepare node data */
    const nodesData = [];
    const seenGroups = new Set();
    cy.nodes().forEach((node) => {
      const d = node.data();
      /* For rendering, show one node per station_g_cd (the one with smallest station_cd) */
      if (seenGroups.has(d.station_g_cd)) return;
      seenGroups.add(d.station_g_cd);
      nodesData.push(d);
    });

    /* Prepare edge data (only join edges, skip transfers) */
    const edgesData = [];
    if (showDetails) {
      cy.edges().forEach((edge) => {
        const d = edge.data();
        if (d.edgeType === "transfer") return;
        const srcData = cy.getElementById(d.source).data();
        const tgtData = cy.getElementById(d.target).data();
        if (!srcData || !tgtData) return;
        edgesData.push({ ...d, srcLat: srcData.lat, srcLon: srcData.lon, tgtLat: tgtData.lat, tgtLon: tgtData.lon });
      });
    }

    /* Project lat/lon to pixel */
    function project(lat, lon) {
      const p = map.latLngToLayerPoint([lat, lon]);
      return p;
    }

    /* Draw edges */
    if (showDetails) {
      g.selectAll("line.edge")
        .data(edgesData)
        .join("line")
        .attr("class", "edge")
        .attr("x1", (d) => project(d.srcLat, d.srcLon).x)
        .attr("y1", (d) => project(d.srcLat, d.srcLon).y)
        .attr("x2", (d) => project(d.tgtLat, d.tgtLon).x)
        .attr("y2", (d) => project(d.tgtLat, d.tgtLon).y)
        .attr("stroke", (d) => d.color)
        .attr("stroke-width", 1.5)
        .attr("stroke-opacity", 0.6);

      /* Edge labels */
      if (showEdgeLabels) {
        g.selectAll("text.edge-label")
          .data(edgesData)
          .join("text")
          .attr("class", "edge-label")
          .attr("x", (d) => (project(d.srcLat, d.srcLon).x + project(d.tgtLat, d.tgtLon).x) / 2)
          .attr("y", (d) => (project(d.srcLat, d.srcLon).y + project(d.tgtLat, d.tgtLon).y) / 2)
          .attr("text-anchor", "middle")
          .attr("font-size", "9px")
          .attr("fill", "#555")
          .text((d) => `${d.weight.toFixed(1)}分`);
      }
    }

    /* Draw nodes */
    const nodeRadius = showDetails ? 5 : 3;

    g.selectAll("circle.node")
      .data(nodesData)
      .join("circle")
      .attr("class", "node")
      .attr("cx", (d) => project(d.lat, d.lon).x)
      .attr("cy", (d) => project(d.lat, d.lon).y)
      .attr("r", nodeRadius)
      .attr("fill", (d) =>
        d.travelTime !== undefined && isFinite(d.travelTime)
          ? timeToColor(d.travelTime)
          : "#888"
      )
      .attr("stroke", "#fff")
      .attr("stroke-width", 0.5)
      .attr("cursor", "pointer")
      .on("click", (event, d) => {
        event.stopPropagation();
        recalculate(d.station_g_cd, d.station_name);
      });

    /* Node labels */
    if (showDetails) {
      g.selectAll("text.node-label")
        .data(nodesData)
        .join("text")
        .attr("class", "node-label")
        .attr("x", (d) => project(d.lat, d.lon).x + nodeRadius + 2)
        .attr("y", (d) => project(d.lat, d.lon).y + 3)
        .attr("font-size", "10px")
        .attr("fill", "#222")
        .attr("pointer-events", "none")
        .text((d) => {
          const t =
            d.travelTime !== undefined && isFinite(d.travelTime)
              ? `${Math.round(d.travelTime)}分`
              : "";
          return `${d.station_name} ${t}`;
        });
    }
  }

  function recalculate(station_g_cd, station_name) {
    const loading = document.getElementById("loading");
    loading.classList.add("active");
    currentGroupCd = station_g_cd;

    /* Use setTimeout to let the loading indicator render */
    setTimeout(() => {
      const cy = runDijkstra(station_g_cd);
      render(cy);
      document.getElementById("origin-label").textContent = `始点: ${station_name || station_g_cd}`;
      loading.classList.remove("active");
      /* Store computed graph for re-render on zoom/pan */
      window._currentCy = cy;
    }, 50);
  }

  /* Re-render on map view change */
  map.on("moveend", () => {
    if (window._currentCy) {
      render(window._currentCy);
    }
  });

  /* Initial calculation */
  const tokyoStation = stations.get(1130101);
  const tokyoName = tokyoStation ? tokyoStation.station_name : "東京";
  recalculate(INITIAL_STATION_G_CD, tokyoName);
}

main().catch(console.error);
