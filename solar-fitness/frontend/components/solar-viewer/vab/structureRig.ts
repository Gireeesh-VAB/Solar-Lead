/**
 * Mounting-structure geometry for "table" structures (Target kWp layouts):
 * ONE tilted plane of R rows x C panels carried by rails, rails carried by
 * support legs, legs standing on foundations — panel -> rail -> leg ->
 * foundation -> roof. Everything here is derived from the structure's own
 * fields, so moving/rotating/reconfiguring a structure moves its panels,
 * rails and supports together by construction (nothing is stored per leg).
 *
 * KEEP IN SYNC with frontend-src/.../solarDesignStudio/structureRig.ts (an
 * identical copy — the 3D view renders from the same numbers the backend
 * uses for placement, support counts and the BOM).
 *
 * Frames: structure-local plan coords (x along the rails, y toward the
 * LOW/front edge, same sign convention as generateStructurePanelPositions
 * and PanelMesh), rotated by structure.rotation and translated by (x,y).
 */

import type { StructureKind, StructureConfig } from './structureKinds';
export type { StructureKind, StructureConfig } from './structureKinds';

export type SupportType =
  | 'rcc_pedestal' | 'chemical_anchor' | 'ballasted' | 'metal_base'
  // flush mounts on a pitched roof (the attachment depends on the roof covering)
  | 'mini_rail_clamp' | 'clamp_corrugated' | 'clamp_trapezoidal' | 'hook_mangalore' | 'hook_clay' | 'seam_clamp'
  // foundations for open ground
  | 'rcc_footing' | 'driven_pile' | 'ground_screw';

export const SUPPORT_TYPES: SupportType[] = ['rcc_pedestal', 'chemical_anchor', 'ballasted', 'metal_base', 'mini_rail_clamp', 'clamp_corrugated', 'clamp_trapezoidal', 'hook_mangalore', 'hook_clay', 'seam_clamp', 'rcc_footing', 'driven_pile', 'ground_screw'];

/**
 * Supports a SLOPED roof (metal sheet / Mangalore tile / any pitched deck) can take: flush aluminium rails fixed to the roof structure
 * with a clamp, hook or seam clamp that suits the covering. RCC pedestals, ballast blocks and base plates are flat-slab details - on a
 * pitched roof they are point loads that leak and fatigue the deck - so they are not offered there.
 */
export const SLOPED_ROOF_SUPPORTS: SupportType[] = ['mini_rail_clamp', 'clamp_corrugated', 'clamp_trapezoidal', 'hook_mangalore', 'hook_clay', 'seam_clamp'];
/** Flush-mount supports keep the modules parallel to the roof surface, a fixed standoff above it. */
export const isFlushSupport = (t: SupportType) => SLOPED_ROOF_SUPPORTS.includes(t);
/** Foundations for open ground: a concrete footing, a driven steel pile or a ground screw (ballast also works on open ground). */
export const GROUND_ONLY_SUPPORTS: SupportType[] = ['rcc_footing', 'driven_pile', 'ground_screw'];
export const GROUND_SUPPORTS: SupportType[] = [...GROUND_ONLY_SUPPORTS, 'ballasted'];
/** Supports for a flat slab (neither a flush attachment nor an open-ground foundation). */
export const FLAT_ROOF_SUPPORTS: SupportType[] = SUPPORT_TYPES.filter((t) => !SLOPED_ROOF_SUPPORTS.includes(t) && !GROUND_ONLY_SUPPORTS.includes(t));
/** How deep each ground foundation goes below grade by default (m); editable per structure (config.ground.embedmentM). */
export const GROUND_EMBEDMENT_M: Partial<Record<SupportType, number>> = { rcc_footing: 0.6, driven_pile: 1.5, ground_screw: 1.2, ballasted: 0 };
export const embedmentOf = (input: Pick<RigInput, 'config'>, type: SupportType): number =>
  GROUND_ONLY_SUPPORTS.includes(type) ? Number(input.config?.ground?.embedmentM) || GROUND_EMBEDMENT_M[type] || 0 : 0;
/** Gap between the roof surface and the module underside plane's centre line for a flush mount (mini-rail + clamp + module half-thickness). */
export const FLUSH_STANDOFF_M = 0.15;
/** The attachment a roof covering normally takes: tile hooks on a Mangalore roof, trapezoidal-sheet clamps on a shed (metal sheet) roof. */
export const defaultFlushSupport = (roofType?: string | null): SupportType => (roofType === 'mangalore_tile' ? 'hook_mangalore' : roofType ? 'clamp_trapezoidal' : 'mini_rail_clamp');
/** Default support for a roof: the covering's attachment on a sloped roof, the usual footing on a flat slab. */
export const defaultSupportFor = (sloped: boolean, roofType?: string | null): SupportType => (sloped ? defaultFlushSupport(roofType) : roofType === 'ground' ? 'rcc_footing' : 'rcc_pedestal');

/** Parts fitted at every support point of a flush mount, for the BOM (counted from the support points, not guessed per panel). */
export const ATTACHMENT_PARTS: Partial<Record<SupportType, Array<{ name: string; perPoint: number; spec: string }>>> = {
  clamp_corrugated: [
    { name: 'Corrugated Sheet Roof Clamp', perPoint: 1, spec: 'L-foot clamp with EPDM seal for corrugated sheet, fixed into the purlin' },
    { name: 'Self-Drilling Roof Screws', perPoint: 2, spec: 'Self-drilling screw with bonded sealing washer' },
  ],
  clamp_trapezoidal: [
    { name: 'Trapezoidal Sheet Roof Clamp', perPoint: 1, spec: 'Rib clamp for trapezoidal / metal-deck sheet, fixed into the purlin' },
    { name: 'Self-Drilling Roof Screws', perPoint: 2, spec: 'Self-drilling screw with bonded sealing washer' },
  ],
  hook_mangalore: [
    { name: 'Mangalore Tile Hook', perPoint: 1, spec: 'Stainless-steel adjustable tile hook screwed to the rafter under the tile' },
    { name: 'Tile Hook Fixing Screws', perPoint: 2, spec: 'Stainless wood / metal screw for the hook foot' },
  ],
  hook_clay: [
    { name: 'Clay Tile Hook', perPoint: 1, spec: 'Stainless-steel adjustable tile hook screwed to the rafter under the tile' },
    { name: 'Tile Hook Fixing Screws', perPoint: 2, spec: 'Stainless wood / metal screw for the hook foot' },
  ],
  seam_clamp: [
    { name: 'Standing-Seam Clamp', perPoint: 1, spec: 'Non-penetrating clamp gripping the standing seam' },
    { name: 'Seam Clamp Set Screws', perPoint: 2, spec: 'Stainless set screw (clamp onto the seam)' },
  ],
};
/** Spare tiles allowed per hook (cut / broken while fitting hooks). An assumption. */
export const TILE_SPARES_PER_HOOK = 0.5;

/** Footing dimensions (m) per support type: [x, height, z]. */
export const FOUNDATION_DIMS: Record<SupportType, { size: [number, number, number]; label: string }> = {
  rcc_pedestal: { size: [0.3, 0.12, 0.3], label: 'RCC pedestal (300×300×120 mm)' },
  chemical_anchor: { size: [0.2, 0.03, 0.2], label: 'Chemical anchor + base plate (200×200×30 mm)' },
  ballasted: { size: [0.6, 0.15, 0.3], label: 'Ballast block (600×300×150 mm)' },
  metal_base: { size: [0.25, 0.04, 0.25], label: 'Metal base plate (250×250×40 mm)' },
  mini_rail_clamp: { size: [0.08, 0.03, 0.08], label: 'Mini-rail + sheet/tile clamp (fixed into purlins)' },
  clamp_corrugated: { size: [0.08, 0.03, 0.08], label: 'Corrugated sheet clamp (fixed into purlins)' },
  clamp_trapezoidal: { size: [0.08, 0.03, 0.08], label: 'Trapezoidal sheet clamp (fixed into purlins)' },
  hook_mangalore: { size: [0.06, 0.04, 0.12], label: 'Mangalore tile hook (fixed to rafter)' },
  hook_clay: { size: [0.06, 0.04, 0.12], label: 'Clay tile hook (fixed to rafter)' },
  seam_clamp: { size: [0.06, 0.04, 0.06], label: 'Standing-seam clamp (no roof penetration)' },
  rcc_footing: { size: [0.4, 0.2, 0.4], label: 'RCC footing (400x400 mm, 200 mm above grade)' },
  driven_pile: { size: [0.1, 0.05, 0.1], label: 'Driven steel pile (C-section, driven to refusal)' },
  ground_screw: { size: [0.114, 0.05, 0.114], label: 'Ground screw (galvanised, 114 mm shaft)' },
};

export const TABLE_ROW_GAP_M = 0.02;
/** Distance from the panel plane's centre line down to the underside of a rail (panel half-thickness + rail section). */
export const RAIL_DROP_M = 0.075;
export const RAIL_SECTION_M = 0.05;
export const LEG_SECTION_M = 0.07;
/** Supports sit this far in from each end of the rail. */
const SUPPORT_END_OFFSET_M = 0.15;

export interface RigInput {
  rows: number;
  panelsPerRow: number;
  panelGapM: number;
  tiltDeg: number;
  /** Ground clearance at the low edge of the table (design.structure_height_m). */
  frontLegM: number;
  railsCount: number;
  supportSpacingM: number;
  /** Optional manual pole count on the bottom (low/front) rail line; absent/0 = automatic from supportSpacingM. */
  bottomPoles?: number | null;
  /** Optional manual pole count on the top (high/back) rail line; absent/0 = automatic from supportSpacingM. */
  topPoles?: number | null;
  /** Flush mount on a pitched roof: the table plane is parallel to the roof surface, `frontLegM` is ignored (FLUSH_STANDOFF_M is used). */
  flush?: boolean;
  /** Optional edited sections / overhangs for the rails, rafters and purlins; absent = the defaults below. */
  members?: MembersSpec | null;
  /** Structure kind (raised, single pole, east-west ...) and its kind-specific settings; absent = the standard raised structure. */
  kind?: StructureKind | null;
  config?: StructureConfig | null;
  /** Rails sit directly on the legs (no rafters / purlins): the planes of an east-west array. */
  noFrame?: boolean;
}

// ---------------------------------------------------------------------------------------------------------------------------------
// East-west ballasted array. Two low-tilt planes back to back around a ridge: `rows` is the TOTAL number of module rows, split between the
// planes (the extra row of an odd count goes to plane A). Each plane is an ordinary table (rails on short legs standing on ballast
// blocks, no rafter / purlin frame) - plane B is plane A turned through 180 degrees. 'tent' puts the high edges at the ridge (a peak),
// 'valley' puts the low edges there. Ballast: blocks per support from config.ballast (an assumption pending a wind / uplift check).
// ---------------------------------------------------------------------------------------------------------------------------------
export const EW_RIDGE_GAP_M = 0.1;
export const isEastWest = (input: Pick<RigInput, 'kind' | 'flush'>): boolean => input.kind === 'east_west' && !input.flush;

export interface SubRig {
  id: 'A' | 'B';
  /** An ordinary table (kind 'raised', no frame) in the plane's own coordinates. */
  input: RigInput;
  /** Where the plane's centre sits in the array's local frame, and its yaw (B is A turned 180). */
  offsetX: number;
  offsetY: number;
  rotationDeg: 0 | 180;
  /** First row index of this plane in the whole array. */
  rowStart: number;
}

export function subRigs(input: RigInput, panelWidthM: number, panelHeightM: number): SubRig[] {
  const rows = Math.max(1, Math.round(Number(input.rows) || 1));
  const rA = Math.ceil(rows / 2), rB = Math.floor(rows / 2);
  const make = (r: number): RigInput => ({ ...input, kind: 'raised', rows: r, noFrame: true, railsCount: Math.min(2, Number(input.railsCount) || 2) });
  const inA = make(rA), inB = make(rB);
  const dA = tableDims(inA, panelWidthM, panelHeightM).planDepthM;
  const dB = rB > 0 ? tableDims(inB, panelWidthM, panelHeightM).planDepthM : 0;
  const gap = rB > 0 ? EW_RIDGE_GAP_M : 0;
  const sign = input.config?.ew_form === 'valley' ? -1 : 1;
  let oA = sign * (gap / 2 + dA / 2), oB = -sign * (gap / 2 + dB / 2);
  const edges = [oA - dA / 2, oA + dA / 2, ...(rB > 0 ? [oB - dB / 2, oB + dB / 2] : [])];
  const c = (Math.min(...edges) + Math.max(...edges)) / 2; // keep the whole array centred on the structure's position
  oA -= c; oB -= c;
  const subs: SubRig[] = [{ id: 'A', input: inA, offsetX: 0, offsetY: oA, rotationDeg: 0, rowStart: 0 }];
  if (rB > 0) subs.push({ id: 'B', input: inB, offsetX: 0, offsetY: oB, rotationDeg: 180, rowStart: rA });
  return subs;
}

/** A point in a plane's own frame -> the array's frame. */
export const subToParent = (sr: Pick<SubRig, 'offsetX' | 'offsetY' | 'rotationDeg'>, x: number, y: number): { x: number; y: number } =>
  sr.rotationDeg === 180 ? { x: sr.offsetX - x, y: sr.offsetY - y } : { x: sr.offsetX + x, y: sr.offsetY + y };

export const ballastBlocksPerSupport = (input: Pick<RigInput, 'config'>, type: SupportType): number =>
  type === 'ballasted' ? Math.max(1, Math.min(8, Math.round(Number(input.config?.ballast?.blocksPerSupport) || 2))) : 1;

export interface RigDims {
  widthM: number;
  /** Length of the tilted plane measured along the slope. */
  slopeLengthM: number;
  /** Plan (horizontal) depth = slope length x cos(tilt). */
  planDepthM: number;
  cosA: number;
  sinA: number;
  /** Height of the table's centre point above the roof. */
  pivotY: number;
}

export function tableDims(input: RigInput, panelWidthM: number, panelHeightM: number): RigDims {
  if (isEastWest(input)) {
    // Two mirrored planes sharing a ridge: the footprint is both planes plus the ridge gap; heights are those of the first plane.
    const subs = subRigs(input, panelWidthM, panelHeightM);
    const a0 = tableDims(subs[0].input, panelWidthM, panelHeightM);
    const edges = subs.flatMap((sr) => { const dd = tableDims(sr.input, panelWidthM, panelHeightM).planDepthM; return [sr.offsetY - dd / 2, sr.offsetY + dd / 2]; });
    const planDepthM = Math.max(...edges) - Math.min(...edges);
    return { ...a0, slopeLengthM: planDepthM / a0.cosA, planDepthM };
  }
  const a = (Number(input.tiltDeg) * Math.PI) / 180;
  const widthM = input.panelsPerRow * panelWidthM + (input.panelsPerRow - 1) * input.panelGapM;
  const slopeLengthM = input.rows * panelHeightM + (input.rows - 1) * TABLE_ROW_GAP_M;
  const cosA = Math.cos(a), sinA = Math.sin(a);
  return { widthM, slopeLengthM, planDepthM: slopeLengthM * cosA, cosA, sinA, pivotY: input.flush ? FLUSH_STANDOFF_M : input.frontLegM + (slopeLengthM / 2) * sinA };
}

export interface TablePanelPos {
  rowIndex: number;
  colIndex: number;
  /** Structure-local plan position (before the structure's own rotation/translation). */
  x: number;
  y: number;
  /** Slope coordinate of the row centre (0 = table centre, + = toward the high edge). */
  s: number;
  /** Height of the panel centre above the roof. */
  centerY: number;
  /** Extra yaw (degrees) added to the structure's rotation for this panel: 180 on the second plane of an east-west array. */
  rotationOffsetDeg?: number;
}

export function tablePanelPositions(input: RigInput, panelWidthM: number, panelHeightM: number): TablePanelPos[] {
  if (isEastWest(input)) {
    const merged: TablePanelPos[] = [];
    for (const sr of subRigs(input, panelWidthM, panelHeightM)) {
      for (const p of tablePanelPositions(sr.input, panelWidthM, panelHeightM)) {
        const q = subToParent(sr, p.x, p.y);
        merged.push({ ...p, x: q.x, y: q.y, rowIndex: p.rowIndex + sr.rowStart, rotationOffsetDeg: sr.rotationDeg });
      }
    }
    return merged;
  }
  const d = tableDims(input, panelWidthM, panelHeightM);
  const out: TablePanelPos[] = [];
  for (let r = 0; r < input.rows; r++) {
    const s = -d.slopeLengthM / 2 + panelHeightM / 2 + r * (panelHeightM + TABLE_ROW_GAP_M);
    for (let c = 0; c < input.panelsPerRow; c++) {
      out.push({
        rowIndex: r,
        colIndex: c,
        x: -d.widthM / 2 + panelWidthM / 2 + c * (panelWidthM + input.panelGapM),
        // +y is the low/front edge, so moving up-slope (s>0) moves toward -y.
        y: -s * d.cosA,
        s,
        centerY: d.pivotY + s * d.sinA,
      });
    }
  }
  return out;
}

/** Modules are clamped on their long frame sides at about a quarter of the module length in from each end (the usual datasheet clamping zone). */
export const CLAMP_ZONE_FRACTION = 0.25;

/**
 * Rails actually built for a table. Every module row needs its own pair of rails under its two clamp zones, so a multi-row table
 * carries 2 per row; a stored count of 2 or less on a multi-row table means "automatic" and is lifted to 2 x rows. A deliberate higher
 * count is kept as is.
 */
export function effectiveRailsCount(input: Pick<RigInput, 'rows' | 'railsCount'>): number {
  const n = Math.max(1, Math.round(Number(input.railsCount) || 2));
  const rows = Math.max(1, Math.round(Number(input.rows) || 1));
  return n <= 2 && rows > 1 ? 2 * rows : n;
}

/**
 * Slope coordinates of each rail line (0 = table centre, + = toward the high edge).
 * With the module's slope-wise length known, rails sit UNDER THE CLAMP ZONES: one pair per module row when there are 2 x rows rails,
 * otherwise spread between the lowest and highest clamp lines. Without it, they are spread evenly and inset from the table edges.
 */
export function railSlopeOffsets(slopeLengthM: number, railsCount: number, panelHeightM?: number, rows = 1): number[] {
  const n = Math.max(1, Math.round(railsCount));
  const ph = Number(panelHeightM) || 0;
  if (ph > 0) {
    const clamp = CLAMP_ZONE_FRACTION * ph;
    const r = Math.max(1, Math.round(rows));
    if (n === 2 * r) {
      const pitch = r > 1 ? (slopeLengthM - ph) / (r - 1) : 0;
      const out: number[] = [];
      for (let k = 0; k < r; k++) {
        const centre = -slopeLengthM / 2 + ph / 2 + k * pitch;
        out.push(centre - (ph / 2 - clamp), centre + (ph / 2 - clamp));
      }
      return out;
    }
    if (n === 1) return [0];
    const lo = -slopeLengthM / 2 + clamp, hi = slopeLengthM / 2 - clamp;
    return Array.from({ length: n }, (_, k) => lo + (k * (hi - lo)) / (n - 1));
  }
  if (n === 1) return [0];
  const inset = Math.min(0.25, slopeLengthM / 4);
  const span = slopeLengthM - 2 * inset;
  return Array.from({ length: n }, (_, k) => -slopeLengthM / 2 + inset + (k * span) / (n - 1));
}

/** Support positions along the rail (structure-local x). `count` forces that many poles (evenly spread); otherwise spaced at no more than supportSpacingM, minimum two. */
export function supportColumns(widthM: number, supportSpacingM: number, count?: number | null): number[] {
  const usable = Math.max(0.1, widthM - 2 * SUPPORT_END_OFFSET_M);
  const forced = Math.round(Number(count) || 0);
  if (forced >= 1) {
    if (forced === 1) return [0];
    return Array.from({ length: forced }, (_, j) => -usable / 2 + (j * usable) / (forced - 1));
  }
  const spacing = Math.max(0.3, Number(supportSpacingM) || 2);
  const n = Math.max(2, Math.ceil(usable / spacing) + 1);
  return Array.from({ length: n }, (_, j) => -usable / 2 + (j * usable) / (n - 1));
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Canopies (solar shed, terrace canopy, carport) and wall mounts.
// A canopy is the standard tilted table raised on columns: columns at the canopy's own spacing on the front and rear lines (or on the
// rear line only for a cantilever), heavier main beams and rafters, bracing, and column / base plate / footing sizes taken from the
// pole sizing table by the panels each column carries. A wall mount is a vertical table held off a wall by brackets.
// ---------------------------------------------------------------------------------------------------------------------------------
export const isCanopyKind = (k?: string | null): boolean => k === 'shed' || k === 'terrace_canopy' || k === 'carport';
export const isWallKind = (input: Pick<RigInput, 'kind' | 'flush'>): boolean => input.kind === 'wall' && !input.flush;

export interface CanopyResolved { columnSpacingM: number; cantilever: boolean; clearanceM: number }
export const canopyOf = (input: Pick<RigInput, 'kind' | 'config'>): CanopyResolved => ({
  columnSpacingM: Number(input.config?.canopy?.columnSpacingM) || (input.kind === 'carport' ? 5 : 3),
  cantilever: !!input.config?.canopy?.cantilever,
  clearanceM: Number(input.config?.canopy?.clearanceM) || 2.1,
});
/** Gap between the wall and the back of the rail (m). */
export const wallStandoffOf = (input: Pick<RigInput, 'config'>): number => Number(input.config?.wall?.standoffM) || 0.1;

/**
 * Pole-style sizing for the columns of a canopy: pole / plate / footing come from the sizing table by the panels one column carries.
 * Uses panel counts only (about one module pitch per bay), so the 3D view, the BOM and the footing size agree without panel dimensions.
 */
export function canopyColumnSizing(input: RigInput): ResolvedPole {
  const c = canopyOf(input);
  const panelsPerBay = Math.max(1, Math.floor(c.columnSpacingM / 1.15));
  const lines = c.cantilever ? 1 : 2;
  const columns = lines * (Math.ceil(Math.max(1, input.panelsPerRow) / panelsPerBay) + 1);
  return resolvePole({ ...input, kind: 'multi_pole', config: { ...(input.config ?? {}), pole_count: Math.min(20, columns), pole_shape: 'rhs' } });
}
/** Column cross-section width (m) of a raised structure: an elevated one uses its column member, a canopy its sized pole unless the column was edited. */
export function columnWidthM(input: RigInput): number {
  if (isCanopyKind(input.kind) && !input.members?.column?.section) return canopyColumnSizing(input).poleMm / 1000;
  return memberOf(input.members, 'column').widthM;
}

/** Pole columns for one rail line: rail 0 is the bottom (low/front) line, the last rail is the top (high/back) line, middle rails stay automatic. */
export function railSupportColumns(input: RigInput, widthM: number, railIndex: number): number[] {
  const n = effectiveRailsCount(input);
  const manual = railIndex === 0 ? input.bottomPoles : railIndex === n - 1 ? input.topPoles : null;
  return supportColumns(widthM, isCanopyKind(input.kind) ? canopyOf(input).columnSpacingM : input.supportSpacingM, manual);
}

/** Longest unsupported run along the slope between two leg lines; rails between leg lines are carried by the up-slope members, not by extra legs. */
export const MAX_LEG_SPAN_M = 3.5;

/** Indexes (into the rail offsets) of the rail lines that stand on legs: always the lowest and highest, plus enough in between that no run exceeds MAX_LEG_SPAN_M — unless `frontRearOnly` (the user fixed both the bottom and top pole counts, so legs stand on those two lines only). */
export function legRailIndexes(offsets: number[], frontRearOnly = false): number[] {
  const n = offsets.length;
  if (n <= 2) return offsets.map((_, i) => i);
  if (frontRearOnly) return [0, n - 1];
  const first = offsets[0], last = offsets[n - 1];
  const segs = Math.max(1, Math.ceil((last - first) / MAX_LEG_SPAN_M - 1e-9));
  const chosen = new Set<number>([0, n - 1]);
  for (let k = 1; k < segs; k++) {
    const target = first + ((last - first) * k) / segs;
    let best = -1;
    offsets.forEach((o, i) => {
      if (chosen.has(i)) return;
      if (best < 0 || Math.abs(o - target) < Math.abs(offsets[best] - target)) best = i;
    });
    if (best >= 0) chosen.add(best);
  }
  return Array.from(chosen).sort((a, b) => a - b);
}

/** The rail lines that stand on supports: a cantilever canopy has columns on its rear (high) line only. */
export function legLinesOf(input: RigInput, offsets: number[]): number[] {
  if (isCanopyKind(input.kind) && canopyOf(input).cantilever) return [offsets.length - 1];
  return legRailIndexes(offsets, frontRearOnly(input));
}

/** Both end pole counts set by hand = the user wants legs on the front and rear lines only. */
export const frontRearOnly = (input: Pick<RigInput, 'bottomPoles' | 'topPoles'>): boolean => Number(input.bottomPoles) > 0 && Number(input.topPoles) > 0;

// ---------------------------------------------------------------------------------------------------------------------------------
// Pole structures (single pole / multi pole). Load path: panel -> rail -> rafter -> [head beam] -> head plate -> POLE -> base plate -> footing.
// One rafter runs up the slope over each pole; with two or more poles a head beam across the table ties the poles and carries the rafters.
// Pole / plate / footing sizes come from a sizing table keyed by the panels each pole carries. The built-in table is a PROVISIONAL set of
// typical Indian values (not engineered for a site's wind, soil or height); a fabricator's approved table replaces it without changing
// the geometry (POLE_SIZING_FABRICATOR), and any value can be overridden per structure (dims_mode 'custom').
// ---------------------------------------------------------------------------------------------------------------------------------
export const isPoleKind = (k?: string | null): boolean => k === 'single_pole' || k === 'multi_pole';

/** Number of poles: the stored count, else 1 for a single-pole structure and 2 for a multi-pole one. */
export const poleCountOf = (input: Pick<RigInput, 'kind' | 'config'>): number => {
  const n = Math.round(Number(input.config?.pole_count));
  return Number.isFinite(n) && n >= 1 ? Math.min(20, n) : input.kind === 'single_pole' ? 1 : 2;
};
/** Pole positions across the table: each pole stands under the middle of an equal strip of the table width, so every pole carries the same load. */
export const poleColumns = (input: Pick<RigInput, 'kind' | 'config'>, widthM: number): number[] => {
  const n = poleCountOf(input);
  return Array.from({ length: n }, (_, i) => -widthM / 2 + (widthM * (i + 0.5)) / n);
};

export interface PoleSizingRow {
  label: string;
  /** Largest number of panels one pole of this size carries. */
  maxPanels: number;
  poleMm: number;
  wallMm: number;
  plateMm: number;
  plateThicknessMm: number;
  footLenMm: number;
  footWidMm: number;
  footDepthMm: number;
  /** Typical pole height range (m) - informational. */
  heightRangeM: [number, number];
}
export const POLE_SIZING_DEFAULT: PoleSizingRow[] = [
  { label: '3 kW class', maxPanels: 6, poleMm: 100, wallMm: 4, plateMm: 250, plateThicknessMm: 12, footLenMm: 450, footWidMm: 450, footDepthMm: 600, heightRangeM: [1.8, 2.2] },
  { label: '5 kW class', maxPanels: 10, poleMm: 125, wallMm: 5, plateMm: 300, plateThicknessMm: 16, footLenMm: 500, footWidMm: 500, footDepthMm: 750, heightRangeM: [1.8, 2.5] },
  { label: '6 kW class', maxPanels: 11, poleMm: 125, wallMm: 5, plateMm: 300, plateThicknessMm: 16, footLenMm: 600, footWidMm: 600, footDepthMm: 750, heightRangeM: [2.0, 2.5] },
  { label: '10 kW class', maxPanels: 19, poleMm: 150, wallMm: 6, plateMm: 350, plateThicknessMm: 20, footLenMm: 750, footWidMm: 750, footDepthMm: 900, heightRangeM: [2.0, 3.0] },
];
/** A fabricator's approved single-pole table (same row shape). Null until their drawings are loaded; 'fabricator' mode then falls back to the defaults. */
export const POLE_SIZING_FABRICATOR: PoleSizingRow[] | null = null;

export interface ResolvedPole {
  rowLabel: string;
  dimsMode: 'default' | 'fabricator' | 'custom';
  shape: 'rhs' | 'pipe';
  poleMm: number;
  wallMm: number;
  plateMm: number;
  plateThicknessMm: number;
  footLenM: number;
  footWidM: number;
  footDepthM: number;
  kgPerM: number;
  heightRangeM: [number, number];
  panelsPerPole: number;
  /** One pole carries more panels than the largest row of the table: add poles or get the pole engineered. */
  beyondTable: boolean;
  /** 'fabricator' was requested but no fabricator table is loaded. */
  fabricatorMissing: boolean;
}

export function resolvePole(input: RigInput): ResolvedPole {
  const panels = Math.max(1, Math.round(Number(input.rows) || 1)) * Math.max(1, Math.round(Number(input.panelsPerRow) || 1));
  const perPole = Math.ceil(panels / poleCountOf(input));
  const requested = input.config?.dims_mode ?? 'default';
  const fabricatorMissing = requested === 'fabricator' && !POLE_SIZING_FABRICATOR;
  const table = requested === 'fabricator' && POLE_SIZING_FABRICATOR ? POLE_SIZING_FABRICATOR : POLE_SIZING_DEFAULT;
  const row = table.find((r) => perPole <= r.maxPanels) ?? table[table.length - 1];
  const c = requested === 'custom' ? input.config ?? {} : {};
  const poleMm = c.pole_section_mm ?? row.poleMm, wallMm = c.pole_wall_mm ?? row.wallMm;
  const shape = input.config?.pole_shape === 'pipe' ? 'pipe' : 'rhs';
  const kgPerM = shape === 'pipe' ? (Math.PI * (poleMm - wallMm) * wallMm * 7.85) / 1000 : (2 * wallMm * (2 * poleMm - 2 * wallMm) * 7.85) / 1000;
  return {
    rowLabel: row.label,
    dimsMode: fabricatorMissing ? 'default' : (requested as ResolvedPole['dimsMode']),
    shape,
    poleMm,
    wallMm,
    plateMm: c.base_plate_mm ?? row.plateMm,
    plateThicknessMm: c.base_plate_thickness_mm ?? row.plateThicknessMm,
    footLenM: (c.footing_len_mm ?? row.footLenMm) / 1000,
    footWidM: (c.footing_wid_mm ?? row.footWidMm) / 1000,
    footDepthM: (c.footing_depth_mm ?? row.footDepthMm) / 1000,
    kgPerM: Number(kgPerM.toFixed(2)),
    heightRangeM: row.heightRangeM,
    panelsPerPole: perPole,
    beyondTable: perPole > table[table.length - 1].maxPanels,
    fabricatorMissing,
  };
}
export const poleLabel = (p: ResolvedPole): string => (p.shape === 'pipe' ? `Pipe ${p.poleMm} NB x ${p.wallMm} mm` : `SHS ${p.poleMm}x${p.poleMm}x${p.wallMm} mm`);

/**
 * Footing (x, height, z) the supports stand on: the pole structure's RCC footing from its sizing, otherwise the support type's own footing.
 */
export function foundationSize(input: RigInput, type: SupportType): [number, number, number] {
  if (isWallKind(input)) return [0.1, 0.05, 0.1];
  if ((isPoleKind(input.kind) || isCanopyKind(input.kind)) && !input.flush) {
    const p = isCanopyKind(input.kind) ? canopyColumnSizing(input) : resolvePole(input);
    return [p.footLenM, p.footDepthM, p.footWidM];
  }
  return FOUNDATION_DIMS[type].size;
}
export function foundationLabel(input: RigInput, type: SupportType): string {
  if (isWallKind(input)) return 'Wall fixing (anchor fasteners)';
  if ((isPoleKind(input.kind) || isCanopyKind(input.kind)) && !input.flush) {
    const p = isCanopyKind(input.kind) ? canopyColumnSizing(input) : resolvePole(input);
    return `RCC footing (${Math.round(p.footLenM * 1000)}x${Math.round(p.footWidM * 1000)}x${Math.round(p.footDepthM * 1000)} mm)`;
  }
  return FOUNDATION_DIMS[type].label;
}

export interface SupportPoint {
  railIndex: number;
  colIndex: number;
  /** Structure-local plan position. */
  x: number;
  y: number;
  /** Height of the underside of the frame member (purlin; rail on a flush mount) this leg carries. */
  topY: number;
  /** Height of the leg's base above the table-centre datum: 0 on a flat slab; on a pitched roof the surface rises up-slope, so the foot rises with it. */
  baseY: number;
}

/** Depth of the underside of what the supports carry, below the panel plane: rail + rafter (+ head beam when several poles share one). */
export const poleUndersideD = (input: RigInput): number =>
  railDropM(input.members) + memberOf(input.members, 'rafter').depthM + (poleCountOf(input) >= 2 ? memberOf(input.members, 'purlin').depthM : 0);

export function supportPoints(input: RigInput, panelWidthM: number, panelHeightM: number): SupportPoint[] {
  if (isEastWest(input)) {
    return subRigs(input, panelWidthM, panelHeightM).flatMap((sr) =>
      supportPoints(sr.input, panelWidthM, panelHeightM).map((p) => ({ ...p, ...subToParent(sr, p.x, p.y), railIndex: p.railIndex + (sr.id === 'B' ? 1000 : 0) }))
    );
  }
  const d = tableDims(input, panelWidthM, panelHeightM);
  const out: SupportPoint[] = [];
  if (isWallKind(input)) {
    // Wall brackets: one at every rail x column, from the back of the rail to the wall behind it. The panel plane is vertical (tilt 90).
    const offsetsW = railSlopeOffsets(d.slopeLengthM, effectiveRailsCount(input), panelHeightM, input.rows);
    const standoff = wallStandoffOf(input), dRail = railDropM(input.members);
    offsetsW.forEach((sOff, k) => {
      railSupportColumns(input, d.widthM, k).forEach((x, j) => {
        const z = d.pivotY + sOff; // rail height on a vertical table
        out.push({ railIndex: k, colIndex: j, x, y: -(dRail + standoff / 2), topY: z + 0.025, baseY: z - 0.025 });
      });
    });
    return out;
  }
  if (isPoleKind(input.kind) && !input.flush) {
    // Poles stand under the table centre line (slope coordinate 0); each carries the underside of its rafter / the head beam.
    const dU = poleUndersideD(input);
    return poleColumns(input, d.widthM).map((x, j) => ({ railIndex: 0, colIndex: j, x, y: -dU * d.sinA, topY: d.pivotY - dU * d.cosA, baseY: 0 }));
  }
  const offsets = railSlopeOffsets(d.slopeLengthM, effectiveRailsCount(input), panelHeightM, input.rows);
  const legLines = new Set(legLinesOf(input, offsets));
  offsets.forEach((s, k) => {
    if (!legLines.has(k)) return;
    railSupportColumns(input, d.widthM, k).forEach((x, j) => {
      // Non-flush: the leg carries the underside of the purlin, `dU` below the tilted plane, measured along the plane normal (down by dU*cosA, back by dU*sinA).
      const dU = frameUndersideD(input.flush, input.members, input.noFrame);
      out.push(input.flush
        ? { railIndex: k, colIndex: j, x, y: -s * d.cosA, topY: d.pivotY + s * d.sinA - railDropM(input.members), baseY: s * d.sinA }
        : { railIndex: k, colIndex: j, x, y: -s * d.cosA - dU * d.sinA, topY: d.pivotY + s * d.sinA - dU * d.cosA, baseY: 0 });
    });
  });
  return out;
}

export function supportPointCount(input: RigInput, panelWidthM: number, panelHeightM: number): number {
  if (isEastWest(input)) return subRigs(input, panelWidthM, panelHeightM).reduce((n, sr) => n + supportPointCount(sr.input, panelWidthM, panelHeightM), 0);
  if (isPoleKind(input.kind) && !input.flush) return poleCountOf(input);
  if (isWallKind(input)) return supportPoints(input, panelWidthM, panelHeightM).length;
  const d = tableDims(input, panelWidthM, panelHeightM);
  let total = 0;
  const legLines = legLinesOf(input, railSlopeOffsets(d.slopeLengthM, effectiveRailsCount(input), panelHeightM, input.rows));
  for (const k of legLines) total += railSupportColumns(input, d.widthM, k).length;
  return total;
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Frame members (rafters, purlins) and the connections between every part of a tilted table.
//
// Stack under the panel plane, top to bottom:  panel -> rail -> RAFTER -> PURLIN -> leg -> base plate -> foundation.
//   * Rails (clamp zones) run across the table; a rail is carried by every rafter it crosses (so rails between the leg lines are supported).
//   * Rafters run UP THE SLOPE, one at each support column, from the lowest to the highest leg line (+ overhang each end).
//   * Purlins run ACROSS the table at each leg line, tying the leg tops and carrying the rafters.
//   * Legs stand under the purlins; each leg is welded to a base plate that is anchored to its foundation.
// Section sizes, overhangs and fastener counts below are assumptions (typical GI RHS), kept in one place so they can be made editable;
// a final member schedule needs a structural engineer's sign-off.
// ---------------------------------------------------------------------------------------------------------------------------------

// ---------------------------------------------------------------------------------------------------------------------------------
// Editable member sections. A structure may override the section (and end overhang) of its rails, rafters and purlins; everything
// that depends on them (frame depth, leg heights, 3D, BOM weights, connections) reads them through memberOf().
// ---------------------------------------------------------------------------------------------------------------------------------
export type MemberKind = 'rail' | 'rafter' | 'purlin' | 'column' | 'brace';
export interface SectionDef {
  id: string;
  label: string;
  /** Across the member (m) and its height (m) in the stack. */
  widthM: number;
  depthM: number;
  wallM: number;
  material: 'aluminium' | 'GI steel';
  kgPerM: number;
}
const section = (id: string, label: string, wMm: number, dMm: number, tMm: number, material: SectionDef['material'], angle = false): SectionDef => ({
  id, label, widthM: wMm / 1000, depthM: dMm / 1000, wallM: tMm / 1000, material,
  // hollow rectangular section: area = 2t(w + d - 2t) mm2; equal angle: area = t(w + d - t) mm2
  kgPerM: Number((((angle ? tMm * (wMm + dMm - tMm) : 2 * tMm * (wMm + dMm - 2 * tMm)) * (material === 'aluminium' ? 2.7 : 7.85)) / 1000).toFixed(3)),
});
/** Sections offered per member kind (typical Indian GI RHS / aluminium rail profiles). The first listed default is the one used when nothing is edited. */
export const SECTION_OPTIONS: Record<MemberKind, SectionDef[]> = {
  rail: [
    section('al_40x40x2', 'Aluminium rail 40x40x2 mm', 40, 40, 2, 'aluminium'),
    section('al_50x50x2', 'Aluminium rail 50x50x2 mm', 50, 50, 2, 'aluminium'),
    section('al_40x60x2', 'Aluminium rail 40x60x2 mm', 40, 60, 2, 'aluminium'),
    section('al_40x80x2', 'Aluminium rail 40x80x2 mm', 40, 80, 2, 'aluminium'),
    section('gi_40x40x2', 'GI rail RHS 40x40x2 mm', 40, 40, 2, 'GI steel'),
  ],
  rafter: [
    section('rhs_40x40x2', 'RHS 40x40x2 mm GI', 40, 40, 2, 'GI steel'),
    section('rhs_50x30x2', 'RHS 50x30x2 mm GI', 30, 50, 2, 'GI steel'),
    section('rhs_60x40x2', 'RHS 60x40x2 mm GI', 40, 60, 2, 'GI steel'),
    section('rhs_80x40x2', 'RHS 80x40x2 mm GI', 40, 80, 2, 'GI steel'),
    section('rhs_100x50x3', 'RHS 100x50x3 mm GI', 50, 100, 3, 'GI steel'),
  ],
  purlin: [
    section('rhs_40x40x2', 'RHS 40x40x2 mm GI', 40, 40, 2, 'GI steel'),
    section('rhs_50x30x2', 'RHS 50x30x2 mm GI', 30, 50, 2, 'GI steel'),
    section('rhs_60x40x2', 'RHS 60x40x2 mm GI', 40, 60, 2, 'GI steel'),
    section('rhs_80x40x2', 'RHS 80x40x2 mm GI', 40, 80, 2, 'GI steel'),
    section('rhs_100x50x3', 'RHS 100x50x3 mm GI', 50, 100, 3, 'GI steel'),
  ],
  column: [
    section('shs_50x50x3', 'SHS 50x50x3 mm GI', 50, 50, 3, 'GI steel'),
    section('shs_60x60x3', 'SHS 60x60x3 mm GI', 60, 60, 3, 'GI steel'),
    section('shs_80x80x4', 'SHS 80x80x4 mm GI', 80, 80, 4, 'GI steel'),
    section('shs_100x100x4', 'SHS 100x100x4 mm GI', 100, 100, 4, 'GI steel'),
  ],
  brace: [
    section('angle_40x40x4', 'Angle 40x40x4 mm GI', 40, 40, 4, 'GI steel', true),
    section('angle_50x50x5', 'Angle 50x50x5 mm GI', 50, 50, 5, 'GI steel', true),
    section('rhs_40x40x2', 'RHS 40x40x2 mm GI', 40, 40, 2, 'GI steel'),
    section('rhs_50x30x2', 'RHS 50x30x2 mm GI', 30, 50, 2, 'GI steel'),
  ],
};
export const DEFAULT_SECTION_ID: Record<MemberKind, string> = { rail: 'al_50x50x2', rafter: 'rhs_50x30x2', purlin: 'rhs_50x30x2', column: 'shs_60x60x3', brace: 'angle_40x40x4' };
/** How far each member sticks out past its last crossing / the table edge (per end, m). */
export const DEFAULT_OVERHANG_M: Record<MemberKind, number> = { rail: 0.05, rafter: 0.1, purlin: 0.1, column: 0, brace: 0 };
export const MAX_OVERHANG_M = 0.5;

export interface MemberChoice { section?: string | null; overhang_m?: number | null }
export type MembersSpec = Partial<Record<MemberKind, MemberChoice | null>>;
export interface ResolvedMember extends SectionDef { overhangM: number; edited: boolean }

export function memberOf(members: MembersSpec | null | undefined, kind: MemberKind): ResolvedMember {
  const choice = members?.[kind] ?? null;
  const def = SECTION_OPTIONS[kind].find((s) => s.id === choice?.section) ?? SECTION_OPTIONS[kind].find((s) => s.id === DEFAULT_SECTION_ID[kind])!;
  const ov = Number(choice?.overhang_m);
  const overhangM = choice?.overhang_m != null && Number.isFinite(ov) ? Math.min(MAX_OVERHANG_M, Math.max(0, ov)) : DEFAULT_OVERHANG_M[kind];
  return { ...def, overhangM, edited: def.id !== DEFAULT_SECTION_ID[kind] || overhangM !== DEFAULT_OVERHANG_M[kind] };
}

/** Cleans user input into a stored value: unknown sections / non-numbers are dropped, overhang is clamped; null when nothing is left to store. */
export function normalizeMembers(v: unknown): MembersSpec | null {
  if (!v || typeof v !== 'object') return null;
  const out: MembersSpec = {};
  for (const kind of ['rail', 'rafter', 'purlin', 'column', 'brace'] as MemberKind[]) {
    const raw = (v as any)[kind];
    if (!raw || typeof raw !== 'object') continue;
    const choice: MemberChoice = {};
    if (SECTION_OPTIONS[kind].some((s) => s.id === raw.section)) choice.section = raw.section;
    if (raw.overhang_m !== null && raw.overhang_m !== undefined && raw.overhang_m !== '' && Number.isFinite(Number(raw.overhang_m))) choice.overhang_m = Math.min(MAX_OVERHANG_M, Math.max(0, Number(raw.overhang_m)));
    if (choice.section !== undefined || choice.overhang_m !== undefined) out[kind] = choice;
  }
  return Object.keys(out).length ? out : null;
}

/** Depth from the panel plane's centre line to the underside of the rail (grows/shrinks with the rail's height). */
export const railDropM = (members?: MembersSpec | null): number => RAIL_DROP_M + (memberOf(members, 'rail').depthM - RAIL_SECTION_M);

export const FRAME_SECTIONS = {
  rafter: { label: 'RHS 50x30x2 mm GI', depthM: 0.05, widthM: 0.03 },
  purlin: { label: 'RHS 50x30x2 mm GI', depthM: 0.05, widthM: 0.03 },
} as const;
export const RAFTER_OVERHANG_M = 0.1;
export const PURLIN_OVERHANG_M = 0.1;
export const BASE_PLATE = { sizeM: 0.15, thicknessM: 0.006 } as const;
/** Fasteners per connection (assumed): rail bracket bolt, rafter-purlin bolts, purlin-leg bolts, anchor bolts per base plate. */
export const FASTENERS = { railToRafter: 1, rafterToPurlin: 2, purlinToLeg: 2, anchorsPerPlate: 4 } as const;
/** Shortest leg that still reads as a leg; below it the front clearance is too low for the frame. */
export const MIN_LEG_M = 0.05;

/** Depth of the underside of the lowest frame member below the panel plane (along the plane normal): panel + rail + rafter + purlin. */
export const frameUndersideD = (flush?: boolean, members?: MembersSpec | null, noFrame?: boolean): number =>
  flush || noFrame ? railDropM(members) : railDropM(members) + memberOf(members, 'rafter').depthM + memberOf(members, 'purlin').depthM;

export type FrameMemberType = 'rail' | 'rafter' | 'purlin';
export interface FrameMember {
  id: string;
  type: FrameMemberType;
  section: string;
  /** Across-table coordinates (structure-local x), slope coordinates (0 = table centre, + = high edge) and depth of the member's centre line below the panel plane. */
  x0: number; x1: number; s0: number; s1: number; d: number;
  lengthM: number;
}
export type BraceType = 'knee' | 'cross' | 'tie';
export interface FrameBrace {
  id: string;
  type: BraceType;
  section: string;
  a: { x: number; y: number; z: number };
  b: { x: number; y: number; z: number };
  lengthM: number;
}
export type ConnectionType = 'bracket-bolt' | 'bolt' | 'weld' | 'anchor' | 'bear-on';
export interface FrameConnection {
  id: string;
  a: string;
  b: string;
  type: ConnectionType;
  /** Position in plane coordinates (x across, s along the slope, d below the plane). */
  x: number; s: number; d: number;
  fastener: string | null;
  fastenerQty: number;
}
export interface FrameModel {
  members: FrameMember[];
  connections: FrameConnection[];
  legCount: number;
  basePlateCount: number;
  /** Total fastener counts by name. */
  hardware: Record<string, number>;
  /** Shortest leg / pole height (m) and the extra front clearance (m) the frame would need to keep every one at least MIN_LEG_M tall. */
  minLegM: number;
  extraClearanceNeededM: number;
  /** What carries the frame: legs (raised tables) or poles. One entry per support point. */
  supports: { kind: 'leg' | 'pole' | 'column' | 'bracket'; label: string; count: number; lengthsM: number[]; kgPerM: number };
  /** What the supports stand on. */
  foundation: { label: string; count: number; size: [number, number, number] };
  basePlate: { sizeM: number; thicknessM: number };
  /** Diagonal / horizontal bracing between the supports, in structure-local coordinates (x across, y plan, z up from the roof). */
  braces: FrameBrace[];
  /** Other bought-out / fabricated parts (head plates, gusset plates, braces ...), counted from the modelled connections. */
  extras: Array<{ name: string; qty: number; spec: string; unit?: string }>;
  /** Plain-language checks the designer should see (unsupported sizes, low clearance, long rail spans ...). */
  warnings: string[];
}

/** Which bracing a structure carries: its config over the kind's default (an elevated structure is braced all round unless switched off). */
export function bracingOf(input: Pick<RigInput, 'kind' | 'config'>): { knee: boolean; cross: boolean; tie: boolean } {
  const dflt = input.kind === 'elevated';
  const b = input.config?.bracing ?? {};
  return { knee: b.knee ?? dflt, cross: b.cross ?? dflt, tie: b.tie ?? dflt };
}

const BRACE_END_MARGIN_M = 0.1;
const KNEE_MAX_M = 0.5;

/**
 * Bracing between the supports (legs, columns or poles), all in structure-local coordinates:
 *  - cross: two diagonals across every bay between neighbouring supports of a line (x-z plane)
 *  - knee : one short diagonal from each support up to the member it carries - along the line for legs / columns,
 *           along the slope (front and rear) for poles, which carry a rafter that runs up the slope
 *  - tie  : a horizontal beam from each front support to the matching rear support at about half height
 * Only supports tall enough to need it are braced (a short leg is stiff on its own).
 */
export function buildBraces(input: RigInput, points: SupportPoint[], footTopZ: (p: SupportPoint) => number, tiltDeg: number, sectionLabel: string): FrameBrace[] {
  const want = bracingOf(input);
  if (!(want.knee || want.cross || want.tie) || points.length === 0) return [];
  const out: FrameBrace[] = [];
  const counters = { knee: 0, cross: 0, tie: 0 };
  const prefix: Record<BraceType, string> = { knee: 'KB', cross: 'XB', tie: 'TB' };
  const add = (type: BraceType, a: FrameBrace['a'], b: FrameBrace['b']) => {
    out.push({ id: `${prefix[type]}${++counters[type]}`, type, section: sectionLabel, a, b, lengthM: Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) });
  };
  const heightOf = (p: SupportPoint) => p.topY - footTopZ(p);
  const lines = new Map<number, SupportPoint[]>();
  for (const p of points) lines.set(p.railIndex, [...(lines.get(p.railIndex) ?? []), p]);
  const ordered = Array.from(lines.values()).map((l) => l.sort((a, b) => a.x - b.x)).sort((a, b) => b[0].y - a[0].y); // front (+y) first
  const tanA = Math.tan((tiltDeg * Math.PI) / 180);
  const poles = isPoleKind(input.kind) && !input.flush;

  for (const line of ordered) {
    if (want.cross) {
      for (let i = 0; i + 1 < line.length; i++) {
        const p = line[i], q = line[i + 1];
        if (q.x - p.x < 0.5 || Math.min(heightOf(p), heightOf(q)) < 0.8) continue;
        add('cross', { x: p.x, y: p.y, z: footTopZ(p) + BRACE_END_MARGIN_M }, { x: q.x, y: q.y, z: q.topY - BRACE_END_MARGIN_M });
        add('cross', { x: q.x, y: q.y, z: footTopZ(q) + BRACE_END_MARGIN_M }, { x: p.x, y: p.y, z: p.topY - BRACE_END_MARGIN_M });
      }
    }
    if (want.knee) {
      const cx = line.reduce((s, p) => s + p.x, 0) / line.length;
      for (const p of line) {
        const h = heightOf(p);
        if (h < 0.6) continue;
        const k = Math.min(KNEE_MAX_M, 0.4 * h);
        if (poles) {
          // along the slope: toward the front (+y, lower rafter) and the rear (-y, higher rafter)
          for (const dir of [1, -1]) add('knee', { x: p.x, y: p.y, z: p.topY - k }, { x: p.x, y: p.y + dir * k, z: p.topY - 0.03 - dir * k * tanA });
        } else {
          const dir = p.x <= cx ? 1 : -1; // toward the middle of the line
          add('knee', { x: p.x, y: p.y, z: p.topY - k }, { x: p.x + dir * k, y: p.y, z: p.topY - 0.03 });
        }
      }
    }
  }
  if (want.tie && ordered.length >= 2) {
    const front = ordered[0], rear = ordered[ordered.length - 1];
    for (const f of front) {
      const r = rear.reduce((best, c) => (Math.abs(c.x - f.x) < Math.abs(best.x - f.x) ? c : best), rear[0]);
      const z = Math.min(footTopZ(f) + 0.5 * heightOf(f), footTopZ(r) + 0.5 * heightOf(r));
      if (Math.min(heightOf(f), heightOf(r)) < 0.8) continue;
      add('tie', { x: f.x, y: f.y, z }, { x: r.x, y: r.y, z });
    }
  }
  return out;
}

export function buildFrame(input: RigInput, panelWidthM: number, panelHeightM: number, supportType?: unknown): FrameModel | null {
  if (input.flush) return null;
  if (isPoleKind(input.kind)) return buildPoleFrame(input, panelWidthM, panelHeightM, supportType);
  if (isEastWest(input)) return buildEastWestFrame(input, panelWidthM, panelHeightM, supportType);
  if (isWallKind(input)) return buildWallFrame(input, panelWidthM, panelHeightM);
  const d = tableDims(input, panelWidthM, panelHeightM);
  const offsets = railSlopeOffsets(d.slopeLengthM, effectiveRailsCount(input), panelHeightM, input.rows);
  const legIdx = legLinesOf(input, offsets);
  const colsByLine = legIdx.map((k) => railSupportColumns(input, d.widthM, k));
  const members: FrameMember[] = [];
  const connections: FrameConnection[] = [];
  const hardware: Record<string, number> = {};
  const addHw = (name: string | null, qty: number) => { if (name && qty) hardware[name] = (hardware[name] || 0) + qty; };
  let cn = 0;
  const connect = (a: string, b: string, type: ConnectionType, x: number, s: number, dd: number, fastener: string | null, qty: number) => {
    connections.push({ id: `C${++cn}`, a, b, type, x, s, d: dd, fastener, fastenerQty: qty });
    addHw(fastener, qty);
  };

  const mRail = memberOf(input.members, 'rail'), mRaf = memberOf(input.members, 'rafter'), mPur = memberOf(input.members, 'purlin');
  const drop = railDropM(input.members);
  const railD = -(drop - mRail.depthM / 2);
  const rafD = -(drop + mRaf.depthM / 2);
  const purD = -(drop + mRaf.depthM + mPur.depthM / 2);
  const railLen = d.widthM + 2 * mRail.overhangM;
  offsets.forEach((s, k) => members.push({ id: `R${k + 1}`, type: 'rail', section: mRail.label, x0: -railLen / 2, x1: railLen / 2, s0: s, s1: s, d: railD, lengthM: railLen }));

  // Rafters sit at the columns of the leg line that has the most of them (ties: the front line); a line with fewer legs is bridged by its purlin.
  let rafterCols = colsByLine[0];
  colsByLine.forEach((c) => { if (c.length > rafterCols.length) rafterCols = c; });
  // A cantilever canopy has one support line: its rafters run the whole slope out over the front instead of stopping at the supports.
  const cantilevered = isCanopyKind(input.kind) && canopyOf(input).cantilever;
  const sLo = (cantilevered ? Math.min(...offsets) : offsets[legIdx[0]]) - mRaf.overhangM, sHi = (cantilevered ? Math.max(...offsets) : offsets[legIdx[legIdx.length - 1]]) + mRaf.overhangM;
  if (!input.noFrame) rafterCols.forEach((x, i) => members.push({ id: `RF${i + 1}`, type: 'rafter', section: mRaf.label, x0: x, x1: x, s0: sLo, s1: sHi, d: rafD, lengthM: sHi - sLo }));

  if (!input.noFrame) legIdx.forEach((k, li) => {
    const xs = [...rafterCols, ...colsByLine[li]];
    const x0 = Math.min(...xs) - mPur.overhangM, x1 = Math.max(...xs) + mPur.overhangM;
    members.push({ id: `PU${li + 1}`, type: 'purlin', section: mPur.label, x0, x1, s0: offsets[k], s1: offsets[k], d: purD, lengthM: x1 - x0 });
  });

  // connections: rail <-> rafter (every crossing), rafter <-> purlin (every crossing), purlin <-> leg, leg <-> base plate, plate <-> foundation
  const rails = members.filter((m) => m.type === 'rail'), rafters = members.filter((m) => m.type === 'rafter'), purlins = members.filter((m) => m.type === 'purlin');
  for (const r of rails) for (const f of rafters) connect(r.id, f.id, 'bracket-bolt', f.x0, r.s0, railD - mRail.depthM / 2, 'M8 bolt set', FASTENERS.railToRafter);
  for (const p of purlins) for (const f of rafters) connect(f.id, p.id, 'bolt', f.x0, p.s0, rafD - mRaf.depthM / 2, 'M10 bolt set', FASTENERS.rafterToPurlin);
  const type = normalizeSupportType(supportType);
  let legCount = 0;
  legIdx.forEach((k, li) => {
    colsByLine[li].forEach((x, j) => {
      const leg = `L${li + 1}.${j + 1}`, plate = `BP${li + 1}.${j + 1}`;
      legCount++;
      if (input.noFrame) connect(`R${k + 1}`, leg, 'bracket-bolt', x, offsets[k], railD - mRail.depthM / 2, 'M8 bolt set', FASTENERS.railToRafter);
      else connect(purlins[li].id, leg, 'bolt', x, offsets[k], purD - mPur.depthM / 2, 'M10 bolt set', FASTENERS.purlinToLeg);
      connect(leg, plate, 'weld', x, offsets[k], -frameUndersideD(false, input.members, input.noFrame), null, 0);
      connect(plate, `FD${li + 1}.${j + 1}`, type === 'ballasted' ? 'bear-on' : 'anchor', x, offsets[k], -frameUndersideD(false, input.members, input.noFrame), type === 'ballasted' ? null : 'Anchor bolt', type === 'ballasted' ? 0 : FASTENERS.anchorsPerPlate);
    });
  });

  // shortest leg: leg top is the purlin underside; the foot stands on the foundation
  // a canopy's columns stand on their own (larger) footing and base plate, from the column sizing
  const sizing = isCanopyKind(input.kind) ? canopyColumnSizing(input) : null;
  const fh = sizing ? sizing.footDepthM : FOUNDATION_DIMS[type].size[1];
  const plateT = sizing ? sizing.plateThicknessMm / 1000 : BASE_PLATE.thicknessM;
  let minLeg = Infinity;
  for (const p of supportPoints(input, panelWidthM, panelHeightM)) minLeg = Math.min(minLeg, p.topY - p.baseY - fh - plateT);
  if (!isFinite(minLeg)) minLeg = 0;
  const points = supportPoints(input, panelWidthM, panelHeightM);
  const legLens = points.map((p) => Math.max(0, p.topY - p.baseY - fh - plateT));
  const canopy = isCanopyKind(input.kind);
  const asColumns = input.kind === 'elevated' || canopy;
  const canopyPole = canopy ? canopyColumnSizing(input) : null;
  const colSec = memberOf(input.members, 'column');
  const columnLabel = canopyPole && !input.members?.column?.section ? `SHS ${canopyPole.poleMm}x${canopyPole.poleMm}x${canopyPole.wallMm} mm GI` : colSec.label;
  const columnKg = canopyPole && !input.members?.column?.section ? canopyPole.kgPerM : colSec.kgPerM;
  const braces = buildBraces(input, points, (p) => p.baseY + fh + plateT, input.tiltDeg, memberOf(input.members, 'brace').label);
  addHw('M10 bolt set', braces.length * 4);
  const warnings: string[] = [];
  if (legLens.length && Math.max(...legLens) > 1.5 && braces.length === 0) warnings.push(`Legs up to ${Math.max(...legLens).toFixed(1)} m tall have no bracing - switch on knee and cross bracing (and tie beams) for a tall structure.`);
  const extraClearanceNeededM = Math.max(0, MIN_LEG_M - minLeg);
  if (extraClearanceNeededM > 0) warnings.push(`Front clearance is too low for the ${input.noFrame ? 'rail' : 'rafter/purlin'} frame - raise the structure height by about ${Math.ceil(extraClearanceNeededM * 100)} cm so every leg stays at least ${MIN_LEG_M * 100} cm tall.`);
  return {
    members, connections, legCount, basePlateCount: legCount, hardware, minLegM: minLeg, extraClearanceNeededM,
    supports: asColumns
      ? { kind: 'column', label: `Columns - ${columnLabel}`, count: legCount, lengthsM: legLens, kgPerM: columnKg }
      : { kind: 'leg', label: 'Support Legs', count: legCount, lengthsM: legLens, kgPerM: Number(((2 * 2 * (LEG_SECTION_M * 1000 * 2 - 4) * 7.85) / 1000).toFixed(2)) },
    braces,
    foundation: canopyPole
      ? { label: foundationLabel(input, type), count: legCount, size: foundationSize(input, type) }
      : { label: FOUNDATION_DIMS[type].label, count: legCount, size: FOUNDATION_DIMS[type].size },
    basePlate: canopyPole ? { sizeM: canopyPole.plateMm / 1000, thicknessM: canopyPole.plateThicknessMm / 1000 } : { sizeM: BASE_PLATE.sizeM, thicknessM: BASE_PLATE.thicknessM },
    extras: [...groundExtras(input, type, legCount, warnings), ...adjustableExtras(input, colsByLine[0]?.length ?? 0, legCount, warnings), ...canopyChecks(input, minLeg, warnings)],
    warnings,
  };
}

/** Hinge and slotted-bracket parts of an adjustable-tilt structure (front supports hinge, rear supports carry the slotted adjuster), and its range check. */
function adjustableExtras(input: RigInput, frontCount: number, legCount: number, warnings: string[]): FrameModel['extras'] {
  if (input.kind !== 'adjustable') return [];
  const lo = Number(input.config?.tilt_min_deg ?? 10), hi = Number(input.config?.tilt_max_deg ?? 30);
  if (input.tiltDeg < lo - 1e-6 || input.tiltDeg > hi + 1e-6) warnings.push(`Tilt ${input.tiltDeg} deg is outside the adjustment range ${lo}-${hi} deg.`);
  return [
    { name: 'Tilt Hinge Sets', qty: frontCount, spec: 'Hinge pin and bushes at the front legs (the table pivots about the low edge)' },
    { name: 'Slotted Tilt Brackets', qty: Math.max(0, legCount - frontCount), spec: `Slotted rear brace with locking bolts, tilt adjustable ${lo}-${hi} deg` },
  ];
};

/** Canopy checks: vehicle clearance under a carport and the assumed column spacing. */
function canopyChecks(input: RigInput, minLeg: number, warnings: string[]): FrameModel['extras'] {
  if (!isCanopyKind(input.kind)) return [];
  const c = canopyOf(input);
  if (input.kind === 'carport' && Number(input.frontLegM) - frameUndersideD(false, input.members, input.noFrame) < c.clearanceM) {
    warnings.push(`Clear height at the low edge is under the ${c.clearanceM} m vehicle clearance - raise the structure height.`);
  }
  if (c.cantilever) warnings.push('Cantilever canopy: columns on the rear line only - the footing must resist the overturning moment; have it engineered.');
  void minLeg;
  return [];
}

/** Wall mount: rails held off the wall by brackets (no legs, rafters or purlins). */
function buildWallFrame(input: RigInput, panelWidthM: number, panelHeightM: number): FrameModel {
  const d = tableDims(input, panelWidthM, panelHeightM);
  const offsets = railSlopeOffsets(d.slopeLengthM, effectiveRailsCount(input), panelHeightM, input.rows);
  const members: FrameMember[] = [];
  const connections: FrameConnection[] = [];
  const hardware: Record<string, number> = {};
  const mRail = memberOf(input.members, 'rail');
  const railLen = d.widthM + 2 * mRail.overhangM;
  offsets.forEach((s, k) => members.push({ id: `R${k + 1}`, type: 'rail', section: mRail.label, x0: -railLen / 2, x1: railLen / 2, s0: s, s1: s, d: -(railDropM(input.members) - mRail.depthM / 2), lengthM: railLen }));
  const points = supportPoints(input, panelWidthM, panelHeightM);
  points.forEach((p, i) => {
    connections.push({ id: `C${2 * i + 1}`, a: `R${p.railIndex + 1}`, b: `WB${i + 1}`, type: 'bolt', x: p.x, s: offsets[p.railIndex], d: -railDropM(input.members), fastener: 'M8 bolt set', fastenerQty: 2 });
    connections.push({ id: `C${2 * i + 2}`, a: `WB${i + 1}`, b: `WALL${i + 1}`, type: 'anchor', x: p.x, s: offsets[p.railIndex], d: -railDropM(input.members), fastener: 'Wall anchor', fastenerQty: 4 });
    hardware['M8 bolt set'] = (hardware['M8 bolt set'] || 0) + 2;
    hardware['Wall anchor'] = (hardware['Wall anchor'] || 0) + 4;
  });
  const standoff = wallStandoffOf(input);
  return {
    members, connections, legCount: points.length, basePlateCount: 0, hardware, minLegM: standoff, extraClearanceNeededM: 0,
    supports: { kind: 'bracket', label: `Wall Brackets - ${(standoff * 1000).toFixed(0)} mm standoff`, count: points.length, lengthsM: points.map(() => standoff + 0.05), kgPerM: 1.6 },
    foundation: { label: foundationLabel(input, 'rcc_pedestal'), count: points.length, size: foundationSize(input, 'rcc_pedestal') },
    basePlate: { sizeM: 0.08, thicknessM: 0.005 },
    braces: [],
    extras: [],
    warnings: ['Wall mount: the wall must carry the panel load and wind suction - check the wall material and anchor type; panels on a wall also see more self-shading and less sun than a tilted array.'],
  };
}

/** Materials below grade for an open-ground foundation (concrete, pile or screw length), plus the standing ground-mount assumptions. */
function groundExtras(input: RigInput, type: SupportType, count: number, warnings: string[]): FrameModel['extras'] {
  if (!GROUND_ONLY_SUPPORTS.includes(type) && input.kind !== 'ground') return [];
  const embed = embedmentOf(input, type), [fx, fh, fz] = FOUNDATION_DIMS[type].size;
  const extras: FrameModel['extras'] = [];
  if (type === 'rcc_footing') extras.push({ name: 'Footing Concrete (M20)', qty: Number((count * fx * fz * (fh + embed)).toFixed(2)), unit: 'm3', spec: `${count} footing(s) ${(fx * 1000).toFixed(0)}x${(fz * 1000).toFixed(0)} mm, ${(embed * 1000).toFixed(0)} mm below grade + ${(fh * 1000).toFixed(0)} mm above; reinforcement not included` });
  if (type === 'driven_pile') extras.push({ name: 'Driven Pile Length (total)', qty: Number((count * (embed + fh)).toFixed(2)), unit: 'm', spec: `${count} pile(s), each ${(embed + fh).toFixed(2)} m long including ${embed.toFixed(2)} m driven below grade` });
  if (type === 'ground_screw') extras.push({ name: 'Ground Screw Length (total)', qty: Number((count * (embed + fh)).toFixed(2)), unit: 'm', spec: `${count} screw(s), each ${(embed + fh).toFixed(2)} m long including ${embed.toFixed(2)} m below grade` });
  if (input.kind === 'ground') warnings.push('Level ground is assumed - slope, soil bearing / pull-out capacity and frost depth are not modelled; confirm the footing / pile / screw depth with a geotechnical check.');
  return extras;
}

function buildEastWestFrame(input: RigInput, panelWidthM: number, panelHeightM: number, supportType?: unknown): FrameModel {
  const type = normalizeSupportType(supportType);
  const subs = subRigs(input, panelWidthM, panelHeightM);
  const frames = subs.map((sr) => ({ sr, f: buildFrame(sr.input, panelWidthM, panelHeightM, supportType)! }));
  const members: FrameMember[] = [];
  const connections: FrameConnection[] = [];
  const hardware: Record<string, number> = {};
  const braces: FrameBrace[] = [];
  const warnings: string[] = [];
  let legCount = 0, minLeg = Infinity, extraClearance = 0;
  const lens: number[] = [];
  for (const { sr, f } of frames) {
    const pre = `${sr.id}.`;
    for (const m of f.members) members.push({ ...m, id: pre + m.id });
    for (const c of f.connections) connections.push({ ...c, id: pre + c.id, a: pre + c.a, b: pre + c.b });
    for (const [k, v] of Object.entries(f.hardware)) hardware[k] = (hardware[k] || 0) + v;
    for (const b of f.braces) {
      const a = subToParent(sr, b.a.x, b.a.y), e = subToParent(sr, b.b.x, b.b.y);
      braces.push({ ...b, id: pre + b.id, a: { ...a, z: b.a.z }, b: { ...e, z: b.b.z } });
    }
    legCount += f.legCount;
    minLeg = Math.min(minLeg, f.minLegM);
    extraClearance = Math.max(extraClearance, f.extraClearanceNeededM);
    lens.push(...f.supports.lengthsM);
    f.warnings.forEach((w) => { if (!warnings.includes(w)) warnings.push(w); });
  }
  const blocks = ballastBlocksPerSupport(input, type);
  const extras: FrameModel['extras'] = [];
  if (type === 'ballasted') extras.push({ name: 'Ballast Trays', qty: legCount, spec: `Tray under every support holding ${blocks} ballast block(s); no roof penetration` });
  if (subs.length === 2) extras.push({ name: 'Ridge Tie Plates', qty: Math.max(2, railSupportColumns(subs[0].input, tableDims(subs[0].input, panelWidthM, panelHeightM).widthM, 0).length), spec: 'Plate bolting the east and west rails together along the ridge' });
  if (Math.round(Number(input.rows) || 1) % 2 === 1) warnings.push('Odd number of rows: plane A has one more row than plane B.');
  if (type === 'ballasted') warnings.push(`Ballast is ${blocks} block(s) per support - an assumption; the weight needed depends on wind speed, building height and roof edge zones and must be checked.`);
  const first = frames[0].f;
  return {
    members, connections, legCount, basePlateCount: legCount, hardware,
    minLegM: isFinite(minLeg) ? minLeg : 0, extraClearanceNeededM: extraClearance,
    supports: { kind: 'leg', label: 'Support Legs', count: legCount, lengthsM: lens, kgPerM: first.supports.kgPerM },
    foundation: { label: FOUNDATION_DIMS[type].label, count: legCount * blocks, size: FOUNDATION_DIMS[type].size },
    basePlate: first.basePlate,
    braces,
    extras,
    warnings,
  };
}

/** Single / multi pole table: rails on a rafter over each pole, an optional head beam across the poles, head plates, poles, base plates, RCC footings. */
function buildPoleFrame(input: RigInput, panelWidthM: number, panelHeightM: number, supportType?: unknown): FrameModel {
  const d = tableDims(input, panelWidthM, panelHeightM);
  const offsets = railSlopeOffsets(d.slopeLengthM, effectiveRailsCount(input), panelHeightM, input.rows);
  const cols = poleColumns(input, d.widthM);
  const n = cols.length;
  const members: FrameMember[] = [];
  const connections: FrameConnection[] = [];
  const hardware: Record<string, number> = {};
  const extras = new Map<string, { qty: number; spec: string }>();
  const addHw = (name: string | null, qty: number) => { if (name && qty) hardware[name] = (hardware[name] || 0) + qty; };
  const addExtra = (name: string, qty: number, spec: string) => { const e = extras.get(name); extras.set(name, { qty: (e?.qty ?? 0) + qty, spec }); };
  let cn = 0;
  const connect = (a: string, b: string, type: ConnectionType, x: number, s: number, dd: number, fastener: string | null, qty: number) => {
    connections.push({ id: `C${++cn}`, a, b, type, x, s, d: dd, fastener, fastenerQty: qty });
    addHw(fastener, qty);
  };
  const mRail = memberOf(input.members, 'rail'), mRaf = memberOf(input.members, 'rafter'), mPur = memberOf(input.members, 'purlin');
  const drop = railDropM(input.members);
  const railD = -(drop - mRail.depthM / 2), rafD = -(drop + mRaf.depthM / 2), purD = -(drop + mRaf.depthM + mPur.depthM / 2);
  const railLen = d.widthM + 2 * mRail.overhangM;
  offsets.forEach((s, k) => members.push({ id: `R${k + 1}`, type: 'rail', section: mRail.label, x0: -railLen / 2, x1: railLen / 2, s0: s, s1: s, d: railD, lengthM: railLen }));
  const sLo = Math.min(...offsets) - mRaf.overhangM, sHi = Math.max(...offsets) + mRaf.overhangM;
  cols.forEach((x, i) => members.push({ id: `RF${i + 1}`, type: 'rafter', section: mRaf.label, x0: x, x1: x, s0: sLo, s1: sHi, d: rafD, lengthM: sHi - sLo }));
  const hasBeam = n >= 2;
  if (hasBeam) {
    const x0 = Math.min(...cols) - mPur.overhangM, x1 = Math.max(...cols) + mPur.overhangM;
    members.push({ id: 'PU1', type: 'purlin', section: mPur.label, x0, x1, s0: 0, s1: 0, d: purD, lengthM: x1 - x0 });
  }
  const rails = members.filter((m) => m.type === 'rail'), rafters = members.filter((m) => m.type === 'rafter');
  for (const r of rails) for (const f of rafters) connect(r.id, f.id, 'bracket-bolt', f.x0, r.s0, railD - mRail.depthM / 2, 'M8 bolt set', FASTENERS.railToRafter);
  if (hasBeam) for (const f of rafters) connect(f.id, 'PU1', 'bolt', f.x0, 0, rafD - mRaf.depthM / 2, 'M10 bolt set', FASTENERS.rafterToPurlin);

  const pole = resolvePole(input);
  const type = normalizeSupportType(supportType);
  const dU = poleUndersideD(input);
  const plateT = pole.plateThicknessMm / 1000;
  const headPlateMm = pole.poleMm + 80;
  cols.forEach((x, i) => {
    const carrier = hasBeam ? 'PU1' : rafters[i].id;
    connect(carrier, `HP${i + 1}`, 'bolt', x, 0, -dU, 'M10 bolt set', 4);
    connect(`HP${i + 1}`, `P${i + 1}`, 'weld', x, 0, -dU, null, 0);
    connect(`G${i + 1}`, `P${i + 1}`, 'weld', x, 0, -dU, null, 0);
    connect(`P${i + 1}`, `BP${i + 1}`, 'weld', x, 0, -dU, null, 0);
    connect(`BP${i + 1}`, `FD${i + 1}`, type === 'ballasted' ? 'bear-on' : 'anchor', x, 0, -dU, type === 'ballasted' ? null : 'Anchor bolt', type === 'ballasted' ? 0 : FASTENERS.anchorsPerPlate);
  });
  addExtra('Head Plates', n, `${headPlateMm} x ${headPlateMm} x 8 mm plate bolted under the ${hasBeam ? 'head beam' : 'rafter'} and welded to the pole`);
  addExtra('Gusset Plates', n * 4, '100 x 100 x 8 mm triangular gusset between pole and head plate');

  const points = supportPoints(input, panelWidthM, panelHeightM);
  const lens = points.map((p) => Math.max(0, p.topY - p.baseY - pole.footDepthM - plateT));
  const braces = buildBraces(input, points, (p) => p.baseY + pole.footDepthM + plateT, input.tiltDeg, memberOf(input.members, 'brace').label);
  addHw('M10 bolt set', braces.length * 4);
  const minLen = lens.length ? Math.min(...lens) : 0;
  const warnings: string[] = [];
  if (pole.fabricatorMissing) warnings.push('Fabricator standard dimensions are not loaded yet - the built-in provisional table is used.');
  if (pole.beyondTable) warnings.push(`Each pole carries ${pole.panelsPerPole} panels, more than the largest provisional size covers (${POLE_SIZING_DEFAULT[POLE_SIZING_DEFAULT.length - 1].maxPanels}). Add poles or have the pole and footing engineered.`);
  if (minLen < MIN_LEG_M) warnings.push(`Front clearance is too low for the pole and footing - raise the structure height by about ${Math.ceil((MIN_LEG_M - minLen) * 100)} cm.`);
  const spanBetween = n > 1 ? d.widthM / n : d.widthM;
  if (lens.length && Math.max(...lens) > 1.5 && braces.length === 0) warnings.push(`Poles up to ${Math.max(...lens).toFixed(1)} m tall have no bracing - switch on knee bracing (and cross bracing between poles) for a tall pole.`);
  if (spanBetween > 3.2) warnings.push(`Rails span about ${spanBetween.toFixed(1)} m between rafters - add poles or a heavier rail.`);
  warnings.push('Provisional sizes (pole, base plate, footing) are design assumptions; they must be validated by the fabricator / a structural engineer for the site wind, soil and height.');
  return {
    members, connections, legCount: n, basePlateCount: n, hardware,
    minLegM: minLen, extraClearanceNeededM: Math.max(0, MIN_LEG_M - minLen),
    supports: { kind: 'pole', label: `Poles - ${poleLabel(pole)}`, count: n, lengthsM: lens, kgPerM: pole.kgPerM },
    foundation: { label: foundationLabel(input, type), count: n, size: [pole.footLenM, pole.footDepthM, pole.footWidM] },
    basePlate: { sizeM: pole.plateMm / 1000, thicknessM: plateT },
    braces,
    extras: Array.from(extras, ([name, v]) => ({ name, qty: v.qty, spec: v.spec })),
    warnings,
  };
}

/** First-fit-decreasing cut of member lengths from stock pieces of `stockM`; returns the number of stock pieces. */
export function stockPieces(lengthsM: number[], stockM: number): number {
  const bins: number[] = [];
  for (const len of [...lengthsM].sort((a, b) => b - a)) {
    if (len > stockM) { bins.push(stockM - (len % stockM)); const extra = Math.floor(len / stockM); for (let i = 0; i < extra; i++) bins.push(0); continue; }
    const i = bins.findIndex((free) => free >= len - 1e-9);
    if (i >= 0) bins[i] -= len; else bins.push(stockM - len);
  }
  return bins.length;
}


/**
 * A loose (not-in-a-structure) panel on a flat roof is a 1 x 1 table on the default two rails, so its legs/foundations come from the
 * same rig as every structure instead of a separate hand-placed set. Size-dependent: `supportColumns` gives each rail >= 2 poles.
 */
export function loosePanelRig(tiltDeg: number, frontLegM: number): RigInput {
  return { rows: 1, panelsPerRow: 1, panelGapM: 0, tiltDeg, frontLegM, railsCount: 2, supportSpacingM: 2 };
}

/** Support points (= foundations) one loose panel carries — 4 for a standard module (2 rails x 2 poles). */
export function loosePanelSupportCount(panelWidthM: number, panelHeightM: number): number {
  return supportPointCount(loosePanelRig(0, 0), panelWidthM, panelHeightM);
}

/**
 * `sloped` restricts the choice to supports a pitched roof can take (anything else becomes the covering's default flush attachment);
 * on a ground area (roofType 'ground') only open-ground foundations are valid. A flat slab is not restricted here (callers coerce it).
 */
export function normalizeSupportType(v: unknown, sloped = false, roofType?: string | null): SupportType {
  const t = SUPPORT_TYPES.includes(v as SupportType) ? (v as SupportType) : defaultSupportFor(sloped, roofType);
  if (sloped && !SLOPED_ROOF_SUPPORTS.includes(t)) return defaultSupportFor(true, roofType);
  if (!sloped && roofType === 'ground' && !GROUND_SUPPORTS.includes(t)) return 'rcc_footing';
  return t;
}
