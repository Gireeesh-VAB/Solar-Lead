// Keeps a dragged panel where the backend would accept it (PATCH
// /checks/{id}/panels): fully inside the usable roof, clear of obstacles, and
// not overlapping another panel. Plain geometry in metres, no imports, so it
// can be tested on its own. panelLimits.ts feeds it the viewer's data.

export type Pt = { x: number; y: number };
export type Delta = { dx: number; dy: number };
/** One polygon of the usable area: its outline first, then any holes. */
export type RegionPolygon = Pt[][];
export type PanelFootprint = { id: string; corners: Pt[] };
export type PanelMoveLimiter = (ids: string[], last: Delta, target: Delta) => Delta;

/** The backend lets a panel stand 0.02 m over the edge of the usable area; the view allows half that, so the
 *  small differences between the two ways of measuring never let a panel through that the backend then refuses. */
const EDGE_TOLERANCE_M = 0.01;
/** Overlap (m2) between two panels that the backend counts as real. */
const OVERLAP_M2 = 0.01;
/** A drag is checked at least every this many metres, so a fast pointer cannot jump over a thin obstacle. */
const STEP_M = 0.1;
const MAX_STEPS = 400;
const BISECTIONS = 7;

function pointInRing(p: Pt, ring: Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i];
    const b = ring[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

function inRegion(p: Pt, region: RegionPolygon[]): boolean {
  return region.some((polygon) => polygon.length > 0 && pointInRing(p, polygon[0]) && !polygon.slice(1).some((hole) => pointInRing(p, hole)));
}

function cross(o: Pt, a: Pt, b: Pt): number {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
}

/** Whether segments p1-p2 and p3-p4 cross each other (touching does not count). */
function segmentsCross(p1: Pt, p2: Pt, p3: Pt, p4: Pt): boolean {
  const d1 = cross(p3, p4, p1);
  const d2 = cross(p3, p4, p2);
  const d3 = cross(p1, p2, p3);
  const d4 = cross(p1, p2, p4);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

function strictlyInsideConvex(p: Pt, quad: Pt[]): boolean {
  let sign = 0;
  for (let i = 0; i < quad.length; i++) {
    const c = cross(quad[i], quad[(i + 1) % quad.length], p);
    if (c === 0) return false;
    const s = c > 0 ? 1 : -1;
    if (sign === 0) sign = s;
    else if (s !== sign) return false;
  }
  return true;
}

/** The panel pulled in by `by` metres on every side, about its own centre. */
function inset(quad: Pt[], by: number): Pt[] {
  const centre = { x: quad.reduce((s, p) => s + p.x, 0) / quad.length, y: quad.reduce((s, p) => s + p.y, 0) / quad.length };
  const along = { x: quad[1].x - quad[0].x, y: quad[1].y - quad[0].y };
  const across = { x: quad[3].x - quad[0].x, y: quad[3].y - quad[0].y };
  const width = Math.hypot(along.x, along.y);
  const height = Math.hypot(across.x, across.y);
  if (width <= 2 * by || height <= 2 * by) return quad;
  return quad.map((p) => {
    const sideways = (p.x - centre.x) * along.x + (p.y - centre.y) * along.y > 0 ? 1 : -1;
    const lengthways = (p.x - centre.x) * across.x + (p.y - centre.y) * across.y > 0 ? 1 : -1;
    return {
      x: p.x - (sideways * by * along.x) / width - (lengthways * by * across.x) / height,
      y: p.y - (sideways * by * along.y) / width - (lengthways * by * across.y) / height,
    };
  });
}

/** Whether the panel stands inside the usable area: every corner in it, and no outline or hole edge cutting through it. */
export function fitsRegion(quad: Pt[], region: RegionPolygon[]): boolean {
  const panel = inset(quad, EDGE_TOLERANCE_M);
  if (!panel.every((corner) => inRegion(corner, region))) return false;
  for (const polygon of region) {
    for (const ring of polygon) {
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i];
        const b = ring[(i + 1) % ring.length];
        for (let k = 0; k < panel.length; k++) {
          if (segmentsCross(a, b, panel[k], panel[(k + 1) % panel.length])) return false;
        }
        // A small obstacle can sit wholly under a panel without any edge crossing.
        if (strictlyInsideConvex(a, panel)) return false;
      }
    }
  }
  return true;
}

function signedArea(poly: Pt[]): number {
  let area = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    area += a.x * b.y - b.x * a.y;
  }
  return area / 2;
}

/** Area shared by two convex polygons (Sutherland-Hodgman). */
export function overlapArea(a: Pt[], b: Pt[]): number {
  const clipper = signedArea(b) >= 0 ? b : [...b].reverse();
  let output = signedArea(a) >= 0 ? a : [...a].reverse();
  for (let i = 0; i < clipper.length && output.length > 0; i++) {
    const from = clipper[i];
    const to = clipper[(i + 1) % clipper.length];
    const input = output;
    output = [];
    for (let j = 0; j < input.length; j++) {
      const current = input[j];
      const previous = input[(j + input.length - 1) % input.length];
      const currentIn = cross(from, to, current) >= 0;
      const previousIn = cross(from, to, previous) >= 0;
      if (currentIn !== previousIn) {
        const dc = cross(from, to, current);
        const dp = cross(from, to, previous);
        const t = dp / (dp - dc);
        output.push({ x: previous.x + (current.x - previous.x) * t, y: previous.y + (current.y - previous.y) * t });
      }
      if (currentIn) output.push(current);
    }
  }
  return output.length < 3 ? 0 : Math.abs(signedArea(output));
}

function shifted(quad: Pt[], by: Delta): Pt[] {
  return quad.map((p) => ({ x: p.x + by.dx, y: p.y + by.dy }));
}

/**
 * Builds the limiter the 3D view asks on every pointer move while a panel (or
 * a group of them) is dragged: given where the group was last allowed to be
 * and where the pointer would put it, it answers where it may actually go.
 * The panel stops at the roof edge or an obstacle, and slides along it when
 * the pointer keeps pushing sideways.
 */
export function makePanelMoveLimiter(region: RegionPolygon[], panels: PanelFootprint[]): PanelMoveLimiter {
  const byId = new Map(panels.map((panel) => [panel.id, panel.corners]));

  return (ids, last, target) => {
    const moving = ids.flatMap((id) => {
      const corners = byId.get(id);
      return corners ? [corners] : [];
    });
    if (moving.length === 0) return target;
    const movingIds = new Set(ids);
    const others = panels.filter((panel) => !movingIds.has(panel.id)).map((panel) => panel.corners);

    const allowed = (at: Delta): boolean =>
      moving.every((quad) => {
        const moved = shifted(quad, at);
        return fitsRegion(moved, region) && others.every((other) => overlapArea(moved, other) <= OVERLAP_M2);
      });

    // Already somewhere the check would refuse (the layout put it there):
    // not this function's call, the backend decides when it is saved.
    if (!allowed(last)) return target;

    /** The furthest point from `from` towards `to` that is allowed, checked all along the way. */
    const walk = (from: Delta, to: Delta): Delta => {
      const steps = Math.min(MAX_STEPS, Math.max(1, Math.ceil(Math.hypot(to.dx - from.dx, to.dy - from.dy) / STEP_M)));
      let good = from;
      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        const next = { dx: from.dx + (to.dx - from.dx) * t, dy: from.dy + (to.dy - from.dy) * t };
        if (allowed(next)) {
          good = next;
          continue;
        }
        let lo = good;
        let hi = next;
        for (let k = 0; k < BISECTIONS; k++) {
          const mid = { dx: (lo.dx + hi.dx) / 2, dy: (lo.dy + hi.dy) / 2 };
          if (allowed(mid)) lo = mid;
          else hi = mid;
        }
        return lo;
      }
      return good;
    };

    const direct = walk(last, target);
    if (direct.dx === target.dx && direct.dy === target.dy) return target;

    // Blocked: slide along the edge, whichever single-axis move gets nearer the pointer.
    const candidates = [direct, walk(direct, { dx: target.dx, dy: direct.dy }), walk(direct, { dx: direct.dx, dy: target.dy })];
    return candidates.reduce((best, c) =>
      Math.hypot(target.dx - c.dx, target.dy - c.dy) < Math.hypot(target.dx - best.dx, target.dy - best.dy) ? c : best,
    );
  };
}
