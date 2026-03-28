/* voronoi.js - Land price Voronoi overlay on Leaflet map (Canvas) */

/* Initialize the Voronoi land price layer.
   Returns { drawVoronoi } for the map to call on view changes. */
export function initVoronoi(map, chikaRows) {
  const voronoiPane = map.createPane("voronoiPane");
  voronoiPane.style.zIndex = 400;
  const voronoiCanvas = document.createElement("canvas");
  voronoiCanvas.style.position = "absolute";
  voronoiCanvas.style.top = "0";
  voronoiCanvas.style.left = "0";
  voronoiPane.appendChild(voronoiCanvas);

  /* Parse chika points */
  const chikaData = chikaRows.map(row => ({
    lat: Number(row.lat),
    lon: Number(row.lon),
    price: Number(row.price),
  }));
  console.log("[transchrone] chika points loaded:", chikaData.length);

  /* Color scale state */
  const CHIKA_BASE = 5000;
  let chikaMin = CHIKA_BASE, chikaMax = 5000000;
  let chikaVisible = true;
  let chikaColors = [];
  let chikaAlphas = [];

  function recomputeChikaColors() {
    const scale = d3.scaleLog()
      .domain([chikaMin, chikaMax])
      .range([0, 1])
      .clamp(true);
    chikaColors = chikaData.map(d => d3.interpolateViridis(1 - scale(d.price)));
    chikaAlphas = chikaData.map(d => 0.15 + 0.35 * scale(d.price));
  }
  recomputeChikaColors();

  /* Dual-range slider helpers */
  function sliderToPrice(v) {
    const raw = CHIKA_BASE * Math.pow(10, Number(v) / 2.5);
    const step = Math.pow(10, Math.floor(Math.log10(raw)) - 1);
    return Math.round(raw / step) * step;
  }
  function formatPrice(p) { return p.toLocaleString("ja-JP"); }

  /* Control panel DOM */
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

    const topLeft = map.containerPointToLayerPoint([0, 0]);
    L.DomUtil.setPosition(voronoiCanvas, topLeft);

    const ctx = voronoiCanvas.getContext("2d");
    ctx.scale(dpr, dpr);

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

  return { drawVoronoi };
}
