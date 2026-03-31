/* interaction.js - Platform-specific gesture recognition.
   Binds touch or mouse events to view action functions.
   Desktop: hover, click, ctrl+click, right-click, edge hover.
   Touch: tap (bottom panel), long-press (context menu), panel-based line highlight. */

import { formatTravelTime, isReachable } from "./utils.js";

const CLICK_THRESHOLD = 5;
const LONG_PRESS_MS = 500;

export const isTouch = matchMedia("(pointer: coarse)").matches;

/* Bind interaction handlers after each rebuildDOM.
   Called once at init to set up global listeners, returns a bindDOM function
   that must be called after each rebuildDOM. */
export function initInteraction(map, view, callbacks) {
  if (isTouch) document.body.classList.add("touch");
  return isTouch
    ? initTouchInteraction(map, view, callbacks)
    : initDesktopInteraction(map, view);
}

/* --- Desktop (mouse) interaction --- */

function initDesktopInteraction(map, view) {
  const tooltip = document.getElementById("tooltip");

  function positionTooltip(event) {
    tooltip.style.left = `${event.clientX + 12}px`;
    tooltip.style.top = `${event.clientY + 12}px`;
  }

  document.addEventListener("click", () => view.hideContextMenu());

  let pointerDownPos = null;

  function bindDOM() {
    const nodeGroups = view.svgG.selectAll("g.node-group");
    const hitPaths = view.svgG.selectAll("path.edge-hit");

    nodeGroups
      .on("mousedown", (event) => {
        pointerDownPos = { x: event.clientX, y: event.clientY };
      })
      .on("click", (event, d) => {
        if (pointerDownPos) {
          const dx = event.clientX - pointerDownPos.x;
          const dy = event.clientY - pointerDownPos.y;
          if (dx * dx + dy * dy > CLICK_THRESHOLD * CLICK_THRESHOLD) {
            pointerDownPos = null;
            return;
          }
        }
        pointerDownPos = null;
        event.stopPropagation();
        event.preventDefault();
        view.selectStation(d.station_g_cd, event.ctrlKey || event.metaKey);
      })
      .on("mouseover", (event, d) => {
        const html = view.showStationInfo(d.station_g_cd);
        if (html) {
          tooltip.innerHTML = html;
          tooltip.style.display = "block";
          positionTooltip(event);
        }
      })
      .on("mousemove", (event) => positionTooltip(event))
      .on("mouseout", (event) => {
        if (view.highlightGroup && view.highlightGroup.contains(event.relatedTarget)) return;
        view.hideStationInfo();
      })
      .on("contextmenu", (event, d) => {
        event.preventDefault();
        event.stopPropagation();
        view.showContextMenu(d.station_g_cd, event.clientX, event.clientY);
      });

    hitPaths
      .on("mouseover", (event, edgeGroup) => {
        if (view.isMoving) return;
        const info = view.highlightLine(edgeGroup);
        if (info) {
          tooltip.innerHTML = `<div class="line-entry"><span class="line-dot" style="background:${info.color}"></span><strong>${info.lineName}</strong></div>`;
          tooltip.style.display = "block";
          positionTooltip(event);
        }
      })
      .on("mousemove", (event) => positionTooltip(event))
      .on("mouseout", () => view.clearHighlight());
  }

  function updateChips() { /* no-op on desktop */ }

  return { bindDOM, updateChips };
}

/* --- Touch interaction --- */

function initTouchInteraction(map, view, callbacks) {
  const panel = document.getElementById("bottom-panel");
  const searchToggle = document.getElementById("search-toggle");
  const searchEl = document.getElementById("search");
  const searchInput = document.getElementById("search-input");
  const chipsRow = document.querySelector("#origin-chips .chips-row");

  let longPressTimer = null;
  let touchStartPos = null;
  let longPressFired = false;
  let activePanelGCd = null;

  /* --- Bottom panel --- */

  function showPanel(station_g_cd) {
    const html = view.showStationInfo(station_g_cd);
    if (!html) return;
    activePanelGCd = station_g_cd;

    const node = view.getRenderNode(station_g_cd);
    const lines = view.getGroupLines(station_g_cd);
    const selectedStations = callbacks.getSelectedStations();

    /* Build time display */
    let timeStr;
    if (node.travelTimes) {
      const origins = [...selectedStations.entries()];
      const parts = origins.map(([, name], i) => `${name}: ${formatTravelTime(node.travelTimes[i])}`);
      timeStr = `${parts.join(" + ")} = ${formatTravelTime(node.travelTime)}`;
    } else {
      timeStr = formatTravelTime(node.travelTime);
    }

    panel.innerHTML = "";

    /* Header */
    const header = document.createElement("div");
    header.className = "panel-header";
    const title = document.createElement("strong");
    title.textContent = node.station_name;
    const close = document.createElement("button");
    close.className = "panel-close";
    close.textContent = "\u00d7";
    close.addEventListener("click", hidePanel);
    header.append(title, close);
    panel.appendChild(header);

    /* Travel time */
    if (isReachable(node.travelTime)) {
      const timeDiv = document.createElement("div");
      timeDiv.className = "panel-time";
      timeDiv.textContent = timeStr;
      panel.appendChild(timeDiv);
    }

    /* Line entries (tappable → line highlight) */
    for (const { line_cd, color, name } of lines) {
      const entry = document.createElement("div");
      entry.className = "line-entry";
      entry.innerHTML = `<span class="line-dot" style="background:${color}"></span>${name}`;
      entry.addEventListener("click", () => {
        const edgeGroups = view.getEdgeGroupsForStation(station_g_cd);
        const eg = edgeGroups.find(eg => eg.line_cd === line_cd);
        if (eg) view.highlightLine(eg);
      });
      panel.appendChild(entry);
    }

    panel.classList.add("active");
  }

  function hidePanel() {
    panel.classList.remove("active");
    view.hideStationInfo();
    view.clearHighlight();
    activePanelGCd = null;
  }

  /* Dismiss panel on map tap (but not on panel itself) */
  map.getContainer().addEventListener("click", (e) => {
    if (!activePanelGCd) return;
    if (panel.contains(e.target)) return;
    hidePanel();
  });

  /* --- Search toggle --- */

  searchToggle.addEventListener("click", () => {
    searchEl.classList.add("expanded");
    searchToggle.style.display = "none";
    searchInput.focus();
  });

  document.addEventListener("click", (e) => {
    if (searchEl.classList.contains("expanded") &&
        !e.target.closest("#search") && !e.target.closest("#search-toggle")) {
      searchEl.classList.remove("expanded");
      searchToggle.style.display = "flex";
    }
  });

  /* --- Context menu with origin actions --- */

  function showTouchContextMenu(station_g_cd, x, y) {
    /* Use view's base context menu, then add origin actions */
    view.showContextMenu(station_g_cd, x, y);
    const contextMenu = document.getElementById("context-menu");
    const node = view.getRenderNode(station_g_cd);
    if (!node) return;

    const selectedStations = callbacks.getSelectedStations();

    /* Separator */
    const sep = document.createElement("div");
    sep.style.borderTop = "1px solid #eee";
    sep.style.margin = "4px 0";
    sep.style.padding = "0";
    sep.style.cursor = "default";
    contextMenu.appendChild(sep);

    /* "Set as origin" */
    const setOriginItem = document.createElement("div");
    setOriginItem.textContent = "この駅を始点にする";
    setOriginItem.addEventListener("click", () => {
      view.hideContextMenu();
      hidePanel();
      view.selectStation(station_g_cd, false);
    });
    contextMenu.appendChild(setOriginItem);

    /* "Add/remove from origins" */
    if (selectedStations.has(station_g_cd) && selectedStations.size > 1) {
      const removeItem = document.createElement("div");
      removeItem.textContent = "始点から外す";
      removeItem.addEventListener("click", () => {
        view.hideContextMenu();
        hidePanel();
        view.selectStation(station_g_cd, true);
      });
      contextMenu.appendChild(removeItem);
    } else if (!selectedStations.has(station_g_cd)) {
      const addItem = document.createElement("div");
      addItem.textContent = "始点に追加する";
      addItem.addEventListener("click", () => {
        view.hideContextMenu();
        hidePanel();
        view.selectStation(station_g_cd, true);
      });
      contextMenu.appendChild(addItem);
    }
  }

  /* --- Origin chips --- */

  function updateChips() {
    const selectedStations = callbacks.getSelectedStations();
    chipsRow.innerHTML = "";
    for (const [g_cd, name] of selectedStations) {
      const chip = document.createElement("span");
      chip.className = "chip";
      chip.textContent = name;
      if (selectedStations.size > 1) {
        const btn = document.createElement("button");
        btn.className = "chip-remove";
        btn.textContent = "\u00d7";
        btn.addEventListener("click", (e) => {
          e.stopPropagation();
          view.selectStation(g_cd, true);
        });
        chip.appendChild(btn);
      }
      chip.addEventListener("click", () => {
        view.focusStation(g_cd, false);
      });
      chipsRow.appendChild(chip);
    }
  }

  /* --- Search override: navigate + show panel (don't set origin) --- */

  view.onSearchSelect = (station) => {
    view.focusStation(station.station_g_cd, false);
    searchEl.classList.remove("expanded");
    searchToggle.style.display = "flex";
    /* Show panel after map finishes moving */
    map.once("moveend", () => showPanel(station.station_g_cd));
  };

  /* --- Hide graph during pinch zoom --- */

  const svgEl = view.svgG.node().closest("svg");
  map.getContainer().addEventListener("touchstart", (e) => {
    if (e.touches.length >= 2) svgEl.style.opacity = "0";
  }, { passive: true });
  map.on("zoomstart", () => { svgEl.style.opacity = "0"; });
  map.on("moveend", () => { svgEl.style.opacity = ""; });

  /* --- Default chika off on touch --- */
  const chikaToggle = document.getElementById("chika-toggle");
  if (chikaToggle && chikaToggle.checked) {
    chikaToggle.checked = false;
    chikaToggle.dispatchEvent(new Event("change"));
  }

  /* --- Tips for touch --- */
  const tips = document.getElementById("tips");
  if (tips) {
    tips.textContent = "駅をタップ → 路線と所要時間を表示。長押し → 始点を指定。青い駅ほどアクセスしやすい。ズームで路線図も表示。";
  }

  /* --- DOM binding --- */

  function bindDOM() {
    const nodeGroups = view.svgG.selectAll("g.node-group");

    /* D3's .on() doesn't support { passive } options, so use native listeners */
    nodeGroups.each(function(d) {
      const el = this;
      el.addEventListener("touchstart", (event) => {
        if (event.touches.length > 1) {
          /* Multi-touch (pinch zoom): cancel any pending tap/long-press */
          clearTimeout(longPressTimer);
          longPressTimer = null;
          touchStartPos = null;
          return;
        }
        const t = event.touches[0];
        touchStartPos = { x: t.clientX, y: t.clientY };
        longPressFired = false;
        longPressTimer = setTimeout(() => {
          longPressFired = true;
          if (navigator.vibrate) navigator.vibrate(30);
          showTouchContextMenu(d.station_g_cd, t.clientX, t.clientY);
        }, LONG_PRESS_MS);
      }, { passive: true });

      el.addEventListener("touchmove", (event) => {
        if (!touchStartPos) return;
        const t = event.touches[0];
        const dx = t.clientX - touchStartPos.x;
        const dy = t.clientY - touchStartPos.y;
        if (dx * dx + dy * dy > CLICK_THRESHOLD * CLICK_THRESHOLD) {
          clearTimeout(longPressTimer);
          longPressTimer = null;
          touchStartPos = null;  // suppress tap on touchend
        }
      }, { passive: true });

      el.addEventListener("touchend", (event) => {
        clearTimeout(longPressTimer);
        longPressTimer = null;
        if (longPressFired) return;
        if (!touchStartPos) return;
        event.preventDefault();
        showPanel(d.station_g_cd);
      });

      el.addEventListener("contextmenu", (event) => event.preventDefault());
    });

    /* Clear any desktop handlers that D3 may have set */
    nodeGroups.on("click", null).on("mouseover", null).on("mouseout", null);

    updateChips();
  }

  /* Hide context menu on any tap outside */
  document.addEventListener("click", (e) => {
    if (!e.target.closest("#context-menu")) view.hideContextMenu();
  });

  return { bindDOM, updateChips };
}
