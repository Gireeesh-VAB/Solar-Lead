/**
 * Client-side mirror of backend-src/src/utils/geo.ts's lat/lng <-> local
 * meter projection. Kept in sync deliberately (not shared via a package)
 * because it's ~15 lines of pure math — the 2D site canvas and 3D viewer
 * need the exact same formulas the backend uses so panel positions returned
 * by /auto-place line up with the roof outline drawn on screen.
 */
import type { LatLng } from './types';

export interface Point2D {
  x: number;
  y: number;
}

const METERS_PER_DEG_LAT = 111320;

function metersPerDegLng(latDeg: number): number {
  return METERS_PER_DEG_LAT * Math.cos((latDeg * Math.PI) / 180);
}

export function toLocalMeters(points: LatLng[], origin: LatLng): Point2D[] {
  const mpdLng = metersPerDegLng(origin.lat);
  return points.map((p) => ({
    x: (p.lng - origin.lng) * mpdLng,
    y: (p.lat - origin.lat) * METERS_PER_DEG_LAT,
  }));
}

export function toLatLng(points: Point2D[], origin: LatLng): LatLng[] {
  const mpdLng = metersPerDegLng(origin.lat);
  return points.map((p) => ({
    lat: origin.lat + p.y / METERS_PER_DEG_LAT,
    lng: origin.lng + p.x / mpdLng,
  }));
}

export function polygonCentroidLatLng(points: LatLng[]): LatLng {
  const lat = points.reduce((s, p) => s + p.lat, 0) / points.length;
  const lng = points.reduce((s, p) => s + p.lng, 0) / points.length;
  return { lat, lng };
}

/** Translate one or more points by (dx,dy) meters — works for a traced obstacle polygon exactly the same as for a single-point obstacle anchor, so a move/nudge/duplicate never has to special-case which shape it's holding. */
export function translateLatLngByMeters(points: LatLng[], dx: number, dy: number, origin: LatLng): LatLng[] {
  const local = toLocalMeters(points, origin);
  return toLatLng(
    local.map((p) => ({ x: p.x + dx, y: p.y + dy })),
    origin
  );
}

/** Rotate a polygon's points by `deltaDeg` around their own centroid — used for rotating a traced obstacle boundary, since (unlike a rectangle) its orientation is baked into the vertices themselves, not a separate rotation_deg field. */
export function rotatePolygonAroundCentroid(points: LatLng[], deltaDeg: number): LatLng[] {
  if (points.length < 2) return points;
  const centroid = polygonCentroidLatLng(points);
  const local = toLocalMeters(points, centroid);
  const rad = (deltaDeg * Math.PI) / 180;
  const cos = Math.cos(rad), sin = Math.sin(rad);
  const rotated = local.map((p) => ({ x: p.x * cos - p.y * sin, y: p.x * sin + p.y * cos }));
  return toLatLng(rotated, centroid);
}

/**
 * Axis-aligned bounding-rectangle summary (center + width/length) of an
 * arbitrary traced polygon — used for a traced obstacle boundary, whose
 * actual shape is persisted as `geometry`, but the width/length-based
 * engines (clearance, shadow, auto-placement) don't do true polygon math
 * yet and still consume a plain rectangle. Deliberately the polygon's own
 * centroid (not the bounding box's center) so the obstacle's on-map anchor
 * matches where it visually "is", matching how the roof's own area/centroid
 * math already works.
 */
export function boundingRectFromPolygon(points: LatLng[]): { center: LatLng; widthM: number; lengthM: number } {
  const center = polygonCentroidLatLng(points);
  const local = toLocalMeters(points, center);
  const xs = local.map((p) => p.x), ys = local.map((p) => p.y);
  return {
    center,
    widthM: Math.max(0.1, Math.max(...xs) - Math.min(...xs)),
    lengthM: Math.max(0.1, Math.max(...ys) - Math.min(...ys)),
  };
}

export function polygonAreaM2(points: Point2D[]): number {
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum) / 2;
}

export function polygonAreaSqFt(points: LatLng[]): number {
  if (points.length < 3) return 0;
  const origin = polygonCentroidLatLng(points);
  const local = toLocalMeters(points, origin);
  return polygonAreaM2(local) * 10.7639;
}

function signedArea(polygon: Point2D[]): number {
  let sum = 0;
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i], b = polygon[(i + 1) % polygon.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return sum / 2;
}

function lineIntersect(
  l1: { p: Point2D; d: Point2D },
  l2: { p: Point2D; d: Point2D }
): Point2D | null {
  const denom = l1.d.x * l2.d.y - l1.d.y * l2.d.x;
  if (Math.abs(denom) < 1e-9) return null;
  const dx = l2.p.x - l1.p.x, dy = l2.p.y - l1.p.y;
  const t = (dx * l2.d.y - dy * l2.d.x) / denom;
  return { x: l1.p.x + t * l1.d.x, y: l1.p.y + t * l1.d.y };
}

/**
 * Inward offset (Minkowski erosion) of a simple polygon by `distance` — the
 * "usable roof" layer, i.e. the roof polygon shrunk by the setback. Mirrors
 * backend-src/src/utils/geo.ts's insetPolygon() exactly (same method: shift
 * every edge's line inward along its normal, re-intersect neighbors for the
 * new vertices), so the boundary drawn here is the same one /auto-place
 * actually packs panels against. Returns null if the offset is geometrically
 * invalid for this polygon (degenerate/self-crossing, or ate the whole
 * shape) — the caller should just skip drawing the layer in that case.
 */
export function insetPolygon(polygon: Point2D[], distance: number): Point2D[] | null {
  const n = polygon.length;
  if (n < 3) return null;
  if (distance <= 0) return polygon.slice();

  const area = signedArea(polygon);
  if (Math.abs(area) < 1e-9) return null;
  const ccw = area > 0;

  const lines: Array<{ p: Point2D; d: Point2D }> = [];
  for (let i = 0; i < n; i++) {
    const a = polygon[i], b = polygon[(i + 1) % n];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < 1e-9) return null;
    const dx = (b.x - a.x) / len, dy = (b.y - a.y) / len;
    const nx = ccw ? -dy : dy;
    const ny = ccw ? dx : -dx;
    lines.push({ p: { x: a.x + nx * distance, y: a.y + ny * distance }, d: { x: dx, y: dy } });
  }

  const result: Point2D[] = [];
  for (let i = 0; i < n; i++) {
    const prev = lines[(i - 1 + n) % n];
    const curr = lines[i];
    const pt = lineIntersect(prev, curr);
    if (!pt) return null;
    result.push(pt);
  }

  const newArea = signedArea(result);
  if (Math.abs(newArea) < 1e-6 || (newArea > 0) !== (area > 0)) return null;
  return result;
}

/** Usable-roof polygon (roof inset by setback) directly in lat/lng, for drawing on a map. */
export function usableRoofPolygonLatLng(polygon: LatLng[], setbackM: number): LatLng[] | null {
  if (polygon.length < 3) return null;
  const origin = polygonCentroidLatLng(polygon);
  const local = toLocalMeters(polygon, origin);
  const inset = insetPolygon(local, setbackM);
  return inset ? toLatLng(inset, origin) : null;
}

/** Ray-casting point-in-polygon test (local meter coordinates) — mirrors backend-src/src/utils/geo.ts's pointInPolygon(). */
export function pointInPolygonLocal(point: Point2D, polygon: Point2D[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i].x, yi = polygon[i].y;
    const xj = polygon[j].x, yj = polygon[j].y;
    const intersect = yi > point.y !== yj > point.y && point.x < ((xj - xi) * (point.y - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export interface PlacementValidation {
  valid: boolean;
  reason?: string;
}

/**
 * Live "can a panel go here?" check for manual placement (Sprint 2 of the
 * Design Studio V2 roadmap) — the UX equivalent of the containment/obstacle
 * checks backend-src/src/utils/geo.ts's placeForOrientation() runs during
 * auto-place, but evaluated for a single candidate position so the UI can
 * warn *before* committing a move/add instead of silently accepting an
 * invalid one. Simplified relative to the backend's rectangleFullyInsidePolygon
 * (corners + containment only, no polygon-edge-crossing check, and the
 * obstacle test is an axis-aligned approximation that ignores panel
 * rotation) — deliberately: this only ever gates a warning message, the
 * server-side auto-place algorithm remains the authority on what's
 * geometrically valid.
 */
export function validatePanelPlacement(
  roofPolygonLocal: Point2D[],
  obstaclesLocal: Array<{ x: number; y: number; widthM: number; lengthM: number; clearanceM?: number }>,
  setbackM: number,
  panelWidthM: number,
  panelHeightM: number,
  x: number,
  y: number,
  rotationDeg = 0
): PlacementValidation {
  const usable = insetPolygon(roofPolygonLocal, setbackM) ?? roofPolygonLocal;
  const rad = (rotationDeg * Math.PI) / 180;
  const hw = panelWidthM / 2, hh = panelHeightM / 2;
  const localCorners: Array<[number, number]> = [
    [-hw, -hh],
    [hw, -hh],
    [hw, hh],
    [-hw, hh],
  ];
  const corners = localCorners.map(([lx, ly]) => ({
    x: x + lx * Math.cos(rad) - ly * Math.sin(rad),
    y: y + lx * Math.sin(rad) + ly * Math.cos(rad),
  }));

  const inside = corners.every((c) => pointInPolygonLocal(c, usable));
  if (!inside) {
    return { valid: false, reason: 'Outside the usable roof area — inside the setback or past the roof edge' };
  }

  for (const o of obstaclesLocal) {
    const clearanceM = o.clearanceM ?? 0.3;
    const dx = Math.abs(x - o.x), dy = Math.abs(y - o.y);
    const clearX = o.widthM / 2 + hw + clearanceM;
    const clearY = o.lengthM / 2 + hh + clearanceM;
    if (dx < clearX && dy < clearY) {
      return { valid: false, reason: `Too close to an obstacle — needs ${clearanceM}m clearance` };
    }
  }

  return { valid: true };
}

/**
 * Rear/back-leg ground clearance for a tilted MMS rack, given the front-leg
 * height — mirrors RoofDesigner3D's PanelMesh geometry (frontLeg + panel
 * depth * sin(tilt)) so a "Bottom Leg Height" shown anywhere in the UI always
 * matches what's actually rendered in 3D, instead of drifting from it.
 */
export function rearLegHeightM(frontLegM: number, tiltDeg: number, panelDepthM: number): number {
  const tiltRad = (tiltDeg * Math.PI) / 180;
  return frontLegM + panelDepthM * Math.sin(tiltRad);
}

/**
 * Inverse of rearLegHeightM: the tilt angle implied by a given front/back
 * leg height pair (front leg height held fixed, same as the reference DPR's
 * "Lower Height"/"Higher Height" fields, which are both direct inputs rather
 * than one input + one read-only value). Lets "Bottom Leg Height" be edited
 * directly in the UI — editing it recomputes tilt_deg instead of the other
 * way around, so front-leg height, back-leg height and tilt all stay
 * mutually consistent no matter which one was last touched.
 */
export function tiltDegFromLegs(frontLegM: number, backLegM: number, panelDepthM: number): number {
  if (panelDepthM <= 0) return 0;
  const sinTilt = Math.max(-1, Math.min(1, (backLegM - frontLegM) / panelDepthM));
  return (Math.asin(sinTilt) * 180) / Math.PI;
}

export function rectanglePolygonLatLng(center: LatLng, lengthM: number, widthM: number): LatLng[] {
  const hx = lengthM / 2, hy = widthM / 2;
  const corners: Point2D[] = [
    { x: -hx, y: -hy },
    { x: hx, y: -hy },
    { x: hx, y: hy },
    { x: -hx, y: hy },
  ];
  return toLatLng(corners, center);
}

/**
 * Do two panel rectangles overlap? Each is a (width x height) rectangle centred on (x, y) and turned by rotationDeg.
 * Separating-axis test; panels that merely touch (or are within `tolM` of touching) do NOT count, so tight rows still work.
 */
export function panelsOverlap(
  a: { x: number; y: number; rotationDeg: number },
  b: { x: number; y: number; rotationDeg: number },
  panelWidthM: number,
  panelHeightM: number,
  tolM = 0.01
): boolean {
  const hw = panelWidthM / 2, hh = panelHeightM / 2;
  if (Math.hypot(a.x - b.x, a.y - b.y) > Math.hypot(panelWidthM, panelHeightM) + tolM) return false;
  const corners = (p: { x: number; y: number; rotationDeg: number }) => {
    const r = (p.rotationDeg * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
    return ([[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]] as Array<[number, number]>).map(([lx, ly]) => ({ x: p.x + lx * c - ly * s, y: p.y + lx * s + ly * c }));
  };
  const ca = corners(a), cb = corners(b);
  const axes: Array<{ x: number; y: number }> = [];
  for (const cs of [ca, cb]) {
    for (let i = 0; i < 2; i++) {
      const e = { x: cs[i + 1].x - cs[i].x, y: cs[i + 1].y - cs[i].y };
      const len = Math.hypot(e.x, e.y) || 1;
      axes.push({ x: -e.y / len, y: e.x / len });
    }
  }
  for (const ax of axes) {
    const pa = ca.map((c) => c.x * ax.x + c.y * ax.y), pb = cb.map((c) => c.x * ax.x + c.y * ax.y);
    const overlap = Math.min(Math.max(...pa), Math.max(...pb)) - Math.max(Math.min(...pa), Math.min(...pb));
    if (overlap <= tolM) return false; // a separating axis exists
  }
  return true;
}
