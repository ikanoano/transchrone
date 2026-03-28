/* data.js - Load CSV data and build the transit graph */

import { loadCSV, haversine, lineColorFromCd, getLineColor } from "./utils.js";

const TRANSFER_TIME = 5;
const SPEED_M_PER_MIN = 800;
const DISTANCE_FACTOR = 1.05;
const WALK_SPEED_M_PER_MIN = 60;
const WALK_DISTANCE_THRESHOLD = 600; // meters
const WALK_GRID_SIZE = 0.01; // degrees (~1km)

export { TRANSFER_TIME };

/* Load all CSV data and build graph structures.
   Returns a data object used by the rest of the application. */
export async function loadData() {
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

  /* Build line color map and line name map */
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
  const stationGroupMembers = new Map();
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
      station_cd, station_g_cd, station_name: row.station_name,
      line_cd, pref_cd, lat, lon,
    });
    let members = stationGroupMembers.get(station_g_cd);
    if (!members) stationGroupMembers.set(station_g_cd, members = []);
    members.push(station_cd);
  }

  /* Pre-parse join rows */
  const joins = [];
  for (const row of joinRows) {
    const st1 = stations.get(Number(row.station_cd1));
    const st2 = stations.get(Number(row.station_cd2));
    if (!st1 || !st2) continue;
    joins.push({ st1, st2, line_cd: Number(row.line_cd) });
  }

  /* Collect distinct line_cd sets per station_g_cd */
  const groupLineSets = new Map();
  for (const [, st] of stations) {
    let lineSet = groupLineSets.get(st.station_g_cd);
    if (!lineSet) groupLineSets.set(st.station_g_cd, lineSet = new Set());
    lineSet.add(st.line_cd);
  }

  /* Build per-line adjacency at station_g_cd level for parallel line detection */
  const lineGroupNeighbors = new Map();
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

  /* Deduplicated line count */
  const groupLineCount = new Map();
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
  const groupInfo = new Map();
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

  /* Build edge list */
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

  /* Rail-connected station_g_cd pairs */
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

  /* Effective line count: station_g_cd with only 1 line and walk edges counts as 2 */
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

  return {
    stations,
    stationGroupMembers,
    lineColorMap,
    lineNameMap,
    lineGroupNeighbors,
    groupInfo,
    groupEffectiveLineCount,
    stationIndex,
    baseEdges,
    chikaRows,
  };
}
