/* utils.js - Pure utility functions (geometry, distance, color, CSV loading) */

/* --- CSV loading (PapaParse wrapper) --- */

export function loadCSV(path) {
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

export function haversine(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/* --- Label rotation for station names along track direction --- */

/* Compute label rotation for a station given outgoing unit vectors toward its neighbors.
   Returns { angle, flip } where:
     angle — SVG rotate degrees, guaranteed in (-90°, 90°] (text never upside-down)
     flip  — if true, place anchor at cx - r - 3 with text-anchor="end";
             if false, place anchor at cx + r + 3 with text-anchor="start"

   Strategy: find the largest angular gap between neighbor directions and place the
   label in that gap (the obtuse/open side). For upside-down angles the anchor is
   mirrored so the text still reads away from the station. */
export function labelRotation(vectors) {
  if (vectors.length === 0) return { angle: 0, flip: false };

  const angles = vectors.map(({ x, y }) => Math.atan2(y, x));
  angles.sort((a, b) => a - b);

  let maxGap = -Infinity, bisector = 0;
  for (let i = 0; i < angles.length; i++) {
    const a = angles[i];
    const b = i + 1 < angles.length ? angles[i + 1] : angles[0] + 2 * Math.PI;
    const gap = b - a;
    if (gap > maxGap) { maxGap = gap; bisector = a + gap / 2; }
  }

  let deg = (bisector * 180) / Math.PI;
  deg = ((deg % 360) + 360) % 360;
  if (deg > 180) deg -= 360;

  const flip = deg > 90 || deg <= -90;
  const angle = flip ? (deg > 90 ? deg - 180 : deg + 180) : deg;
  return { angle, flip };
}

/* --- Color generation from line_cd --- */

export function lineColorFromCd(line_cd) {
  const hue = (line_cd * 137) % 360;
  return `hsl(${hue}, 70%, 45%)`;
}

/* Resolve line color: use line_color_c if available, otherwise generate */
export function getLineColor(lineColorMap, line_cd) {
  return lineColorMap.get(line_cd) || lineColorFromCd(line_cd);
}

/* --- Time-to-color mapping (HSL hue: 240=blue at 0min, 360=red at 90min+) --- */

export function timeToColor(minutes) {
  const t = Math.min(minutes, 90) / 90;
  const hue = 240 + t * 120;
  return `hsl(${hue}, 90%, 50%)`;
}

/* --- Travel time formatting --- */

export function isReachable(travelTime) {
  return travelTime !== undefined && isFinite(travelTime);
}

export function formatTravelTime(travelTime) {
  return isReachable(travelTime) ? `${Math.round(travelTime)}分` : "到達不可";
}
