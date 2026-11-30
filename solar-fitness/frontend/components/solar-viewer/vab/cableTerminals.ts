/**
 * Where a cable physically meets its equipment. Plan positions use the Design Studio convention (x east, y north, rotation CCW from
 * above), and mirror exactly how RoofDesigner3D builds the meshes: a panel is a group rotated about the vertical axis whose LOW edge
 * lies at local -z, an inverter's front (cable-entry side 'bottom') at local +z.
 *
 * This is the frontend copy of backend-src/src/services/cableTerminals.ts — keep the two identical.
 */
export interface Pt { x: number; y: number }

export interface PanelPose {
  x: number;
  y: number;
  rotation?: number | string | null;
  tilt?: number | string | null;
}

const rad = (deg: unknown) => (Number(deg) || 0) * Math.PI / 180;

/** Plan footprint of a tilted panel: half extents along its own width / slope axes (u = width direction, v = up-the-slope... measured from the centre). */
export function panelFootprint(p: PanelPose, panelWidthM: number, panelHeightM: number): { halfU: number; halfV: number; rotationDeg: number } {
  return { halfU: panelWidthM / 2, halfV: (panelHeightM / 2) * Math.cos(rad(p.tilt)), rotationDeg: Number(p.rotation) || 0 };
}

/** Which edge of the module the string lead leaves from. `low` = the front (down-slope) edge, `high` = the back edge, `left` / `right` = the ends of the row. */
export type TerminalSide = 'low' | 'high' | 'right' | 'left';
export const TERMINAL_SIDES: TerminalSide[] = ['low', 'high', 'right', 'left'];

/** Gap in front of a terminal where the run arrives before the short stub onto it. */
export const TERMINAL_APPROACH_M = 0.15;

/** Panel-local (lx across the width, lz along the slope; the LOW edge is at -lz) -> plan offset, exactly as the 3D mesh rotates it. */
function localToPlan(rotationDeg: unknown, lx: number, lz: number): Pt {
  const th = rad(rotationDeg);
  return { x: lx * Math.cos(th) + lz * Math.sin(th), y: lx * Math.sin(th) - lz * Math.cos(th) };
}

const SIDE_LOCAL: Record<TerminalSide, { at: (w: number, run: number) => Pt; out: Pt }> = {
  low: { at: (_w, run) => ({ x: 0, y: -run }), out: { x: 0, y: -1 } },
  high: { at: (_w, run) => ({ x: 0, y: run }), out: { x: 0, y: 1 } },
  right: { at: (w) => ({ x: w / 2, y: 0 }), out: { x: 1, y: 0 } },
  left: { at: (w) => ({ x: -w / 2, y: 0 }), out: { x: -1, y: 0 } },
};

/**
 * Terminal of a string's end panel: the middle of one of the module's edges (`low` by default — the junction-box end of the frame),
 * `outward` pointing away from the module in plan. A cable here never has to cross the glass, and the module-to-module jumpers run
 * along the edges.
 */
export function panelTerminal(p: PanelPose, panelHeightM: number, side: TerminalSide = 'low', panelWidthM = 0): { x: number; y: number; outward: Pt; side: TerminalSide } {
  const run = (panelHeightM / 2) * Math.cos(rad(p.tilt));
  const l = SIDE_LOCAL[side];
  const at = localToPlan(p.rotation, l.at(panelWidthM, run).x, l.at(panelWidthM, run).y);
  const outward = localToPlan(p.rotation, l.out.x, l.out.y);
  return { x: Number(p.x) + at.x, y: Number(p.y) + at.y, outward, side };
}

/** Local slope coordinate (lz) of the terminal point on the given side, for working out its height: y = centre + lz * tan(tilt). */
export function terminalSlopeOffsetM(side: TerminalSide, panelHeightM: number, tiltDeg: unknown): number {
  const run = (panelHeightM / 2) * Math.cos(rad(tiltDeg));
  return side === 'low' ? -run : side === 'high' ? run : 0;
}

/**
 * The edge a string end leaves from: the first of low / high / right / left whose approach point is not inside another panel. In a
 * packed table the middle rows' low edges face the row in front of them, so the lead comes out of the array's exposed edge instead.
 * `others` = every OTHER panel that is a solid keep-out (empty on a pitched roof, where the modules lie flush and the lead runs behind).
 */
export function chooseTerminalSide(p: PanelPose, panelWidthM: number, panelHeightM: number, others: PanelPose[]): TerminalSide {
  if (others.length === 0) return 'low';
  for (const side of TERMINAL_SIDES) {
    const t = panelTerminal(p, panelHeightM, side, panelWidthM);
    const a = { x: t.x + t.outward.x * TERMINAL_APPROACH_M, y: t.y + t.outward.y * TERMINAL_APPROACH_M };
    const blocked = others.some((o) => {
      const th = rad(o.rotation);
      const dx = a.x - Number(o.x), dy = a.y - Number(o.y);
      const u = dx * Math.cos(th) + dy * Math.sin(th), v = -dx * Math.sin(th) + dy * Math.cos(th);
      return Math.abs(u) <= panelWidthM / 2 + 0.02 && Math.abs(v) <= (panelHeightM / 2) * Math.cos(rad(o.tilt)) + 0.02;
    });
    if (!blocked) return side;
  }
  return 'low';
}

export interface InverterBox {
  x: number;
  y: number;
  width_m: number | string;
  depth_m: number | string;
  height_m: number | string;
  rotation_deg?: number | string | null;
  cable_entry_side?: string | null;
}

/** The inverter's cable-entry point (the cyan marker the 3D view draws): plan position on the body's face, height above its base, and the outward direction of that face. */
export function inverterEntry(inv: InverterBox): { x: number; y: number; heightAboveBaseM: number; outward: Pt } {
  const w = Number(inv.width_m), d = Number(inv.depth_m), h = Number(inv.height_m);
  const side = inv.cable_entry_side || 'bottom';
  const th = rad(inv.rotation_deg);
  const c = Math.cos(th), s = Math.sin(th);
  // local (lx = across the front, lz = towards the front) -> plan
  const toPlan = (lx: number, lz: number): Pt => ({ x: lx * c + lz * s, y: lx * s - lz * c });
  let local: Pt, out: Pt, height: number;
  if (side === 'left') { local = { x: -w / 2, y: 0 }; out = { x: -1, y: 0 }; height = h / 2; }
  else if (side === 'right') { local = { x: w / 2, y: 0 }; out = { x: 1, y: 0 }; height = h / 2; }
  else if (side === 'top') { local = { x: 0, y: 0 }; out = { x: 0, y: 1 }; height = h + 0.02; }
  else { local = { x: 0, y: d / 2 - 0.05 }; out = { x: 0, y: 1 }; height = 0.02; }
  const at = toPlan(local.x, local.y), o = toPlan(out.x, out.y);
  return { x: Number(inv.x) + at.x, y: Number(inv.y) + at.y, heightAboveBaseM: height, outward: o };
}
