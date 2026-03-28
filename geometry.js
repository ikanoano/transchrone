/* geometry.js - Geometry utilities for graph label placement */

/* Compute label rotation for a station given outgoing unit vectors toward its neighbors.
   Returns { angle, flip } where:
     angle — SVG rotate degrees, guaranteed in (-90°, 90°] (text never upside-down)
     flip  — if true, place anchor at cx - r - 3 with text-anchor="end";
             if false, place anchor at cx + r + 3 with text-anchor="start"

   Strategy: find the largest angular gap between neighbor directions and place the
   label in that gap (the obtuse/open side). For upside-down angles the anchor is
   mirrored so the text still reads away from the station. */
function labelRotation(vectors) {
  if (vectors.length === 0) return { angle: 0, flip: false };

  // Sort neighbor directions on the unit circle
  const angles = vectors.map(({ x, y }) => Math.atan2(y, x));
  angles.sort((a, b) => a - b);

  // Find the largest angular gap
  let maxGap = -Infinity, bisector = 0;
  for (let i = 0; i < angles.length; i++) {
    const a = angles[i];
    const b = i + 1 < angles.length ? angles[i + 1] : angles[0] + 2 * Math.PI;
    const gap = b - a;
    if (gap > maxGap) { maxGap = gap; bisector = a + gap / 2; }
  }

  // Normalize bisector to (-180°, 180°]
  let deg = (bisector * 180) / Math.PI;
  deg = ((deg % 360) + 360) % 360; // → [0°, 360°)
  if (deg > 180) deg -= 360;       // → (-180°, 180°]

  // Determine if the text would be upside-down; if so, flip anchor and adjust angle
  const flip = deg > 90 || deg <= -90;
  const angle = flip ? (deg > 90 ? deg - 180 : deg + 180) : deg;
  return { angle, flip };
}
