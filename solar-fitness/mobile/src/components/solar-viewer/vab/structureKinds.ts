/**
 * Structure kinds (the "library" of Indian rooftop / ground structures) and the kind-specific settings stored with each structure.
 *
 * A structure is built from independent components - table geometry (rows, columns, tilt), primary members (rails, rafters, purlins),
 * supports (legs, poles, columns, braces), attachment (base plate, clamp, hook) and foundation - and a KIND is a preset of those
 * choices plus the geometry rules that go with it (see structureRig). Adding a kind means adding an entry here and its rules there; the
 * 3D view, BOM, DXF and editing panel all read the same numbers.
 *
 * KEEP IN SYNC with frontend-src/.../solarDesignStudio/structureKinds.ts (an identical copy).
 */

export type StructureKind =
  | 'raised' | 'low_tilt' | 'elevated' | 'east_west' | 'adjustable'
  | 'single_pole' | 'multi_pole'
  | 'flush'
  | 'ground'
  | 'shed' | 'terrace_canopy' | 'carport'
  | 'wall' | 'custom';

export type KindFamily = 'flat' | 'pole' | 'sloped' | 'ground' | 'canopy' | 'special';
/** The surface a structure stands on: a flat slab, a pitched roof, or open ground. */
export type Surface = 'flat' | 'sloped' | 'ground';

export interface KindDef {
  id: StructureKind;
  label: string;
  family: KindFamily;
  /** Surfaces this kind can be built on. */
  surfaces: Surface[];
  description: string;
  /** Values applied when the kind is chosen (the user can still edit every one afterwards). */
  preset: { tiltDeg?: number; frontLegM?: number; railsCount?: number; supportType?: string; config?: Partial<StructureConfig>; members?: Record<string, { section?: string; overhang_m?: number }> };
}

/** Heavier main beams and rafters for a canopy (the rails above are unchanged). */
const CANOPY_MEMBERS = { rafter: { section: 'rhs_80x40x2' }, purlin: { section: 'rhs_100x50x3' } };

export const KINDS: KindDef[] = [
  { id: 'raised', label: 'Standard Raised Tilt', family: 'flat', surfaces: ['flat'], description: 'Tilted table on rails, rafters, purlins and legs standing on pedestals.', preset: {} },
  { id: 'low_tilt', label: 'Low-Tilt Raised', family: 'flat', surfaces: ['flat'], description: '5-10 degree table on short legs, for wind-heavy or height-limited roofs.', preset: { tiltDeg: 8, frontLegM: 0.3 } },
  { id: 'elevated', label: 'Elevated / High-Clearance', family: 'flat', surfaces: ['flat'], description: 'Tall columns with bracing, leaving a walkway or equipment space underneath.', preset: { frontLegM: 2.0, config: { bracing: { knee: true, cross: true, tie: true } } } },
  { id: 'east_west', label: 'East-West Ballasted', family: 'flat', surfaces: ['flat'], description: 'Low-tilt panels back to back (east and west facing) on ballast trays, no roof penetration.', preset: { tiltDeg: 10, frontLegM: 0.45, supportType: 'ballasted', config: { ew_form: 'tent', ballast: { blocksPerSupport: 2 } } } },
  { id: 'adjustable', label: 'Adjustable Tilt', family: 'flat', surfaces: ['flat'], description: 'Legs with a hinge and slotted support so the tilt can be changed within a range.', preset: { config: { tilt_min_deg: 10, tilt_max_deg: 30 } } },
  { id: 'single_pole', label: 'Single Pole', family: 'pole', surfaces: ['flat', 'ground'], description: 'One central pole carries the whole table through a head plate and rafter.', preset: { config: { pole_count: 1 } } },
  { id: 'multi_pole', label: 'Multi Pole', family: 'pole', surfaces: ['flat', 'ground'], description: 'Two, four, six or more poles, each with its own head plate and rafter.', preset: { config: { pole_count: 4 } } },
  { id: 'flush', label: 'Flush Mount (sloped roof)', family: 'sloped', surfaces: ['sloped'], description: 'Rails fixed parallel to the roof with sheet clamps, tile hooks or seam clamps.', preset: {} },
  { id: 'ground', label: 'Ground Mount', family: 'ground', surfaces: ['ground'], description: 'Fixed-tilt tables in rows on footings, driven piles or ground screws.', preset: { tiltDeg: 20, frontLegM: 0.6, supportType: 'rcc_footing' } },
  { id: 'shed', label: 'Solar Shed', family: 'canopy', surfaces: ['flat', 'ground'], description: 'A steel shed whose roof is the solar array: columns, main beams, rafters and purlins.', preset: { tiltDeg: 10, frontLegM: 2.4, config: { canopy: { eaveHeightM: 2.4, columnSpacingM: 3 }, bracing: { knee: true, cross: true, tie: true } }, members: CANOPY_MEMBERS } },
  { id: 'terrace_canopy', label: 'Terrace Canopy', family: 'canopy', surfaces: ['flat'], description: 'A raised canopy over a terrace, leaving the deck below usable; anchored to the slab.', preset: { tiltDeg: 10, frontLegM: 2.4, supportType: 'chemical_anchor', config: { canopy: { eaveHeightM: 2.4, columnSpacingM: 3 }, bracing: { knee: true, cross: true, tie: true } }, members: CANOPY_MEMBERS } },
  { id: 'carport', label: 'Carport / Parking Canopy', family: 'canopy', surfaces: ['ground', 'flat'], description: 'Portal or cantilever canopy over parking bays with vehicle clearance.', preset: { tiltDeg: 8, frontLegM: 2.5, config: { canopy: { eaveHeightM: 2.5, columnSpacingM: 5, clearanceM: 2.1 }, bracing: { knee: true, cross: true, tie: false } }, members: CANOPY_MEMBERS } },
  { id: 'wall', label: 'Wall / Facade Mount', family: 'special', surfaces: ['flat', 'ground'], description: 'Vertical panels on brackets fixed to a wall: place the table against the wall; the brackets bolt into it.', preset: { tiltDeg: 90, frontLegM: 0.3, config: { wall: { standoffM: 0.1 } } } },
  { id: 'custom', label: 'Custom Structure', family: 'special', surfaces: ['flat', 'sloped', 'ground'], description: 'Start from the standard frame and edit every member, support and foundation.', preset: {} },
];

export const KIND_IDS: StructureKind[] = KINDS.map((k) => k.id);
export const kindDef = (k: unknown): KindDef => KINDS.find((d) => d.id === k) ?? KINDS[0];
/** Unknown / blank = the standard raised structure. */
export const normalizeKind = (v: unknown): StructureKind => (KIND_IDS.includes(v as StructureKind) ? (v as StructureKind) : 'raised');
/** Kinds whose geometry / BOM rules exist; only these are offered in the UI (extended as each kind is built). */
export const IMPLEMENTED_KINDS: StructureKind[] = ['raised', 'low_tilt', 'adjustable', 'elevated', 'east_west', 'single_pole', 'multi_pole', 'flush', 'ground', 'shed', 'terrace_canopy', 'carport', 'wall', 'custom'];
/** Kinds offered for a surface. */
export const kindsForSurface = (surface: Surface): KindDef[] => KINDS.filter((d) => d.surfaces.includes(surface) && IMPLEMENTED_KINDS.includes(d.id));

/** Where a kind's dimensions come from: the built-in defaults, a fabricator's approved table, or the user's own numbers. */
export type DimsMode = 'default' | 'fabricator' | 'custom';

export interface CanopyConfig {
  eaveHeightM?: number;
  /** Distance between columns along the long side. */
  columnSpacingM?: number;
  /** Clear height under the lowest part (carport vehicle clearance). */
  clearanceM?: number;
  /** Columns only on the high (rear) side, with the panels cantilevered forward (a cantilever carport). */
  cantilever?: boolean;
}

/** Kind-specific settings kept in the structure's `config` column. Every field is optional; absent = the kind's default. */
export interface StructureConfig {
  // -- pole structures --
  pole_count?: number;
  pole_shape?: 'rhs' | 'pipe';
  dims_mode?: DimsMode;
  /** Custom pole / plate / footing sizes (mm), used when dims_mode is 'custom'. */
  pole_section_mm?: number;
  pole_wall_mm?: number;
  base_plate_mm?: number;
  base_plate_thickness_mm?: number;
  footing_len_mm?: number;
  footing_wid_mm?: number;
  footing_depth_mm?: number;
  // -- bracing (elevated, pole, canopy) --
  bracing?: { knee?: boolean; cross?: boolean; tie?: boolean };
  // -- east-west --
  ew_form?: 'tent' | 'valley';
  ballast?: { blocksPerSupport?: number };
  // -- adjustable tilt --
  tilt_min_deg?: number;
  tilt_max_deg?: number;
  // -- canopy / shed / carport --
  canopy?: CanopyConfig;
  // -- ground --
  ground?: { embedmentM?: number };
  // -- wall --
  wall?: { standoffM?: number };
}

const num = (v: unknown, lo: number, hi: number): number | undefined => {
  if (v === null || v === undefined || v === '') return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : undefined;
};
const bool = (v: unknown): boolean | undefined => (v === true || v === false ? v : undefined);

/** Cleans user input into a stored config: unknown keys are dropped, numbers clamped to sane ranges; null when nothing is left. */
export function normalizeConfig(v: unknown): StructureConfig | null {
  if (!v || typeof v !== 'object') return null;
  const c = v as any;
  const out: StructureConfig = {};
  const poleCount = num(c.pole_count, 1, 20);
  if (poleCount !== undefined) out.pole_count = Math.round(poleCount);
  if (c.pole_shape === 'rhs' || c.pole_shape === 'pipe') out.pole_shape = c.pole_shape;
  if (c.dims_mode === 'default' || c.dims_mode === 'fabricator' || c.dims_mode === 'custom') out.dims_mode = c.dims_mode;
  const nums: Array<[keyof StructureConfig, number, number]> = [
    ['pole_section_mm', 40, 400], ['pole_wall_mm', 2, 20], ['base_plate_mm', 100, 800], ['base_plate_thickness_mm', 4, 50],
    ['footing_len_mm', 200, 3000], ['footing_wid_mm', 200, 3000], ['footing_depth_mm', 100, 3000],
    ['tilt_min_deg', 0, 60], ['tilt_max_deg', 0, 60],
  ];
  for (const [key, lo, hi] of nums) { const n = num(c[key], lo, hi); if (n !== undefined) (out as any)[key] = n; }
  if (c.bracing && typeof c.bracing === 'object') {
    const b = { knee: bool(c.bracing.knee), cross: bool(c.bracing.cross), tie: bool(c.bracing.tie) };
    const clean = Object.fromEntries(Object.entries(b).filter(([, x]) => x !== undefined));
    if (Object.keys(clean).length) out.bracing = clean;
  }
  if (c.ew_form === 'tent' || c.ew_form === 'valley') out.ew_form = c.ew_form;
  if (c.ballast && typeof c.ballast === 'object') {
    const n = num(c.ballast.blocksPerSupport, 1, 8);
    if (n !== undefined) out.ballast = { blocksPerSupport: Math.round(n) };
  }
  if (c.canopy && typeof c.canopy === 'object') {
    const k = { eaveHeightM: num(c.canopy.eaveHeightM, 0.5, 8), columnSpacingM: num(c.canopy.columnSpacingM, 1, 12), clearanceM: num(c.canopy.clearanceM, 1.5, 6), cantilever: bool(c.canopy.cantilever) };
    const clean = Object.fromEntries(Object.entries(k).filter(([, x]) => x !== undefined));
    if (Object.keys(clean).length) out.canopy = clean as CanopyConfig;
  }
  if (c.ground && typeof c.ground === 'object') {
    const g = { embedmentM: num(c.ground.embedmentM, 0.3, 4) };
    const clean = Object.fromEntries(Object.entries(g).filter(([, x]) => x !== undefined));
    if (Object.keys(clean).length) out.ground = clean;
  }
  if (c.wall && typeof c.wall === 'object') {
    const s = num(c.wall.standoffM, 0.05, 1);
    if (s !== undefined) out.wall = { standoffM: s };
  }
  return Object.keys(out).length ? out : null;
}

/** Deep-merge of a kind preset's config under the user's own config (the user's values win). */
export function mergeConfig(base: StructureConfig | null | undefined, over: StructureConfig | null | undefined): StructureConfig | null {
  const merged: any = { ...(base ?? {}) };
  for (const [k, v] of Object.entries(over ?? {})) {
    merged[k] = v && typeof v === 'object' && !Array.isArray(v) ? { ...(merged[k] ?? {}), ...v } : v;
  }
  return normalizeConfig(merged);
}

/** The structure fields a kind's preset sets (tilt, front leg height, rails, support type, config) - applied when the kind is chosen. */
export function kindPatch(kind: StructureKind): { kind: StructureKind; tilt?: number; structure_height_m?: number; rails_count?: number; support_type?: string; config: StructureConfig | null; members?: Record<string, { section?: string; overhang_m?: number }> } {
  const p = kindDef(kind).preset;
  return {
    kind,
    ...(p.tiltDeg !== undefined ? { tilt: p.tiltDeg } : {}),
    ...(p.frontLegM !== undefined ? { structure_height_m: p.frontLegM } : {}),
    ...(p.railsCount !== undefined ? { rails_count: p.railsCount } : {}),
    ...(p.supportType !== undefined ? { support_type: p.supportType } : {}),
    ...(p.members ? { members: p.members } : {}),
    config: normalizeConfig(p.config ?? null),
  };
}
