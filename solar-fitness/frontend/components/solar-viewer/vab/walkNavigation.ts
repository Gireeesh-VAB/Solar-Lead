/**
 * Walk (first-person) navigation — PURE movement/collision logic, no three.js,
 * no React. Camera-only: nothing here reads or writes design data.
 *
 * Scene conventions (same as RoofDesigner3D): world x = roof-local x,
 * world z = -roof-local y, world y up; the active roof's walkable deck top sits
 * at y = roofThicknessM.
 *
 * The walker is a circle on the roof deck. It may not leave the roof outline
 * (inset by a margin, which also keeps it off the parapet / roof edge) and may
 * not enter blocking colliders (obstacles, inverters, panels). Movement slides
 * along blockers: full step, else x-only, else z-only. No physics engine.
 */

export interface P2 {
  x: number;
  z: number;
}

/** Oriented rectangle, centre (cx,cz), half extents along its own x/z axes, rotated by `rotationDeg` about Y (three.js convention). */
export interface ObbCollider {
  kind: 'obb';
  cx: number;
  cz: number;
  hx: number;
  hz: number;
  rotationDeg: number;
}
export interface PolyCollider {
  kind: 'poly';
  pts: P2[];
}
export type WalkCollider = ObbCollider | PolyCollider;

export const WALK_EYE_HEIGHT_M = 1.7;
export const WALK_RADIUS_M = 0.3;
/** How far the walker's centre must stay inside the roof outline (parapet / edge safety). */
export const WALK_EDGE_MARGIN_M = 0.45;
export const WALK_SPEED_MPS = 1.6;
export const WALK_RUN_MULT = 2.2;

// ───────────── geometry ─────────────

export function pointInPolygon(p: P2, poly: P2[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if (a.z > p.z !== b.z > p.z && p.x < ((b.x - a.x) * (p.z - a.z)) / (b.z - a.z) + a.x) inside = !inside;
  }
  return inside;
}

function distToSegment(p: P2, a: P2, b: P2): number {
  const dx = b.x - a.x, dz = b.z - a.z;
  const len2 = dx * dx + dz * dz;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / len2));
  return Math.hypot(p.x - (a.x + t * dx), p.z - (a.z + t * dz));
}

export function distToPolygonEdge(p: P2, poly: P2[]): number {
  let best = Infinity;
  for (let i = 0; i < poly.length; i++) best = Math.min(best, distToSegment(p, poly[i], poly[(i + 1) % poly.length]));
  return best;
}

/** True when a circle of `radius` at p overlaps the collider. */
export function circleHitsCollider(p: P2, radius: number, c: WalkCollider): boolean {
  if (c.kind === 'obb') {
    // into the rectangle's local frame: world = R_y(θ)·local, so local = R_y(-θ)·world
    const th = (c.rotationDeg * Math.PI) / 180;
    const cos = Math.cos(th), sin = Math.sin(th);
    const dx = p.x - c.cx, dz = p.z - c.cz;
    const lx = dx * cos - dz * sin;
    const lz = dx * sin + dz * cos;
    const qx = Math.max(-c.hx, Math.min(c.hx, lx));
    const qz = Math.max(-c.hz, Math.min(c.hz, lz));
    return Math.hypot(lx - qx, lz - qz) < radius;
  }
  if (c.pts.length < 3) return false;
  if (pointInPolygon(p, c.pts)) return true;
  return distToPolygonEdge(p, c.pts) < radius;
}

// ───────────── walkable area ─────────────

export interface WalkArea {
  /** Roof outline in world x/z. */
  outline: P2[];
  colliders: WalkCollider[];
}

/** Can the walker stand here? Inside the roof outline (with margin) and clear of every collider. */
export function isWalkable(p: P2, area: WalkArea, radius = WALK_RADIUS_M, edgeMargin = WALK_EDGE_MARGIN_M): boolean {
  if (area.outline.length >= 3) {
    if (!pointInPolygon(p, area.outline)) return false;
    if (distToPolygonEdge(p, area.outline) < edgeMargin) return false;
  }
  for (const c of area.colliders) if (circleHitsCollider(p, radius, c)) return false;
  return true;
}

/**
 * Moves `from` by (dx,dz). Full step if clear; otherwise slides along whichever
 * axis is still free. The start position is allowed to be "invalid" (e.g. an
 * object was dropped on the walker) — only the destination is tested, so the
 * walker can always walk back out.
 */
export function resolveMove(from: P2, dx: number, dz: number, area: WalkArea): P2 {
  if (dx === 0 && dz === 0) return from;
  const full = { x: from.x + dx, z: from.z + dz };
  if (isWalkable(full, area)) return full;
  const alongX = { x: from.x + dx, z: from.z };
  if (dx !== 0 && isWalkable(alongX, area)) return alongX;
  const alongZ = { x: from.x, z: from.z + dz };
  if (dz !== 0 && isWalkable(alongZ, area)) return alongZ;
  return from;
}

/** A standing spot near the roof centre: the origin if free, else the nearest free grid point to it. null if the roof has no free spot. */
export function findSpawn(area: WalkArea, step = 0.5): P2 | null {
  const o = { x: 0, z: 0 };
  if (isWalkable(o, area)) return o;
  if (area.outline.length < 3) return o;
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const p of area.outline) {
    minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
    minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z);
  }
  // roof centre of the bounding box is a better anchor than the (0,0) centroid for concave outlines
  const anchor = { x: (minX + maxX) / 2, z: (minZ + maxZ) / 2 };
  let best: P2 | null = null;
  let bestD = Infinity;
  for (let x = minX; x <= maxX; x += step) {
    for (let z = minZ; z <= maxZ; z += step) {
      const p = { x, z };
      const d = Math.hypot(p.x - anchor.x, p.z - anchor.z) + 0.5 * Math.hypot(p.x, p.z);
      if (d < bestD && isWalkable(p, area)) {
        best = p;
        bestD = d;
      }
    }
  }
  return best;
}

// ───────────── per-frame step ─────────────

export interface WalkInput {
  /** -1..1 (W = +1) */
  forward: number;
  /** -1..1 (D = +1) */
  strafe: number;
  run: boolean;
}

export interface WalkStepState {
  pos: P2;
  vel: P2;
}

/**
 * Advances one frame: eases velocity toward the commanded direction (smooth
 * start/stop), then moves with collision. yaw = 0 looks toward world -z (north).
 */
export function stepWalk(state: WalkStepState, input: WalkInput, yaw: number, dtSec: number, area: WalkArea): WalkStepState {
  const dt = Math.min(Math.max(dtSec, 0), 0.1); // a stalled tab must not teleport the walker
  let f = input.forward, s = input.strafe;
  const mag = Math.hypot(f, s);
  if (mag > 1) { f /= mag; s /= mag; } // diagonal is not faster
  const speed = WALK_SPEED_MPS * (input.run ? WALK_RUN_MULT : 1);
  const fwd = { x: -Math.sin(yaw), z: -Math.cos(yaw) };
  const right = { x: Math.cos(yaw), z: -Math.sin(yaw) };
  const target = { x: (fwd.x * f + right.x * s) * speed, z: (fwd.z * f + right.z * s) * speed };
  const k = 1 - Math.exp(-12 * dt);
  const vel = { x: state.vel.x + (target.x - state.vel.x) * k, z: state.vel.z + (target.z - state.vel.z) * k };
  if (Math.hypot(vel.x, vel.z) < 0.001 && mag === 0) { vel.x = 0; vel.z = 0; }
  const pos = resolveMove(state.pos, vel.x * dt, vel.z * dt, area);
  // an axis that didn't move although it was asked to is blocked: drop its velocity so it doesn't build up against a wall
  if (Math.abs(vel.x * dt) > 1e-9 && Math.abs(pos.x - state.pos.x) < 1e-9) vel.x = 0;
  if (Math.abs(vel.z * dt) > 1e-9 && Math.abs(pos.z - state.pos.z) < 1e-9) vel.z = 0;
  return { pos, vel };
}

export const clampPitch = (pitch: number) => Math.max(-1.45, Math.min(1.45, pitch)); // ±83°

// ───────────── building colliders from the design's objects ─────────────

/** Obstacle types that never block (flat, walkable). */
const NON_BLOCKING_OBSTACLES = new Set(['walkway']);
/** Below this height an obstacle is a step/pipe you can walk over. */
export const MIN_BLOCKING_HEIGHT_M = 0.3;

export function obstacleBlocks(type: string, heightM: number): boolean {
  return !NON_BLOCKING_OBSTACLES.has(type) && heightM >= MIN_BLOCKING_HEIGHT_M;
}

export function obbCollider(cx: number, cz: number, widthM: number, depthM: number, rotationDeg: number, pad = 0): ObbCollider {
  return { kind: 'obb', cx, cz, hx: widthM / 2 + pad, hz: depthM / 2 + pad, rotationDeg };
}

// ───────────── shared input state (written by the DOM overlay, read each frame by the controller) ─────────────

export interface WalkInputState {
  keys: Set<string>;
  /** Mouse/touch look deltas in px, accumulated since the last frame. */
  lookDX: number;
  lookDY: number;
  /** On-screen joystick, -1..1 (joyY: up = forward). */
  joyX: number;
  joyY: number;
  /** Pointer lock currently held (desktop mouse-look). */
  locked: boolean;
}

export const createWalkInput = (): WalkInputState => ({ keys: new Set(), lookDX: 0, lookDY: 0, joyX: 0, joyY: 0, locked: false });
