/**
 * Plan-view rotation helpers shared by the 3D view (live preview while dragging the rotate handle) and the page
 * (committing the rotation), so what you see while dragging is exactly what gets saved.
 *
 * Convention matches an obstacle's `rotation_deg` (rotation about the vertical axis, applied to the 3D group):
 * positive = counter-clockwise seen from above (x = east, y = north).
 */
export interface Pt {
  x: number;
  y: number;
}

/** Centre used for rotating an outline: the plain average of its vertices (stable, and identical in preview and commit). */
export function outlineCenter(points: Pt[]): Pt {
  const n = Math.max(1, points.length);
  return { x: points.reduce((s, p) => s + p.x, 0) / n, y: points.reduce((s, p) => s + p.y, 0) / n };
}

export function rotatePlanPoints(points: Pt[], center: Pt, deltaDeg: number): Pt[] {
  const a = (deltaDeg * Math.PI) / 180;
  const cos = Math.cos(a), sin = Math.sin(a);
  return points.map((p) => ({
    x: center.x + (p.x - center.x) * cos - (p.y - center.y) * sin,
    y: center.y + (p.x - center.x) * sin + (p.y - center.y) * cos,
  }));
}

/** Smallest signed difference between two angles, in (-180, 180]. */
export function angleDelta(toDeg: number, fromDeg: number): number {
  return ((((toDeg - fromDeg) % 360) + 540) % 360) - 180;
}

export interface OrientedRect {
  /** Centre, in the same coordinates as the input points. */
  cx: number;
  cy: number;
  /** Shorter side (the obstacle's width axis) and longer side (its length axis), metres. */
  width: number;
  length: number;
  /** Direction of the width axis, degrees CCW from east — the same convention as an obstacle's rotation_deg. */
  rotationDeg: number;
}

/**
 * Smallest-area rotated rectangle around a traced outline, found by trying each outline edge direction (the optimal
 * rectangle always has a side on an edge of the convex hull). The shorter side becomes width, the longer one length.
 */
export function orientedBoundingRect(points: Pt[]): OrientedRect {
  let best: (OrientedRect & { area: number }) | null = null;
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[(i + 1) % points.length];
    if (Math.hypot(b.x - a.x, b.y - a.y) < 1e-6) continue;
    const alpha = Math.atan2(b.y - a.y, b.x - a.x);
    const cos = Math.cos(alpha), sin = Math.sin(alpha);
    let uMin = Infinity, uMax = -Infinity, vMin = Infinity, vMax = -Infinity;
    for (const p of points) {
      const u = p.x * cos + p.y * sin;
      const v = -p.x * sin + p.y * cos;
      uMin = Math.min(uMin, u); uMax = Math.max(uMax, u);
      vMin = Math.min(vMin, v); vMax = Math.max(vMax, v);
    }
    const du = uMax - uMin, dv = vMax - vMin, area = du * dv;
    if (best && area >= best.area) continue;
    const uc = (uMin + uMax) / 2, vc = (vMin + vMax) / 2;
    const cx = uc * cos - vc * sin, cy = uc * sin + vc * cos;
    const deg = (alpha * 180) / Math.PI;
    best = du <= dv
      ? { cx, cy, width: du, length: dv, rotationDeg: deg, area }
      : { cx, cy, width: dv, length: du, rotationDeg: deg + 90, area };
  }
  if (!best) {
    const c = outlineCenter(points);
    return { cx: c.x, cy: c.y, width: 0.5, length: 0.5, rotationDeg: 0 };
  }
  return { cx: best.cx, cy: best.cy, width: best.width, length: best.length, rotationDeg: ((best.rotationDeg % 360) + 360) % 360 };
}
