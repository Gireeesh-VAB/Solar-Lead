/**
 * Pure footprint math for user-marked surrounding buildings, in roof-local metres
 * (x = east, y = north — the same frame as geo.ts toLocalMeters/toLatLng and the 3D scene).
 *
 * A building is stored ONLY as its footprint polygon; Length / Width / Orientation shown in the
 * properties panel are derived from it, and editing them transforms the footprint:
 *   - Length axis  : the longer side of the footprint's bounding rectangle, taken along its longest edge.
 *   - Orientation  : compass degrees clockwise from NORTH of the Length axis, in [0, 180). (A building has
 *                    no "front", so 0° and 180° are the same.) Rotating by +d turns the footprint clockwise
 *                    on the map — the same sense as a compass, so there is no east/west mirroring.
 * Every transform returns a new array; nothing mutates its input.
 */
export interface Pt {
  x: number;
  y: number;
}

const DEG = Math.PI / 180;

export function centroid(pts: Pt[]): Pt {
  return { x: pts.reduce((s, p) => s + p.x, 0) / pts.length, y: pts.reduce((s, p) => s + p.y, 0) / pts.length };
}

/** Math angle (radians, CCW from +x/east) of the footprint's longest edge, folded into [0, π). */
function longestEdgeAngle(pts: Pt[]): number {
  let best = -1;
  let ang = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len > best) {
      best = len;
      ang = Math.atan2(b.y - a.y, b.x - a.x);
    }
  }
  return ((ang % Math.PI) + Math.PI) % Math.PI;
}

export interface FootprintDims {
  lengthM: number;
  widthM: number;
  /** Compass degrees clockwise from north of the length axis, [0, 180). */
  orientationDeg: number;
  /** Centre of the bounding rectangle (not the vertex centroid). */
  center: Pt;
  /** Math angle (radians CCW from east) of the length axis. */
  axisRad: number;
}

export function footprintDims(pts: Pt[]): FootprintDims {
  let axis = longestEdgeAngle(pts);
  const project = (a: number) => {
    const ux = Math.cos(a), uy = Math.sin(a);
    const u = pts.map((p) => p.x * ux + p.y * uy);
    const v = pts.map((p) => -p.x * uy + p.y * ux);
    return { u0: Math.min(...u), u1: Math.max(...u), v0: Math.min(...v), v1: Math.max(...v) };
  };
  let r = project(axis);
  // Make the length axis the longer of the two extents.
  if (r.v1 - r.v0 > r.u1 - r.u0) {
    axis = (axis + Math.PI / 2) % Math.PI;
    r = project(axis);
  }
  const uc = (r.u0 + r.u1) / 2, vc = (r.v0 + r.v1) / 2;
  const ux = Math.cos(axis), uy = Math.sin(axis);
  const center = { x: uc * ux - vc * uy, y: uc * uy + vc * ux };
  // math angle (CCW from east) -> compass bearing clockwise from north
  const bearing = (((90 - axis / DEG) % 180) + 180) % 180;
  return { lengthM: r.u1 - r.u0, widthM: r.v1 - r.v0, orientationDeg: bearing, center, axisRad: axis };
}

export const translate = (pts: Pt[], dx: number, dy: number): Pt[] => pts.map((p) => ({ x: p.x + dx, y: p.y + dy }));

/** Rotates clockwise (compass sense) by `deltaDeg` about `about`. */
export function rotateClockwise(pts: Pt[], deltaDeg: number, about: Pt): Pt[] {
  const t = -deltaDeg * DEG; // clockwise on a north-up, east-right map = negative math angle
  const c = Math.cos(t), s = Math.sin(t);
  return pts.map((p) => {
    const dx = p.x - about.x, dy = p.y - about.y;
    return { x: about.x + dx * c - dy * s, y: about.y + dx * s + dy * c };
  });
}

/** Scales the footprint so its bounding rectangle becomes lengthM x widthM (about its centre), keeping orientation and corner proportions. */
export function resizeTo(pts: Pt[], lengthM: number, widthM: number): Pt[] {
  const d = footprintDims(pts);
  const sl = d.lengthM > 1e-6 ? Math.max(0.1, lengthM) / d.lengthM : 1;
  const sw = d.widthM > 1e-6 ? Math.max(0.1, widthM) / d.widthM : 1;
  const ux = Math.cos(d.axisRad), uy = Math.sin(d.axisRad);
  return pts.map((p) => {
    const dx = p.x - d.center.x, dy = p.y - d.center.y;
    const u = (dx * ux + dy * uy) * sl;
    const v = (-dx * uy + dy * ux) * sw;
    return { x: d.center.x + u * ux - v * uy, y: d.center.y + u * uy + v * ux };
  });
}

/** Inserts a corner at the midpoint of the edge that starts at corner `i`. */
export function insertMidpoint(pts: Pt[], i: number): Pt[] {
  const a = pts[i], b = pts[(i + 1) % pts.length];
  const out = pts.slice();
  out.splice(i + 1, 0, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  return out;
}

/** Removes corner `i`; a footprint always keeps at least 3 corners. */
export function removeCorner(pts: Pt[], i: number): Pt[] {
  return pts.length <= 3 ? pts : pts.filter((_, k) => k !== i);
}

/** True when a click at (x, y) is close enough to the FIRST marked corner (with 3+ corners marked) to close the shape. */
export function closesShape(draft: Pt[], x: number, y: number, toleranceM = 1.5): boolean {
  return draft.length >= 3 && Math.hypot(x - draft[0].x, y - draft[0].y) < toleranceM;
}

export const FT_PER_M = 3.28084;
export const mToFt = (m: number) => m * FT_PER_M;
export const ftToM = (ft: number) => ft / FT_PER_M;
