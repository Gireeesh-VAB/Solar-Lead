/**
 * Automatic facade (windows + balconies) for a building level — pure geometry, no three.js.
 *
 * Everything is derived from data the building already has (a level's footprint polygon, its bottom/top
 * heights and its position in the stack), so nothing is stored: change the footprint, resize, rotate,
 * add/remove floors or reopen a saved design and the facade is simply re-derived.
 *
 * FRAME: footprint points are roof-local metres (x east, y north); z is up from the level's bottom. Each
 * output box is axis-aligned in its own frame and rotated about z by `angle` (the wall's direction), so
 * `sx` runs ALONG the wall, `sy` is the thickness across it and `sz` is vertical. (cx, cy, cz) is the
 * box centre. The renderer turns these into InstancedMesh instances.
 *
 * RULES
 *  - A level is split into storeys of ~STOREY_TARGET_M; every storey of every wall gets the same bay grid,
 *    so windows line up vertically across floors.
 *  - Windows sit in the storey's wall band only: clear of the floor slab below and the slab/roof above, and
 *    inset from corners by CORNER_MARGIN_M. Walls too short for a bay get none.
 *  - Balconies go on the longest wall and (if comparable) the opposite wall, from the 2nd storey up, on a
 *    symmetric subset of bays. The bay's window becomes a full-height glazed door; other bays keep their
 *    window, so balcony and window never overlap. A balcony is dropped if its slab would touch another wall
 *    of the footprint, and a level's first-storey balcony is dropped if it would rest on the level below's
 *    roof (stepped buildings).
 */
export interface Pt {
  x: number;
  y: number;
}

export type FacadePart = 'frame' | 'mullion' | 'glass' | 'slab' | 'railGlass' | 'railTop' | 'post';

export interface FacadeBox {
  cx: number;
  cy: number;
  cz: number;
  /** Rotation about the vertical axis, radians (the wall's direction). */
  angle: number;
  sx: number;
  sy: number;
  sz: number;
}

export interface FacadePlan {
  boxes: Record<FacadePart, FacadeBox[]>;
  windows: number;
  doors: number;
  balconies: number;
  storeys: number;
}

export const STOREY_TARGET_M = 3.0;
export const MIN_STOREY_M = 2.4;
export const CORNER_MARGIN_M = 0.9;
export const BAY_PITCH_M = 3.0;
export const MIN_WALL_M = 2.0;
export const BALCONY_DEPTH_M = 1.2;
export const BALCONY_SLAB_M = 0.15;
export const RAIL_HEIGHT_M = 1.05;
const FRAME_DEPTH = 0.12;
const FRAME_PROUD = 0.04; // frame sits slightly outside the wall plane
const GLASS_PROUD = 0.06;
const EPS = 1e-6;

export const emptyPlan = (): FacadePlan => ({
  boxes: { frame: [], mullion: [], glass: [], slab: [], railGlass: [], railTop: [], post: [] },
  windows: 0,
  doors: 0,
  balconies: 0,
  storeys: 0,
});

export function signedArea(pts: Pt[]): number {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = pts[(i + 1) % pts.length];
    a += p.x * q.y - q.x * p.y;
  }
  return a / 2;
}

export function pointInPoly(x: number, y: number, poly: Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

function segsCross(a: Pt, b: Pt, c: Pt, d: Pt): boolean {
  const d1x = b.x - a.x, d1y = b.y - a.y, d2x = d.x - c.x, d2y = d.y - c.y;
  const den = d1x * d2y - d1y * d2x;
  if (Math.abs(den) < 1e-12) return false;
  const t = ((c.x - a.x) * d2y - (c.y - a.y) * d2x) / den;
  const u = ((c.x - a.x) * d1y - (c.y - a.y) * d1x) / den;
  return t > 1e-4 && t < 1 - 1e-4 && u > 1e-4 && u < 1 - 1e-4;
}

/** Number of storeys a level of `heightM` is divided into (0 when too low to hold a window band). */
export function storeyCount(heightM: number): number {
  if (!(heightM >= MIN_STOREY_M)) return 0;
  return Math.max(1, Math.round(heightM / STOREY_TARGET_M));
}

interface Wall {
  a: Pt;
  b: Pt;
  len: number;
  angle: number;
  /** unit vector along the wall */
  tx: number;
  ty: number;
  /** unit OUTWARD normal */
  nx: number;
  ny: number;
  index: number;
}

function wallsOf(points: Pt[]): Wall[] {
  const ccw = signedArea(points) >= 0;
  const out: Wall[] = [];
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[(i + 1) % points.length];
    const dx = b.x - a.x, dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    if (len < EPS) continue;
    const tx = dx / len, ty = dy / len;
    // CCW polygon: interior is on the left, so outward is the right-hand normal.
    const nx = ccw ? ty : -ty, ny = ccw ? -tx : tx;
    out.push({ a, b, len, angle: Math.atan2(dy, dx), tx, ty, nx, ny, index: i });
  }
  return out;
}

/** Which walls carry balconies: the longest, plus the most-opposite wall when it is comparably long. */
function balconyWallIndexes(walls: Wall[]): Set<number> {
  const set = new Set<number>();
  const usable = walls.filter((w) => w.len >= 4.5);
  if (usable.length === 0) return set;
  const main = usable.reduce((m, w) => (w.len > m.len ? w : m), usable[0]);
  set.add(main.index);
  let best: Wall | null = null;
  let bestDot = -0.9;
  for (const w of usable) {
    if (w === main) continue;
    const dot = w.nx * main.nx + w.ny * main.ny;
    if (dot < bestDot && w.len >= main.len * 0.6) {
      bestDot = dot;
      best = w;
    }
  }
  if (best) set.add(best.index);
  return set;
}

/** Symmetric subset of bays that get a balcony. */
function balconyBays(n: number): number[] {
  const all = Array.from({ length: n }, (_, i) => i);
  if (n <= 2) return all;
  if (n % 2 === 1) return all.filter((i) => i % 2 === 0);
  return all.slice(1, n - 1);
}

/** Oriented rectangle on a wall: along-wall [u0,u1], outward [d0,d1] from the wall line. Returns its 4 corners. */
function rectOnWall(w: Wall, u0: number, u1: number, d0: number, d1: number): Pt[] {
  const p = (u: number, d: number): Pt => ({ x: w.a.x + w.tx * u + w.nx * d, y: w.a.y + w.ty * u + w.ny * d });
  return [p(u0, d0), p(u1, d0), p(u1, d1), p(u0, d1)];
}

function rectClear(corners: Pt[], footprint: Pt[], ownWall: Wall, others: Pt[][]): boolean {
  // Outer corners must be outside the building (and outside the levels above/below).
  for (const c of [corners[2], corners[3]]) {
    if (pointInPoly(c.x, c.y, footprint)) return false;
    for (const o of others) if (pointInPoly(c.x, c.y, o)) return false;
  }
  // No other wall may cut through the rectangle.
  const n = footprint.length;
  for (let i = 0; i < n; i++) {
    if (i === ownWall.index) continue;
    const e0 = footprint[i], e1 = footprint[(i + 1) % n];
    for (let k = 0; k < 4; k++) if (segsCross(e0, e1, corners[k], corners[(k + 1) % 4])) return false;
    if (pointInPoly(e0.x, e0.y, corners)) return false;
  }
  return true;
}

const push = (plan: FacadePlan, part: FacadePart, b: FacadeBox) => plan.boxes[part].push(b);

export interface PlanLevelParams {
  /** Level footprint, roof-local metres. */
  points: Pt[];
  /** Level height, metres (z runs 0..heightM). */
  heightM: number;
  /** Global storey number of this level's first storey (0 = ground storey, which never gets balconies). */
  firstStoreyIndex: number;
  /** Footprint of the level directly below, so a first-storey balcony is never laid on that level's roof. */
  below?: Pt[];
}

export function planLevelFacade({ points, heightM, firstStoreyIndex, below }: PlanLevelParams): FacadePlan {
  const plan = emptyPlan();
  const nStoreys = storeyCount(heightM);
  plan.storeys = nStoreys;
  if (nStoreys === 0 || points.length < 3) return plan;
  const storeyH = heightM / nStoreys;
  const walls = wallsOf(points);
  const balconyWalls = balconyWallIndexes(walls);

  const winH = Math.min(1.5, Math.max(1.0, storeyH * 0.42));
  const sill = Math.min(1.0, Math.max(0.7, storeyH * 0.3));
  const winTop = Math.min(sill + winH, storeyH - 0.35);
  const winHeight = Math.max(0.6, winTop - sill);
  const winW = 1.3;
  const doorH = Math.min(2.1, storeyH - BALCONY_SLAB_M - 0.3);

  const belowPoly = below && below.length >= 3 ? [below] : [];

  for (const w of walls) {
    if (w.len < MIN_WALL_M) continue;
    const usable = w.len - 2 * CORNER_MARGIN_M;
    let bays = Math.floor(usable / BAY_PITCH_M);
    if (bays < 1 && usable >= winW) bays = 1;
    if (bays < 1) continue;
    const pitch = usable / bays;
    const balconyW = Math.min(2.6, pitch - 0.5);
    const wantBalcony = balconyWalls.has(w.index) && balconyW >= 1.8 && doorH >= 1.8;
    const bayChoice = wantBalcony ? new Set(balconyBays(bays)) : new Set<number>();

    // Fixed per wall so every storey is identical → vertical alignment.
    const bayCentres = Array.from({ length: bays }, (_, i) => CORNER_MARGIN_M + pitch * (i + 0.5));
    // Per balcony bay: is the slab clear of the building's other walls (all storeys), and — for the level's
    // first storey only — clear of the roof of the level below?
    const bayBalconyOk = new Map<number, boolean>();
    const bayBalconyOkFirst = new Map<number, boolean>();
    for (const i of bayChoice) {
      const u = bayCentres[i];
      const rect = rectOnWall(w, u - balconyW / 2, u + balconyW / 2, 0.02, BALCONY_DEPTH_M);
      const ok = rectClear(rect, points, w, []);
      bayBalconyOk.set(i, ok);
      bayBalconyOkFirst.set(i, ok && rectClear(rect, points, w, belowPoly));
    }

    for (let s = 0; s < nStoreys; s++) {
      const z0 = s * storeyH;
      const storeyIndex = firstStoreyIndex + s;
      for (let i = 0; i < bays; i++) {
        const u = bayCentres[i];
        const hasBalcony = storeyIndex >= 1 && (s === 0 ? bayBalconyOkFirst : bayBalconyOk).get(i) === true;
        const wx = w.a.x + w.tx * u, wy = w.a.y + w.ty * u;
        const at = (d: number) => ({ cx: wx + w.nx * d, cy: wy + w.ny * d });

        if (hasBalcony) {
          // Glazed door onto the balcony.
          const dw = Math.min(1.8, balconyW - 0.4);
          const zc = z0 + BALCONY_SLAB_M + doorH / 2;
          const f = at(FRAME_PROUD - FRAME_DEPTH / 2 + 0.02);
          push(plan, 'frame', { ...f, cz: zc, angle: w.angle, sx: dw, sy: FRAME_DEPTH, sz: doorH });
          const g = at(GLASS_PROUD);
          push(plan, 'glass', { ...g, cz: zc, angle: w.angle, sx: dw - 0.14, sy: 0.04, sz: doorH - 0.14 });
          push(plan, 'mullion', { ...g, cz: zc, angle: w.angle, sx: 0.06, sy: 0.07, sz: doorH - 0.1 });
          plan.doors++;

          // Slab (top flush with the door sill).
          const c = at(BALCONY_DEPTH_M / 2);
          push(plan, 'slab', { ...c, cz: z0 + BALCONY_SLAB_M / 2, angle: w.angle, sx: balconyW, sy: BALCONY_DEPTH_M, sz: BALCONY_SLAB_M });
          // Railing: outer side + two returns.
          const topZ = z0 + BALCONY_SLAB_M;
          const outer = at(BALCONY_DEPTH_M - 0.04);
          push(plan, 'railGlass', { ...outer, cz: topZ + (RAIL_HEIGHT_M - 0.05) / 2 + 0.03, angle: w.angle, sx: balconyW - 0.1, sy: 0.03, sz: RAIL_HEIGHT_M - 0.05 });
          push(plan, 'railTop', { ...outer, cz: topZ + RAIL_HEIGHT_M, angle: w.angle, sx: balconyW, sy: 0.06, sz: 0.05 });
          for (const side of [-1, 1]) {
            const mid = BALCONY_DEPTH_M / 2;
            const sx0 = wx + w.tx * side * (balconyW / 2 - 0.04) + w.nx * mid;
            const sy0 = wy + w.ty * side * (balconyW / 2 - 0.04) + w.ny * mid;
            push(plan, 'railGlass', { cx: sx0, cy: sy0, cz: topZ + (RAIL_HEIGHT_M - 0.05) / 2 + 0.03, angle: w.angle, sx: 0.03, sy: BALCONY_DEPTH_M - 0.1, sz: RAIL_HEIGHT_M - 0.05 });
            push(plan, 'railTop', { cx: sx0, cy: sy0, cz: topZ + RAIL_HEIGHT_M, angle: w.angle, sx: 0.06, sy: BALCONY_DEPTH_M, sz: 0.05 });
            const post = { cx: wx + w.tx * side * (balconyW / 2 - 0.04) + w.nx * (BALCONY_DEPTH_M - 0.04), cy: wy + w.ty * side * (balconyW / 2 - 0.04) + w.ny * (BALCONY_DEPTH_M - 0.04) };
            push(plan, 'post', { ...post, cz: topZ + RAIL_HEIGHT_M / 2, angle: w.angle, sx: 0.06, sy: 0.06, sz: RAIL_HEIGHT_M });
          }
          plan.balconies++;
        } else {
          const zc = z0 + sill + winHeight / 2;
          const f = at(FRAME_PROUD - FRAME_DEPTH / 2 + 0.02);
          push(plan, 'frame', { ...f, cz: zc, angle: w.angle, sx: winW, sy: FRAME_DEPTH, sz: winHeight });
          const g = at(GLASS_PROUD);
          push(plan, 'glass', { ...g, cz: zc, angle: w.angle, sx: winW - 0.14, sy: 0.04, sz: winHeight - 0.14 });
          push(plan, 'mullion', { ...g, cz: zc, angle: w.angle, sx: 0.06, sy: 0.07, sz: winHeight - 0.1 });
          plan.windows++;
        }
      }
    }
  }
  return plan;
}

export interface LevelSpec {
  key: string;
  bottomM: number;
  topM: number;
  points: Pt[];
}

/** Plans every level of a stack (ascending), numbering storeys globally and passing each level the footprint below it. */
export function planBuildingFacade(levels: LevelSpec[]): Map<string, FacadePlan> {
  const out = new Map<string, FacadePlan>();
  let storey = 0;
  levels.forEach((lvl, i) => {
    const heightM = lvl.topM - lvl.bottomM;
    out.set(lvl.key, planLevelFacade({ points: lvl.points, heightM, firstStoreyIndex: storey, below: i > 0 ? levels[i - 1].points : undefined }));
    storey += storeyCount(heightM);
  });
  return out;
}
