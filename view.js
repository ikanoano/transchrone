/* view.js - SVG rendering, action functions, and search UI.
   Event binding is handled by interaction.js. */

import { labelRotation } from "./utils.js";
import { isReachable, formatTravelTime, timeToColor, getLineColor } from "./utils.js";

/* Initialize the graph view layer on a Leaflet map.
   callbacks: { onRecalculate(), getSelectedStations(), setSelectedStations(map) }
   Returns { buildRenderEdges, buildRenderNodes, rebuildDOM, setPositions, panOffset,
             updateVisibility, getDetailLevel, drawInitial } */
export function initView(map, svgG, data, callbacks) {
  const {
    stations, stationGroupMembers, lineColorMap, lineNameMap,
    lineGroupNeighbors, groupInfo, groupEffectiveLineCount, baseEdges,
  } = data;

  const crs = map.options.crs;
  function projectToZoom0(lat, lon) {
    const p = crs.latLngToPoint(L.latLng(lat, lon), 0);
    return { px: p.x, py: p.y };
  }

  /* --- Render state --- */

  let renderNodes = [];
  let renderEdgeGroups = [];
  let renderWalkLabels = [];
  let minSummedTime = 0;
  let allGroupPrev = [];

  /* Cached D3 selections */
  let selNodeGroups, selEdgeOutlines, selEdgePaths, selWalkLabels;

  /* Cached raw DOM arrays */
  let domNodeGroups, domNodeCircles, domNodeLabels, domNodeTimes;
  let domEdgeOutlines, domEdgePaths, domWalkLabels, domHitTestPaths;
  let nodeIndexByGCd = new Map();
  let highlightGroup = null;
  let hiddenLabels = [];

  /* Reference pixel origin for pan offset */
  let refOriginX = 0, refOriginY = 0, refScale = 1;

  let prevDetailLevel = -1;
  let labelOrder = [];

  /* Viewport culling state */
  let nodeVisible = null;   // Uint8Array, 1=visible

  const LABEL_MIN_DIST = 40;
  const EDGE_OFFSET_PX = 4.5;

  /* --- Helpers --- */

  function getBaseRadius(zoom) {
    if (zoom >= 14) return 13;
    if (zoom >= 12) return 9;
    return 6;
  }

  function getDetailLevel(zoom) {
    if (zoom >= 14) return 2;
    if (zoom >= 12) return 1;
    return 0;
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

  /* --- Build render data --- */

  function buildRenderEdges() {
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

    const edgeGroupMap = new Map();
    const walkLabels = [];
    for (const e of baseEdges) {
      if (e.edgeType === "transfer") continue;
      const srcCoords = groupInfo.get(e.source_g_cd);
      const tgtCoords = groupInfo.get(e.target_g_cd);
      const srcPx = projectToZoom0(srcCoords.lat, srcCoords.lon);
      const tgtPx = projectToZoom0(tgtCoords.lat, tgtCoords.lon);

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

  function buildRenderNodes(summedTimes, selectedSet, allGroupTimes, groupPrevMaps) {
    minSummedTime = summedTimes.size > 0 ? Math.min(...summedTimes.values()) : 0;
    allGroupPrev = groupPrevMaps || [];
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

  /* --- Positioning --- */

  /* Viewport bounds in zoom-0 pixel coordinates with configurable margin.
     margin=0.5 means 50% of viewport width/height added on each side. */
  function getViewBounds(margin) {
    const pb = map.getPixelBounds();
    const inv = 1 / Math.pow(2, map.getZoom());
    const vw = (pb.max.x - pb.min.x) * inv;
    const vh = (pb.max.y - pb.min.y) * inv;
    return {
      L: pb.min.x * inv - vw * margin,
      R: pb.max.x * inv + vw * margin,
      T: pb.min.y * inv - vh * margin,
      B: pb.max.y * inv + vh * margin,
    };
  }

  /* Viewport culling for nodes and walk labels.
     Edge culling is handled inside setPositions at segment level. */
  function cullViewport() {
    const { L, R, T, B } = getViewBounds(0.5);

    /* Nodes (d.px / d.py are zoom-0 coords) */
    if (!nodeVisible || nodeVisible.length !== renderNodes.length) {
      nodeVisible = new Uint8Array(renderNodes.length);
    }
    for (let i = 0, n = renderNodes.length; i < n; i++) {
      const d = renderNodes[i];
      const vis = d.px >= L && d.px <= R && d.py >= T && d.py <= B;
      nodeVisible[i] = vis ? 1 : 0;
      domNodeGroups[i].style.display = vis ? "" : "none";
      if (!vis) domNodeLabels[i].style.display = "none";
    }

    /* Walk labels */
    for (let i = 0, n = renderWalkLabels.length; i < n; i++) {
      const w = renderWalkLabels[i];
      const mx = (w.srcPx + w.tgtPx) * 0.5;
      const my = (w.srcPy + w.tgtPy) * 0.5;
      domWalkLabels[i].style.display =
        (mx >= L && mx <= R && my >= T && my <= B) ? "" : "none";
    }
  }

  /* Build edge path strings, including only segments within the viewport bounds */
  function updateEdgePaths(scale, ox, oy) {
    const { L, R, T, B } = getViewBounds(0.5);
    let outlineIdx = 0, hitTestIdx = 0;
    for (let i = 0, n = renderEdgeGroups.length; i < n; i++) {
      const segs = renderEdgeGroups[i].segments;
      const offs = renderEdgeGroups[i].offsets;
      let d = "";
      for (let j = 0, oj = 0, m = segs.length; j < m; j += 4, oj += 3) {
        const x1 = segs[j], y1 = segs[j + 1], x2 = segs[j + 2], y2 = segs[j + 3];
        if (!((x1 >= L && x1 <= R && y1 >= T && y1 <= B) ||
              (x2 >= L && x2 <= R && y2 >= T && y2 <= B))) continue;
        const onx = offs[oj], ony = offs[oj + 1], opx = offs[oj + 2];
        d += `M${x1 * scale - ox + onx * opx},${y1 * scale - oy + ony * opx}L${x2 * scale - ox + onx * opx},${y2 * scale - oy + ony * opx}`;
      }
      domEdgePaths[i].setAttribute("d", d);
      domEdgePaths[i].style.display = d ? "" : "none";
      if (renderEdgeGroups[i].edgeType === "join") {
        domEdgeOutlines[outlineIdx].setAttribute("d", d);
        domEdgeOutlines[outlineIdx].style.display = d ? "" : "none";
        domHitTestPaths[hitTestIdx].setAttribute("d", d);
        domHitTestPaths[hitTestIdx].style.display = d ? "" : "none";
        outlineIdx++;
        hitTestIdx++;
      }
    }
  }

  function setPositions() {
    const zoom = map.getZoom();
    const scale = Math.pow(2, zoom);
    const origin = map.getPixelOrigin();
    const ox = origin.x, oy = origin.y;
    const baseRadius = getBaseRadius(zoom);

    for (let i = 0, n = renderNodes.length; i < n; i++) {
      const d = renderNodes[i];
      const x = d.px * scale - ox;
      const y = d.py * scale - oy;
      domNodeGroups[i].setAttribute("transform", `translate(${x},${y})`);
      const r = baseRadius * Math.pow(d.lineCount, 0.35);
      domNodeCircles[i].setAttribute("r", r);
      domNodeLabels[i].setAttribute("x", x + r + 3);
      domNodeLabels[i].setAttribute("y", y);
    }

    if (highlightGroup) { highlightGroup.remove(); highlightGroup = null; }

    updateEdgePaths(scale, ox, oy);

    for (let i = 0, n = renderWalkLabels.length; i < n; i++) {
      const w = renderWalkLabels[i];
      domWalkLabels[i].setAttribute("x", (w.srcPx + w.tgtPx) / 2 * scale - ox);
      domWalkLabels[i].setAttribute("y", (w.srcPy + w.tgtPy) / 2 * scale - oy);
    }

    refOriginX = ox;
    refOriginY = oy;
    refScale = scale;
    svgG.attr("transform", null);

    cullViewport();
    cullLabels(scale, ox, oy);
  }

  function cullLabels(scale, ox, oy) {
    const detail = getDetailLevel(map.getZoom());
    if (detail < 1) return;
    const D = detail >= 2 ? 0 : LABEL_MIN_DIST;
    const grid = new Map();
    for (let k = 0, n = labelOrder.length; k < n; k++) {
      const i = labelOrder[k];
      if (!nodeVisible[i]) continue;
      const d = renderNodes[i];
      const x = d.px * scale - ox;
      const y = d.py * scale - oy;
      const cr = Math.floor(x / D);
      const cc = Math.floor(y / D);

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
      const cellKey = `${cr},${cc}`;
      const cell = grid.get(cellKey);
      if (cell) cell.push({ x, y });
      else grid.set(cellKey, [{ x, y }]);
    }
  }

  function panOffset() {
    const origin = map.getPixelOrigin();
    const dx = refOriginX - origin.x;
    const dy = refOriginY - origin.y;
    svgG.attr("transform", `translate(${dx},${dy})`);
    updateEdgePaths(refScale, refOriginX, refOriginY);
    cullViewport();
    cullLabels(refScale, origin.x, origin.y);
  }

  function updateVisibility() {
    const level = getDetailLevel(map.getZoom());
    svgG.attr("class", `leaflet-zoom-hide zoom-${level}`);
    prevDetailLevel = level;
  }

  /* --- Interaction: click, hover, tooltip, context menu --- */

  let isMoving = false;

  const tooltip = document.getElementById("tooltip");
  const contextMenu = document.getElementById("context-menu");

  /* --- Action functions (platform-independent) --- */

  /* Show station info (tooltip content + path highlight).
     Returns the HTML string; display positioning is caller's responsibility. */
  function showStationInfo(station_g_cd) {
    const idx = nodeIndexByGCd.get(station_g_cd);
    if (idx === undefined) return null;
    const d = renderNodes[idx];
    const html = buildTooltipHTML(d);
    if (pathHighlightGCd !== d.station_g_cd) {
      highlightShortestPath(d);
    }
    return html;
  }

  function hideStationInfo() {
    tooltip.style.display = "none";
    if (pathHighlightGCd !== null) {
      if (highlightGroup) { highlightGroup.remove(); highlightGroup = null; }
      pathHighlightGCd = null;
    }
  }

  /* Select a station as origin.
     multi=false: single-select (clear others). multi=true: toggle add/remove. */
  function selectStation(station_g_cd, multi) {
    const idx = nodeIndexByGCd.get(station_g_cd);
    if (idx === undefined) return;
    const d = renderNodes[idx];
    console.log("[transchrone] station selected:", d.station_name, "station_g_cd:", station_g_cd);

    const selectedStations = callbacks.getSelectedStations();
    if (multi) {
      if (selectedStations.has(station_g_cd)) {
        if (selectedStations.size > 1) selectedStations.delete(station_g_cd);
      } else {
        selectedStations.set(station_g_cd, d.station_name);
      }
    } else {
      selectedStations.clear();
      selectedStations.set(station_g_cd, d.station_name);
    }
    callbacks.onRecalculate();
  }

  /* Highlight a transit line (edge group). Returns line name for display. */
  function highlightLine(edgeGroup) {
    if (highlightGroup) highlightGroup.remove();
    const hlG = document.createElementNS("http://www.w3.org/2000/svg", "g");
    hlG.setAttribute("class", "edge-highlight");

    const edgeIdx = renderEdgeGroups.indexOf(edgeGroup);
    const pathD = domEdgePaths[edgeIdx].getAttribute("d");

    const outline = document.createElementNS("http://www.w3.org/2000/svg", "path");
    outline.setAttribute("d", pathD);
    outline.setAttribute("fill", "none");
    outline.setAttribute("stroke", "#fff");
    outline.setAttribute("stroke-width", "7");
    outline.setAttribute("stroke-opacity", "0.9");
    hlG.appendChild(outline);

    const edge = document.createElementNS("http://www.w3.org/2000/svg", "path");
    edge.setAttribute("d", pathD);
    edge.setAttribute("fill", "none");
    edge.setAttribute("stroke", edgeGroup.color);
    edge.setAttribute("stroke-width", "4");
    edge.setAttribute("stroke-opacity", "1");
    hlG.appendChild(edge);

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

    for (const { el, prev } of hiddenLabels) el.style.display = prev;
    hiddenLabels = [];
    const zoom = map.getZoom();
    const baseRadius = getBaseRadius(zoom);
    for (const g_cd of edgeGroup.stationGCds) {
      const idx = nodeIndexByGCd.get(g_cd);
      if (idx === undefined) continue;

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

    svgG.node().appendChild(hlG);
    highlightGroup = hlG;

    const lineName = lineNameMap.get(edgeGroup.line_cd) || `路線${edgeGroup.line_cd}`;
    return { lineName, color: edgeGroup.color };
  }

  function clearHighlight() {
    if (highlightGroup) { highlightGroup.remove(); highlightGroup = null; }
    for (const { el, prev } of hiddenLabels) el.style.display = prev;
    hiddenLabels = [];
    tooltip.style.display = "none";
  }

  function showContextMenu(station_g_cd, x, y) {
    const idx = nodeIndexByGCd.get(station_g_cd);
    if (idx === undefined) return;
    const d = renderNodes[idx];
    tooltip.style.display = "none";

    const lineNames = getGroupLines(d.station_g_cd).map(l => l.name);
    contextMenu.innerHTML = "";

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
    contextMenu.style.left = `${x}px`;
    contextMenu.style.top = `${y}px`;
  }

  function hideContextMenu() {
    contextMenu.style.display = "none";
  }

  /* Navigate to a station and optionally set it as origin */
  function focusStation(station_g_cd, setAsOrigin) {
    const idx = nodeIndexByGCd.get(station_g_cd);
    if (idx === undefined) return;
    const d = renderNodes[idx];
    const info = groupInfo.get(station_g_cd);
    if (info) map.setView([info.lat, info.lon], Math.max(map.getZoom(), 12));
    if (setAsOrigin) {
      const selectedStations = callbacks.getSelectedStations();
      selectedStations.clear();
      selectedStations.set(station_g_cd, d.station_name);
      callbacks.onRecalculate();
    }
  }

  function buildTooltipHTML(d) {
    const lines = getGroupLines(d.station_g_cd).map(({ line_cd, color, name }) => {
      const lineMap = lineGroupNeighbors.get(line_cd);
      const neighbors = lineMap ? lineMap.get(d.station_g_cd) : null;
      const isTerminal = !neighbors || neighbors.size <= 1;
      const suffix = isTerminal ? ' <span style="color:#c00">【終点】</span>' : "";
      return `<div class="line-entry"><span class="line-dot" style="background:${color}"></span>${name}${suffix}</div>`;
    });

    const selectedStations = callbacks.getSelectedStations();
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

  let pathHighlightGCd = null;

  /* Trace shortest path from g_cd back to origin using predecessor map */
  function tracePath(g_cd, groupPrev) {
    const path = [g_cd];
    let cur = g_cd;
    const visited = new Set([cur]);
    while (groupPrev.has(cur)) {
      cur = groupPrev.get(cur);
      if (visited.has(cur)) break;
      visited.add(cur);
      path.push(cur);
    }
    return path;
  }

  function highlightShortestPath(d) {
    if (allGroupPrev.length === 0) return;
    if (d.isSelected) return;
    if (highlightGroup) { highlightGroup.remove(); highlightGroup = null; }

    const hlG = document.createElementNS("http://www.w3.org/2000/svg", "g");
    hlG.setAttribute("class", "path-highlight");
    hlG.style.pointerEvents = "none";

    const pathStations = new Set();

    for (let oi = 0; oi < allGroupPrev.length; oi++) {
      const path = tracePath(d.station_g_cd, allGroupPrev[oi]);
      if (path.length < 2) continue;

      let pathD = "";
      for (let i = 0; i < path.length; i++) {
        const idx = nodeIndexByGCd.get(path[i]);
        if (idx === undefined) break;
        const node = renderNodes[idx];
        const x = node.px * refScale - refOriginX;
        const y = node.py * refScale - refOriginY;
        pathD += i === 0 ? `M${x},${y}` : `L${x},${y}`;
        pathStations.add(path[i]);
      }

      const glow = document.createElementNS("http://www.w3.org/2000/svg", "path");
      glow.setAttribute("d", pathD);
      glow.setAttribute("fill", "none");
      glow.setAttribute("stroke", "#fff");
      glow.setAttribute("stroke-width", "8");
      glow.setAttribute("stroke-opacity", "0.7");
      glow.setAttribute("stroke-linecap", "round");
      glow.setAttribute("stroke-linejoin", "round");
      hlG.appendChild(glow);
    }

    if (pathStations.size === 0) return;

    const sortedPathStations = [...pathStations].sort((a, b) => {
      const ai = nodeIndexByGCd.get(a), bi = nodeIndexByGCd.get(b);
      if (ai === undefined || bi === undefined) return 0;
      return renderNodes[ai].lineCount - renderNodes[bi].lineCount;
    });

    for (const g_cd of sortedPathStations) {
      const idx = nodeIndexByGCd.get(g_cd);
      if (idx === undefined) continue;
      const clone = domNodeGroups[idx].cloneNode(true);
      clone.style.pointerEvents = "none";
      const circle = clone.querySelector("circle.node");
      if (circle) {
        const outerCircle = circle.cloneNode(false);
        outerCircle.setAttribute("stroke", "#fff");
        outerCircle.setAttribute("stroke-width", "7");
        outerCircle.setAttribute("stroke-opacity", "0.7");
        clone.insertBefore(outerCircle, circle);
      }
      hlG.appendChild(clone);
    }

    svgG.node().appendChild(hlG);
    highlightGroup = hlG;
    pathHighlightGCd = d.station_g_cd;
  }

  /* Map movement state (shared with interaction layer) */
  map.on("movestart", () => { isMoving = true; clearHighlight(); hideContextMenu(); });

  /* --- DOM rebuild --- */

  function rebuildDOM() {
    svgG.selectAll("*").remove();

    const joinGroups = renderEdgeGroups.filter((d) => d.edgeType === "join");
    selEdgeOutlines = svgG.selectAll("path.edge-outline")
      .data(joinGroups, (d) => d.key)
      .join("path")
      .attr("class", "edge-outline")
      .attr("fill", "none")
      .attr("stroke", "#fff")
      .attr("stroke-width", 5)
      .attr("stroke-opacity", 0.9);

    selEdgePaths = svgG.selectAll("path.edge-group")
      .data(renderEdgeGroups, (d) => d.key)
      .join("path")
      .attr("class", "edge-group")
      .attr("fill", "none")
      .attr("stroke", (d) => d.color)
      .attr("stroke-width", (d) => d.edgeType === "walk" ? 0.75 : 3)
      .attr("stroke-opacity", (d) => d.edgeType === "walk" ? 0.5 : 0.85)
      .attr("stroke-dasharray", (d) => d.edgeType === "walk" ? "3,2" : null);

    selWalkLabels = svgG.selectAll("text.walk-label")
      .data(renderWalkLabels)
      .join("text")
      .attr("class", "walk-label")
      .attr("text-anchor", "middle")
      .attr("font-size", "9px")
      .attr("fill", "#555")
      .text((d) => `${d.weight.toFixed(1)}分`);

    const hitTestData = renderEdgeGroups.filter(d => d.edgeType === "join");
    svgG.selectAll("path.edge-hit")
      .data(hitTestData, d => d.key)
      .join("path")
      .attr("class", "edge-hit")
      .attr("fill", "none")
      .attr("stroke", "transparent")
      .attr("stroke-width", 15)
      .style("pointer-events", "stroke")
      .style("cursor", "pointer");

    renderNodes.sort((a, b) => {
      if (a.isSelected !== b.isSelected) return a.isSelected ? 1 : -1;
      return a.lineCount - b.lineCount;
    });

    selNodeGroups = svgG.selectAll("g.node-group")
      .data(renderNodes, (d) => d.station_g_cd)
      .join("g")
      .attr("class", "node-group")
      .style("cursor", "pointer")
      .style("pointer-events", "auto");

    selNodeGroups.append("circle")
      .attr("class", "node")
      .attr("cx", 0)
      .attr("cy", 0)
      .attr("fill", (d) =>
        d.isSelected ? "#e00"
        : isReachable(d.travelTime) ? timeToColor(d.travelTime - minSummedTime)
          : "#888"
      )
      .attr("stroke", "#fff")
      .attr("stroke-width", (d) => d.isSelected ? 2 : 1);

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

    const selLabels = svgG.selectAll("text.node-label")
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

    domNodeGroups = selNodeGroups.nodes();
    domNodeCircles = domNodeGroups.map((el) => el.querySelector("circle.node"));
    domNodeLabels = selLabels.nodes();
    domNodeTimes = domNodeGroups.map((el) => el.querySelector("text.node-time"));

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
    domHitTestPaths = svgG.selectAll("path.edge-hit").nodes();

    nodeIndexByGCd = new Map();
    for (let i = 0; i < renderNodes.length; i++) {
      nodeIndexByGCd.set(renderNodes[i].station_g_cd, i);
    }

    prevDetailLevel = -1;
    updateVisibility();
    setPositions();
  }

  /* --- Search UI --- */

  const searchInput = document.getElementById("search-input");
  const searchResults = document.getElementById("search-results");
  const MAX_RESULTS = 20;
  const stationIndex = data.stationIndex;

  /* Default: navigate + set as origin (desktop behavior).
     Touch interaction overrides this via onSearchSelect setter. */
  let searchSelectHandler = (station) => focusStation(station.station_g_cd, true);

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
        searchSelectHandler(s);
      });
      searchResults.appendChild(div);
    }
    searchResults.style.display = "block";
  });

  document.addEventListener("click", (e) => {
    if (!e.target.closest("#search")) searchResults.style.display = "none";
  });

  /* --- Map move handler --- */

  map.on("moveend", () => {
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

  return {
    buildRenderEdges, buildRenderNodes, rebuildDOM,
    /* Action API (platform-independent) */
    showStationInfo, hideStationInfo,
    selectStation, focusStation,
    highlightLine, clearHighlight,
    showContextMenu, hideContextMenu,
    getGroupLines,
    buildTooltipHTML: (g_cd) => {
      const idx = nodeIndexByGCd.get(g_cd);
      return idx !== undefined ? buildTooltipHTML(renderNodes[idx]) : null;
    },
    getRenderNode: (g_cd) => {
      const idx = nodeIndexByGCd.get(g_cd);
      return idx !== undefined ? renderNodes[idx] : null;
    },
    getEdgeGroupsForStation: (g_cd) => {
      return renderEdgeGroups.filter(eg => eg.edgeType === "join" && eg.stationGCds.has(g_cd));
    },
    /* DOM access for interaction layer */
    get svgG() { return svgG; },
    get isMoving() { return isMoving; },
    get highlightGroup() { return highlightGroup; },
    set onSearchSelect(fn) { searchSelectHandler = fn; },
  };
}
