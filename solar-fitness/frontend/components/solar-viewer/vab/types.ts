export interface LatLng {
  lat: number;
  lng: number;
}

/** A drag-sized rectangle on the map, used to size an obstacle visually instead of typing width/length. */
export interface ObstacleRect {
  center: LatLng;
  widthM: number;
  lengthM: number;
  /** Set when the boundary was traced point-by-point (multi-click, like the roof) rather than sized by two corners or typed dimensions — the actual footprint to persist/render, with widthM/lengthM/center kept as its bounding-rect summary for the width/length-based engines (clearance, shadow, placement) that don't do true polygon math yet. */
  polygon?: LatLng[];
}

/** One polygon edge, persisted so height/thickness/type can be overridden per wall (Design Studio V2 Phase 1). Geometry fields are always re-derived from the roof's polygon — see syncRoofWalls on the backend. */
export interface SolarDesignRoofWall {
  id: string;
  roof_id: string;
  edge_index: number;
  start_point: LatLng;
  end_point: LatLng;
  length_m: number;
  azimuth_deg: number;
  height_m: number;
  thickness_m: number;
  wall_type: 'parapet' | 'railing' | 'wall' | 'none';
}

/**
 * A building level (ground roof, terrace, penthouse, ...) that roofs/
 * obstacles/panels attach to via floor_id, each stacked at its own
 * elevation above the design's ground datum — Design Studio Floors Phase 1.
 * Every design always has at least the floor_index 0 "Ground/Roof" floor,
 * so single-floor designs behave exactly as before this feature.
 */
export interface SolarDesignFloor {
  id: string;
  design_id: string;
  name: string;
  floor_index: number;
  elevation_m: number;
  height_m: number;
  is_visible: boolean;
  is_locked: boolean;
  sort_order: number;
}

export interface SolarDesignRoof {
  id: string;
  design_id: string;
  floor_id?: string | null;
  roof_section: string;
  polygon: LatLng[];
  area_sqft: number;
  /** Derived from polygon — see polygonPerimeterM. */
  perimeter_m?: number;
  azimuth: number;
  tilt: number;
  elevation?: number | null;
  parapet_height_m: number;
  sort_order: number;
  /** Flat RCC (default) or a sloped roof — a sloped roof keeps its slope in `tilt` and the bearing it slopes DOWN toward in `azimuth`. */
  roof_type?: RoofType;
  /** The two sides of a double-slope / Mangalore roof share this id. */
  roof_group_id?: string | null;
  /** Outline of the whole roof before it was split into slope faces (double slope / Mangalore); `polygon` is then just this face. */
  full_polygon?: LatLng[] | null;
  walls?: SolarDesignRoofWall[];
}

export type RoofType = 'flat_rcc' | 'shed_single' | 'shed_double' | 'mangalore_tile' | 'ground';

export const ROOF_TYPE_OPTIONS: Array<{ value: RoofType; label: string; description: string; defaultSlopeDeg: number }> = [
  { value: 'flat_rcc', label: 'Flat Roof (RCC)', description: 'Flat concrete slab with a parapet. Panels stand on tilted racks.', defaultSlopeDeg: 0 },
  { value: 'shed_single', label: 'Shed Roof (Single Slope)', description: 'One sloping plane, high on one side. Panels lie flush on the slope.', defaultSlopeDeg: 10 },
  { value: 'shed_double', label: 'Shed Roof (Double Slope)', description: 'Two slopes meeting at a ridge in the middle. Panels lie flush on both.', defaultSlopeDeg: 15 },
  { value: 'mangalore_tile', label: 'Mangalore Tile Roof', description: 'Clay-tile roof with two steeper slopes and a ridge. Panels lie flush on the tiles.', defaultSlopeDeg: 25 },
  { value: 'ground', label: 'Ground Area (open land)', description: 'An open plot at ground level with no building under it. Ground-mount tables stand on footings, driven piles or ground screws.', defaultSlopeDeg: 0 },
];

export const isSlopedRoof = (r: { roof_type?: RoofType } | null | undefined): boolean => !!r?.roof_type && r.roof_type !== 'flat_rcc' && r.roof_type !== 'ground';
/** An open ground plot (no building under it). */
export const isGroundRoof = (r: { roof_type?: RoofType | string | null } | null | undefined): boolean => r?.roof_type === 'ground';

/**
 * Water tank type-specific engineering parameters (Realistic 3D Obstacle
 * System, Phase 1 — the reference implementation every later obstacle type's
 * `config` follows the same pattern for). Dimensions in mm, matching how
 * they're specified/measured on a real tank; width/length/height on the
 * obstacle row itself are the derived meter values the generic
 * clearance/placement/shadow engines consume, kept in sync from this at
 * save time.
 */
export interface WaterTankConfig {
  material: 'plastic_hdpe' | 'stainless_steel' | 'concrete_rcc' | 'fiberglass';
  /** Only meaningful for plastic_hdpe, where 500/1000/2000L are real predefined design-library presets. 'custom' otherwise. */
  capacityLiters?: 500 | 1000 | 2000 | 'custom';
  useStandardDimensions: boolean;
  // Cylindrical tanks (plastic/steel/fiberglass):
  diameterMm?: number;
  heightMm?: number;
  lidDiameterMm?: number;
  // Rectangular RCC tank:
  lengthMm?: number;
  widthMm?: number;
  wallThicknessMm?: number;
  slabThicknessMm?: number;
  accessOpeningMm?: number;
  roofType?: 'open_top' | 'closed_slab' | 'slab_with_opening';
}

/**
 * Staircase / Mumty type-specific engineering parameters (Realistic 3D
 * Obstacle System, Phase 2 — same config/discriminated-shape pattern
 * `WaterTankConfig` established in Phase 1). Length/width/wall height reuse
 * the obstacle row's generic width/length/height fields exactly like the
 * water tank does; this config only carries what those three fields can't.
 */
export interface StaircaseConfig {
  subtype: 'staircase' | 'mumty';
  construction: 'rcc' | 'brick' | 'other';
  wallThicknessMm: number;
  roofType: 'flat_slab' | 'sloped' | 'custom';
  doorWidthM: number;
  doorHeightM: number;
  doorPosition: 'front' | 'back' | 'left' | 'right';
  stairType: 'straight' | 'l_type' | 'u_type';
  treadMm: number;
  riserMm: number;
  numberOfSteps: number;
  stairWidthM: number;
}

/** HVAC / AC outdoor unit engineering parameters (Realistic 3D Obstacle System, Phase 2). Width/length/height on the obstacle row are the unit's own footprint/height; `serviceClearanceM` is separate from `clearance_m` (the generic exclusion-zone field) so a genuinely wider service-access requirement can be modeled without changing the visual clearance outline's meaning for other types. */
export interface HvacConfig {
  equipmentType: 'split_ac_outdoor' | 'vrf' | 'package_unit' | 'custom';
  fanDiameterMm?: number;
  serviceClearanceM: number;
  mountingHeightM: number;
}

/** Lift (machine) room engineering parameters (Realistic 3D Obstacle System, Phase 2). Length/width/wall height reuse the obstacle row's generic width/length/height, matching the staircase/mumty pattern. */
export interface LiftRoomConfig {
  construction: 'rcc' | 'brick';
  wallThicknessMm: number;
  doorWidthM: number;
  doorHeightM: number;
  roofType: 'flat_slab' | 'custom';
}

/** Chimney / vent engineering parameters (Realistic 3D Obstacle System, Phase 2). Height reuses the obstacle row's generic height; diameter/base height are chimney-specific. */
export interface ChimneyConfig {
  ventType: 'circular_vent' | 'chimney' | 'exhaust' | 'custom';
  diameterMm: number;
  baseHeightMm: number;
  material: 'rcc' | 'gi_metal' | 'stainless_steel';
}

/** Solar water heater engineering parameters (Realistic 3D Obstacle System, Phase 2) — participates in shadow/obstruction like any other physical obstacle. */
export interface SolarHeaterConfig {
  collectorType: 'flat_plate' | 'evacuated_tube';
  collectorLengthM: number;
  collectorWidthM: number;
  tankCapacityLiters: number;
  tankDiameterMm: number;
  tiltDeg: number;
  azimuthDeg: number;
  supportHeightM: number;
}

/** Parapet structure engineering parameters (Realistic 3D Obstacle System, Phase 2) — length/height reuse the obstacle row's generic width/height (length = the wall's run), thickness is parapet-specific. Affects panel clearance, shadow and usable roof area same as any obstacle, per spec §8. */
export interface ParapetConfig {
  material: 'rcc' | 'brick' | 'concrete' | 'custom';
  thicknessMm: number;
}

/** Electrical equipment enclosure engineering parameters (Realistic 3D Obstacle System, Phase 2) — ACDB/DCDB/inverter/meter-box enclosures. `serviceClearanceM` mirrors HVAC's separate service-access requirement. */
export interface ElectricalEquipmentConfig {
  equipmentType: 'acdb' | 'dcdb' | 'inverter' | 'electrical_panel' | 'meter_box' | 'other';
  mountingHeightM: number;
  serviceClearanceM: number;
}

/** Existing (already-installed) solar panel array engineering parameters (Realistic 3D Obstacle System, Phase 2) — behaves as an obstacle/obstruction to new auto-placement, not a real editable panel. */
export interface ExistingPanelsConfig {
  panelType: string;
  panelWidthM: number;
  panelLengthM: number;
  panelWattage: number;
  numberOfPanels: number;
  rows: number;
  columns: number;
  tiltDeg: number;
  azimuthDeg: number;
  structureHeightM: number;
}

/** Tree engineering parameters (Realistic 3D Obstacle System, Phase 2) — trunk diameter/canopy diameter are tree-specific; overall height reuses the obstacle row's generic height. Canopy shadow participates in the simulation like any other obstacle. */
export interface TreeConfig {
  treeType: string;
  trunkDiameterM: number;
  canopyDiameterM: number;
  canopyHeightM?: number;
}

/** Custom/parametric obstacle engineering parameters (Realistic 3D Obstacle System, Phase 2) — for anything not covered by a dedicated type. Diameter is only meaningful for the cylinder shape. */
export interface OtherObstacleConfig {
  shape: 'box' | 'cylinder' | 'polygon' | 'custom';
  material: 'concrete' | 'metal' | 'plastic' | 'glass' | 'other';
  diameterMm?: number;
}

/** Walkway / maintenance access engineering parameters (Realistic 3D Obstacle System, Phase 2 — spec §9). Width is explicit-unit (meters) and configurable rather than a fixed generic width, per spec's "Width must have an explicit unit and remain configurable." Unlike every other obstacle type, a walkway is primarily an access *constraint*, not a physical obstruction — see `WALKWAY_CLEARANCE_M` and its use in placement/validation. */
export interface WalkwayConfig {
  widthM: number;
  surface: 'rcc' | 'gi_chequered_plate' | 'custom';
  elevationM: number;
  hasRailing: boolean;
}

/** Generic per-type engineering config — every catalog type now has a real discriminated shape (Realistic 3D Obstacle System, Phases 1-2, spec §5/§8). */
/** An obstacle standing on the ground beside the building (a tree, ...), not on the roof — stored as config.placement = 'ground'. */
export const isGroundObstacle = (o: { config?: unknown }): boolean => (o.config as { placement?: string } | null | undefined)?.placement === 'ground';

/** A fixed obstacle is locked against edits (move, resize, rotate, surface change, delete) until it is unfixed — stored as config.fixed = true. */
export const isObstacleFixed = (o: { config?: unknown } | null | undefined): boolean => (o?.config as { fixed?: boolean } | null | undefined)?.fixed === true;

export type ObstacleConfig =
  | WaterTankConfig
  | StaircaseConfig
  | HvacConfig
  | LiftRoomConfig
  | ChimneyConfig
  | SolarHeaterConfig
  | ParapetConfig
  | ElectricalEquipmentConfig
  | ExistingPanelsConfig
  | TreeConfig
  | OtherObstacleConfig
  | WalkwayConfig
  | Record<string, any>;

export interface SolarDesignObstacle {
  id: string;
  design_id: string;
  roof_id: string | null;
  floor_id?: string | null;
  type: string;
  geometry: { lat: number; lng: number } | LatLng[];
  height: number;
  width?: number | null;
  length?: number | null;
  rotation_deg: number;
  clearance_m: number;
  source: 'manual' | 'ai';
  confidence?: number | null;
  is_confirmed: boolean;
  config?: ObstacleConfig | null;
  include_in_boq?: boolean;
}

/** Exact predefined design-library dimensions for plastic/HDPE rooftop tanks (spec §4.1) — not universal standards, just this library's starting values; editable via "custom dimensions" in the UI. */
export const HDPE_TANK_PRESETS: Record<500 | 1000 | 2000, { diameterMm: number; heightMm: number; lidDiameterMm: number }> = {
  500: { diameterMm: 1030, heightMm: 740, lidDiameterMm: 400 },
  1000: { diameterMm: 1100, heightMm: 1225, lidDiameterMm: 400 },
  2000: { diameterMm: 1350, heightMm: 1600, lidDiameterMm: 400 },
};

export const WATER_TANK_MATERIALS: Array<{ value: WaterTankConfig['material']; label: string }> = [
  { value: 'plastic_hdpe', label: 'Plastic (HDPE)' },
  { value: 'stainless_steel', label: 'Stainless Steel' },
  { value: 'concrete_rcc', label: 'Concrete (RCC)' },
  { value: 'fiberglass', label: 'Fiberglass' },
];

export const STAIRCASE_SUBTYPES: Array<{ value: StaircaseConfig['subtype']; label: string }> = [
  { value: 'staircase', label: 'Staircase' },
  { value: 'mumty', label: 'Mumty / Staircase Room' },
];

export const STAIRCASE_CONSTRUCTIONS: Array<{ value: StaircaseConfig['construction']; label: string }> = [
  { value: 'rcc', label: 'RCC' },
  { value: 'brick', label: 'Brick Masonry' },
  { value: 'other', label: 'Other' },
];

export const STAIRCASE_ROOF_TYPES: Array<{ value: StaircaseConfig['roofType']; label: string }> = [
  { value: 'flat_slab', label: 'Flat RCC Slab' },
  { value: 'sloped', label: 'Sloped Roof' },
  { value: 'custom', label: 'Custom' },
];

export const STAIRCASE_DOOR_POSITIONS: Array<{ value: StaircaseConfig['doorPosition']; label: string }> = [
  { value: 'front', label: 'Front' },
  { value: 'back', label: 'Back' },
  { value: 'left', label: 'Left' },
  { value: 'right', label: 'Right' },
];

export const STAIRCASE_STAIR_TYPES: Array<{ value: StaircaseConfig['stairType']; label: string }> = [
  { value: 'straight', label: 'Straight Stair' },
  { value: 'l_type', label: 'L-Type' },
  { value: 'u_type', label: 'U-Type' },
];

export const HVAC_EQUIPMENT_TYPES: Array<{ value: HvacConfig['equipmentType']; label: string }> = [
  { value: 'split_ac_outdoor', label: 'Split AC Outdoor Unit' },
  { value: 'vrf', label: 'VRF' },
  { value: 'package_unit', label: 'Package Unit' },
  { value: 'custom', label: 'Custom HVAC' },
];

export const LIFT_ROOM_CONSTRUCTIONS: Array<{ value: LiftRoomConfig['construction']; label: string }> = [
  { value: 'rcc', label: 'RCC' },
  { value: 'brick', label: 'Brick' },
];

export const LIFT_ROOM_ROOF_TYPES: Array<{ value: LiftRoomConfig['roofType']; label: string }> = [
  { value: 'flat_slab', label: 'Flat RCC' },
  { value: 'custom', label: 'Custom' },
];

export const CHIMNEY_VENT_TYPES: Array<{ value: ChimneyConfig['ventType']; label: string }> = [
  { value: 'circular_vent', label: 'Circular Vent' },
  { value: 'chimney', label: 'Chimney' },
  { value: 'exhaust', label: 'Exhaust' },
  { value: 'custom', label: 'Custom' },
];

export const CHIMNEY_MATERIALS: Array<{ value: ChimneyConfig['material']; label: string }> = [
  { value: 'rcc', label: 'RCC' },
  { value: 'gi_metal', label: 'GI / Metal' },
  { value: 'stainless_steel', label: 'Stainless Steel' },
];

export const SOLAR_HEATER_COLLECTOR_TYPES: Array<{ value: SolarHeaterConfig['collectorType']; label: string }> = [
  { value: 'flat_plate', label: 'Flat Plate Collector' },
  { value: 'evacuated_tube', label: 'Evacuated Tube Collector' },
];

export const PARAPET_MATERIALS: Array<{ value: ParapetConfig['material']; label: string }> = [
  { value: 'rcc', label: 'RCC' },
  { value: 'brick', label: 'Brick' },
  { value: 'concrete', label: 'Concrete' },
  { value: 'custom', label: 'Custom' },
];

export const ELECTRICAL_EQUIPMENT_TYPES: Array<{ value: ElectricalEquipmentConfig['equipmentType']; label: string }> = [
  { value: 'acdb', label: 'ACDB' },
  { value: 'dcdb', label: 'DCDB' },
  { value: 'inverter', label: 'Inverter' },
  { value: 'electrical_panel', label: 'Electrical Panel' },
  { value: 'meter_box', label: 'Meter Box' },
  { value: 'other', label: 'Other' },
];

export const OTHER_OBSTACLE_SHAPES: Array<{ value: OtherObstacleConfig['shape']; label: string }> = [
  { value: 'box', label: 'Box' },
  { value: 'cylinder', label: 'Cylinder' },
  { value: 'polygon', label: 'Polygon' },
  { value: 'custom', label: 'Custom' },
];

export const OTHER_OBSTACLE_MATERIALS: Array<{ value: OtherObstacleConfig['material']; label: string }> = [
  { value: 'concrete', label: 'Concrete' },
  { value: 'metal', label: 'Metal' },
  { value: 'plastic', label: 'Plastic' },
  { value: 'glass', label: 'Glass' },
  { value: 'other', label: 'Other' },
];

export const WALKWAY_SURFACES: Array<{ value: WalkwayConfig['surface']; label: string }> = [
  { value: 'rcc', label: 'RCC' },
  { value: 'gi_chequered_plate', label: 'GI / Chequered Plate' },
  { value: 'custom', label: 'Custom' },
];

/** Fixed default maintenance clearance (spec §9) applied around a walkway's own configured width when it's used as an auto-placement/validation exclusion corridor — the corridor is the walkway's footprint, not inflated further by this; kept as a named constant so the "access constraint, not just a visual obstacle" behavior is one tunable, not a magic number repeated at each call site. */
export const WALKWAY_MIN_CLEARANCE_M = 0;

export interface SolarDesignPanel {
  id: string;
  design_id: string;
  roof_id: string | null;
  floor_id?: string | null;
  structure_id?: string | null;
  row_index?: number | null;
  col_index?: number | null;
  x: number;
  y: number;
  z: number;
  rotation: number;
  tilt: number;
  orientation: string;
  wattage: number;
  is_manual: boolean;
  /** Solar-Lead: this panel's own size, metres. Absent = the viewer-wide panel size. */
  width_m?: number;
  height_m?: number;
  /** Solar-Lead: height of this panel's low edge above the roof, metres. Absent = the viewer-wide structure height. */
  front_leg_m?: number;
}

/** A group of panels (rows x panels-per-row) placed, moved, rotated and duplicated as one object — Sprint 3 of the Design Studio V2 roadmap. */
export interface SolarDesignStructure {
  id: string;
  design_id: string;
  roof_id: string | null;
  name: string;
  x: number;
  y: number;
  z: number;
  rotation: number;
  tilt: number;
  orientation: string;
  rows: number;
  panels_per_row: number;
  panel_gap_m: number;
  row_spacing_m: number;
  structure_height_m: number;
  /** 'table' = Target-kWp structure (one tilted plane on rails -> legs -> foundations); absent/'rows' = original one-rack-per-row structure. */
  layout?: 'rows' | 'table';
  rails_count?: number;
  support_spacing_m?: number;
  support_type?: import('./structureRig').SupportType;
  /** Manual pole count on the bottom (low/front) rail line; null/absent = automatic from support_spacing_m. */
  bottom_poles?: number | null;
  /** Manual pole count on the top (high/back) rail line; null/absent = automatic. */
  top_poles?: number | null;
  /** Edited rail / rafter / purlin sections + end overhangs; null/absent = the standard sections. */
  members?: import('./structureRig').MembersSpec | null;
  /** Structure kind (raised, single pole, east-west ...) and its kind-specific settings; null = standard raised. */
  kind?: import('./structureKinds').StructureKind | null;
  config?: import('./structureKinds').StructureConfig | null;
  /** Grid slots ("row:col") whose panel the user deleted — kept deleted when the structure is moved / re-gridded. */
  removed_slots?: string[];
}

/** A real 3D inverter object (Design Studio V2 Phase 2) — distinct from the legacy `electrical_equipment`/`inverter` obstacle subtype. */
export interface SolarDesignInverter {
  id: string;
  design_id: string;
  floor_id: string;
  roof_id?: string | null;
  name: string;
  inverter_model_id?: string | null;
  placement_mode: 'wall' | 'floor' | 'structure_mounted';
  environment: 'indoor' | 'outdoor';
  /** Where it physically sits: roof deck (default), a roof parapet wall, the building's side wall (z = base height above ground, i.e. between floors) or the ground beside the building. */
  location_kind?: 'roof' | 'parapet' | 'facade' | 'ground';
  x: number;
  y: number;
  z: number;
  rotation_deg: number;
  width_m: number;
  height_m: number;
  depth_m: number;
  clearance_front_m: number;
  clearance_sides_m: number;
  clearance_top_m: number;
  cable_entry_side: 'bottom' | 'top' | 'left' | 'right';
  cable_entry_zone?: Record<string, any> | null;
  mppt_count: number;
  strings_per_mppt_max: number;
  rated_ac_kw?: number | null;
  rated_dc_kw_max?: number | null;
  max_dc_voltage?: number | null;
  is_locked: boolean;
}

export const INVERTER_PLACEMENT_MODES: Array<{ value: SolarDesignInverter['placement_mode']; label: string }> = [
  { value: 'floor', label: 'Floor Mounted' },
  { value: 'wall', label: 'Wall Mounted' },
  { value: 'structure_mounted', label: 'Structure Mounted' },
];
export const INVERTER_ENVIRONMENTS: Array<{ value: SolarDesignInverter['environment']; label: string }> = [
  { value: 'outdoor', label: 'Outdoor' },
  { value: 'indoor', label: 'Indoor' },
];

/** Balance-of-system objects wired into the 3D design: DCDB, ACDB, earthing pit, lightning arrester. Same coordinate convention as inverters (roof-local metres, roof_id/floor_id/location_kind). */
export type EquipmentKind = 'dcdb' | 'acdb' | 'earthing_pit' | 'lightning_arrester';
export interface SolarDesignEquipment {
  id: string;
  design_id: string;
  floor_id: string;
  roof_id?: string | null;
  kind: EquipmentKind;
  name: string;
  location_kind: 'roof' | 'parapet' | 'facade' | 'ground';
  x: number;
  y: number;
  z: number;
  rotation_deg: number;
  width_m: number;
  height_m: number;
  depth_m: number;
  /** dcdb/acdb: { inverter_id }, lightning_arrester: { mast_height_m }, earthing_pit: { pit_type, electrode_depth_m } */
  config: Record<string, any>;
}
export const EQUIPMENT_KINDS: Array<{ value: EquipmentKind; label: string; short: string }> = [
  { value: 'dcdb', label: 'DCDB (DC distribution box)', short: 'DCDB' },
  { value: 'acdb', label: 'ACDB (AC distribution box)', short: 'ACDB' },
  { value: 'earthing_pit', label: 'Earthing pit', short: 'Earth pit' },
  { value: 'lightning_arrester', label: 'Lightning arrester', short: 'Arrester' },
];

/** A series string of panels feeding one inverter MPPT (Design Studio V2 Phase 3). */
export interface SolarDesignString {
  id: string;
  design_id: string;
  inverter_id: string;
  mppt_index: number;
  string_index: number;
  panel_ids: string[];
}

/** Physical cable tray run (Design Studio V2 Phase 3). route_points are design-shared-local meters (origin = the design's own lat/lng), not roof-local. */
export interface SolarDesignCableTray {
  id: string;
  design_id: string;
  floor_id: string;
  name: string;
  width_mm: number;
  height_mm: number;
  material: string;
  mounting_height_m: number;
  mounting_type: string;
  route_points: Array<{ x: number; y: number; z: number }>;
  capacity_cables: number;
}

/** Physical conduit run (Design Studio V2 Phase 3) — is_vertical_shaft marks it as a floor-crossing riser, the only legal floor-transition point for auto-routing. */
export interface SolarDesignConduit {
  id: string;
  design_id: string;
  floor_id: string;
  name: string;
  diameter_mm: number;
  material: string;
  route_points: Array<{ x: number; y: number; z: number }>;
  capacity_cables: number;
  is_vertical_shaft: boolean;
  /** Floors a vertical shaft passes through (always includes floor_id). null/absent = only its own floor. */
  shaft_floor_ids?: string[] | null;
  /** Created by the auto-router (no continuous shaft existed) — not placed by the user. */
  auto_generated?: boolean;
}

/** A physical cable run (Design Studio V2 Phases 3-4) connecting two electrical objects. from/to_object_id are polymorphic — resolved against whichever table from/to_object_type names. */
/** A saved cable route that no longer matches the design (end point moved/removed, or path now crosses a clearance zone). `locked` = hand-drawn route, never overwritten by Re-route. */
export interface StaleCableRoute {
  routeId: string;
  routingMode: 'auto' | 'manual';
  locked: boolean;
  reasons: string[];
  from: { type: string; id: string };
  /** 'positive' | 'negative' for a string's home-run cables; null on legacy single-cable routes. */
  fromPort?: string | null;
  to: { type: string; id: string };
  cableType: string;
  voltageType: 'dc' | 'ac' | 'earth';
}

/** Physical make-up of a cable route, recorded by the router (and measured for manual routes). */
export interface CableRouteBreakdown {
  horizontalM: number;
  verticalM: number;
  totalM: number;
  via: 'same_floor' | 'shaft' | 'exterior' | 'direct' | 'manual';
  floorsCrossed: string[];
  shaftIds: string[];
  segments: Array<{ kind: 'horizontal' | 'vertical'; floorId: string | null; lengthM: number; z0: number; z1: number }>;
}

export interface SolarDesignCableRoute {
  id: string;
  design_id: string;
  cable_type: string;
  voltage_type: 'dc' | 'ac' | 'earth';
  from_object_type: string;
  from_object_id: string;
  from_port?: string | null;
  to_object_type: string;
  to_object_id: string;
  to_port?: string | null;
  route_points: Array<{ x: number; y: number; z: number; floor_id: string }>;
  length_m: number;
  routing_mode: 'auto' | 'manual';
  cable_size_sqmm?: number | null;
  conductor_material: string;
  voltage_drop_pct?: number | null;
  ampacity_a?: number | null;
  tray_id?: string | null;
  conduit_id?: string | null;
  floor_id: string;
  is_valid: boolean;
  validation_notes?: string | null;
  /** Horizontal run / vertical drop / floors crossed. Absent on routes created before multi-floor routing. */
  route_breakdown?: CableRouteBreakdown | null;
}

/** Design Studio V2 Phase 5 — derived on demand from CableRoute rows, not persisted. See GET /:id/electrical-graph. */
export interface ElectricalGraphNode {
  id: string;
  type: string;
  objectId: string;
  label: string;
  connected: boolean;
}
export interface ElectricalGraphEdge {
  id: string;
  fromNodeId: string;
  toNodeId: string;
  voltageType: string;
  cableType: string;
  lengthM: number;
  cableSizeSqmm: number | null;
  isValid: boolean;
}
/**
 * Logical electrical topology (ElectricalModel v2 — GET /:id/electrical-graph). Mirrors backend-src/src/services/electricalModel.ts.
 * `nodes`/`edges` above are the physical (one-per-cable-route) layer; `topology` is the expected chain
 * PV panel group -> String -> DCDB -> MPPT -> Inverter -> ACDB -> Main panel -> Meter -> Grid.
 * An 'implied' node / 'inferred' edge is a schematic assumption, never proof that equipment or a cable exists;
 * only `physical === true` edges are real cable.
 */
export type ElectricalNodeRole = 'panel_group' | 'string' | 'dcdb' | 'mppt' | 'inverter' | 'acdb' | 'main_panel' | 'meter' | 'grid';
export type ElectricalNodeStatus = 'configured' | 'implied' | 'invalid';
export type ElectricalEdgeStatus = 'routed' | 'unrouted' | 'inferred' | 'invalid' | 'internal';

export interface ElectricalTopologyNode {
  id: string;
  role: ElectricalNodeRole;
  status: ElectricalNodeStatus;
  label: string;
  objectType: 'string' | 'inverter' | 'obstacle' | null;
  objectId: string | null;
  inverterId: string | null;
  mpptIndex: number | null;
  connected: boolean;
  meta: Record<string, any>;
}

export interface ElectricalTopologyEdge {
  id: string;
  fromNodeId: string;
  toNodeId: string;
  /** e.g. 'string>mppt', 'inverter>acdb' */
  kind: string;
  medium: 'dc' | 'ac' | 'internal';
  status: ElectricalEdgeStatus;
  basis: 'configured' | 'inferred';
  physical: boolean;
  routeIds: string[];
  sharedRoute: boolean;
  lengthM: number | null;
  cableSizeSqmm: number | null;
  /** 'copper' | 'aluminium' | 'mixed' | null (unknown). */
  conductorMaterial?: string | null;
  /** Cable runs behind this connection (a string has a + and a - home run); lengthM is the sum. */
  cableCount?: number;
  /** Summed over the runs; null when any run has no recorded breakdown. */
  horizontalM?: number | null;
  verticalM?: number | null;
  via?: string | null;
  reasons: string[];
}

export interface ElectricalIssue {
  code: string;
  severity: 'error' | 'warning' | 'info';
  message: string;
  nodeIds?: string[];
  edgeIds?: string[];
  routeIds?: string[];
  objectIds?: string[];
  count?: number;
}

export interface ElectricalModelSummary {
  panels: number;
  panelsInStrings: number;
  strings: number;
  inverters: number;
  mpptNodes: number;
  cableRoutes: number;
  nodes: Record<ElectricalNodeStatus, number>;
  edges: Record<ElectricalEdgeStatus, number>;
  issues: Record<'error' | 'warning' | 'info', number>;
  equipment: Record<'dcdb' | 'acdb' | 'main_panel' | 'meter' | 'grid', { configured: number; implied: number }>;
  fullyConfigured: boolean;
}

export interface ElectricalGraph {
  nodes: ElectricalGraphNode[];
  edges: ElectricalGraphEdge[];
  /** ElectricalModel v2 additions — absent on a backend that predates the model. */
  version?: 2;
  topology?: { nodes: ElectricalTopologyNode[]; edges: ElectricalTopologyEdge[] };
  issues?: ElectricalIssue[];
  summary?: ElectricalModelSummary;
}

/** Solar Irradiance & Roof Heat-Map. */
export type IrradianceAnalysisMode = 'instant' | 'day' | 'monthly' | 'annual';

export interface IrradianceCell {
  x: number;
  y: number;
  lat: number;
  lng: number;
  /** Instant mode — W/m^2 at the requested date+hour. */
  irradianceWm2?: number;
  /** Day mode — kWh/m^2 for the requested date. */
  dayIrradiationKwhM2?: number;
  /** Monthly/annual mode — kWh/m^2 summed over the requested month or full year. */
  annualIrradiationKwhM2?: number;
  directWm2?: number;
  diffuseWm2?: number;
  /** 0-1: fraction of considered daylight hours this point's direct sun was obstacle-blocked. */
  shadowFactor: number;
  /** Instant mode — 0-1 whole-day irradiation loss along the sun's path; drives the heat-map colour so Current Time shows the same shadow arc as annual. */
  pathLoss?: number;
  /** 0-1: fraction of the upper sky hemisphere visible from this point after obstacle occlusion. 1.0 = open sky (full diffuse reaches the cell); 0.5 = half the hemisphere blocked by a tall nearby obstacle (diffuse halved). Multiplies the isotropic diffuse term in the annual integration. */
  skyVisibility?: number;
  /** True when the point sits inside an obstacle footprint — drawn on the heat map but excluded from stats and per-panel averages. */
  obstructed?: boolean;
}

export interface IrradianceAnalysis {
  id: string;
  design_id: string;
  roof_id: string;
  analysis_type: IrradianceAnalysisMode;
  data_source: string;
  analysis_date?: string | null;
  analysis_hour?: number | null;
  grid_cell_size_m: number;
  latitude: number;
  longitude: number;
  cells: IrradianceCell[];
  stats: { min: number; max: number; avg: number; metric: string; roofAreaM2?: number; usableAreaM2?: number; cellCount?: number; requestedGridCellSizeM?: number };
  created_at?: string;
  updated_at?: string;
}

export interface SolarDesign {
  id: string;
  tenant_id: string;
  customer_id?: string | null;
  site_survey_id?: string | null;
  opportunity_id?: string | null;
  design_number: string;
  /** Editable SLD title-block / drawing information (Partial<SldSheetMeta>); null/absent = derived defaults. */
  sld_metadata?: Record<string, any> | null;
  name?: string;
  address?: string;
  latitude?: number | null;
  longitude?: number | null;
  north_offset_deg: number;
  total_area_sqft?: number | null;
  usable_area_sqft?: number | null;
  panel_model_id?: string | null;
  panel_wattage: number;
  panel_width_m: number;
  panel_height_m: number;
  /** Which way round the module is placed: portrait = short side across the row, landscape = long side across. width/height above are the placed size. */
  panel_layout?: 'portrait' | 'landscape';
  /** Catalogue code (solar_panel_master.code) of the chosen module, or null for a custom size. */
  panel_master_code?: string | null;
  row_spacing_m: number;
  setback_m: number;
  tilt_deg: number;
  structure_height_m: number;
  orientation: string;
  system_capacity_kw?: number | null;
  annual_generation_kwh?: number | null;
  roof_utilization_pct?: number | null;
  design_status: string;
  bom_id?: string | null;
  created_at?: string;
  updated_at?: string;
  floors?: SolarDesignFloor[];
  roofs?: SolarDesignRoof[];
  obstacles?: SolarDesignObstacle[];
  panels?: SolarDesignPanel[];
  structures?: SolarDesignStructure[];
  inverters?: SolarDesignInverter[];
  strings?: SolarDesignString[];
  cableTrays?: SolarDesignCableTray[];
  conduits?: SolarDesignConduit[];
  cableRoutes?: SolarDesignCableRoute[];
  equipment?: SolarDesignEquipment[];
}

export interface MonthlyGeneration {
  month: number;
  generationKwh: number;
  dailyAverageKwh?: number;
  peakSunHours?: number;
  shadingLossPct: number;
}

export interface DailyGeneration {
  date: string;
  month: number;
  generationKwh: number;
  peakSunHours: number;
  shadingLossPct: number;
}

export interface SimulationResult {
  panelAzimuthDeg: number;
  systemCapacityKw: number;
  days: DailyGeneration[];
  months: MonthlyGeneration[];
  annualGenerationKwh: number;
  annualPeakSunHoursAvg: number;
  /** Where irradiance came from: real PVGIS hourly TMY, or the clear-sky fallback. Absent on a simulation reloaded from saved daily rows. */
  weatherSource?: 'pvgis_tmy' | 'clear_sky';
}

export interface FinancialAnalysis {
  assumptions: { costPerKw: number; tariffPerKwh: number; tariffEscalationPct: number; degradationPct: number; lifetimeYears: number };
  systemCostInr: number;
  firstYearSavingsInr: number;
  paybackYears: number | null;
  lifetimeSavingsInr: number;
  lifetimeNetSavingsInr: number;
  annualCo2OffsetKg: number;
  lifetimeCo2OffsetTonnes: number;
}

export const WALL_TYPES = [
  { value: 'parapet', label: 'Parapet' },
  { value: 'railing', label: 'Railing' },
  { value: 'wall', label: 'Full Wall' },
  { value: 'none', label: 'None (open edge)' },
];

export const OBSTACLE_TYPES = [
  { value: 'water_tank', label: 'Water Tank' },
  { value: 'staircase', label: 'Staircase / Mumty' },
  { value: 'hvac', label: 'HVAC / AC Outdoor Unit' },
  { value: 'lift_room', label: 'Lift Room' },
  { value: 'chimney', label: 'Chimney / Vent' },
  { value: 'solar_heater', label: 'Solar Water Heater' },
  { value: 'parapet_structure', label: 'Parapet Structure' },
  { value: 'electrical_equipment', label: 'Electrical Equipment' },
  { value: 'existing_solar_panels', label: 'Existing Solar Panels' },
  { value: 'tree', label: 'Tree' },
  { value: 'walkway', label: 'Walkway / Maintenance Access' },
  { value: 'other', label: 'Other' },
];

export const ORIENTATIONS = [
  { value: 'south', label: 'South' },
  { value: 'south_east', label: 'South-East' },
  { value: 'south_west', label: 'South-West' },
  { value: 'east', label: 'East' },
  { value: 'west', label: 'West' },
  { value: 'north_east', label: 'North-East' },
  { value: 'north_west', label: 'North-West' },
  { value: 'north', label: 'North' },
];

/** Compass bearing (0=N, 90=E, 180=S, 270=W) for each ORIENTATIONS preset — used for the "Panel Azimuth" readout (PDF §11). */
export const ORIENTATION_AZIMUTH_DEG: Record<string, number> = {
  north: 0,
  north_east: 45,
  east: 90,
  south_east: 135,
  south: 180,
  south_west: 225,
  west: 270,
  north_west: 315,
};

/** One design-derived BOM line — see designBomCalculator.service.ts (backend) for how quantity/calculation are produced. */
export interface BomLineItem {
  id: string;
  bom_id: string;
  category_code: string | null;
  component: string;
  description: string | null;
  /** The auditable numeric trace, e.g. "89 panels / 10 per string = 9 strings" — answers "why is this number X". */
  calculation: string | null;
  product_id: string | null;
  make: string | null;
  quantity: number;
  unit: string;
  unit_price: number;
  total_price: number;
  quantity_source: '3D_DESIGN' | 'ELECTRICAL_DESIGN' | 'STANDARD_RULE' | 'USER_ENTERED';
  rule_source: 'INDUSTRY_DEFAULT' | 'COMPANY_RULE' | null;
  review_required: boolean;
  sort_order: number;
}

export interface DesignBom {
  id: string;
  bom_number: string;
  total_cost: number;
  status: string;
  lineItems: BomLineItem[];
}


// ─── Customer proposal (6/7-page PDF) ───
export type ProposalCustomerType = 'residential' | 'commercial' | 'industrial';
export interface ProposalCaseStudy { id: string; name: string; capacity: string; category: ProposalCustomerType; imagePath?: string | null; isDefault: boolean }
export interface ProposalSettings {
  profile: { stats: Array<{ value: string; label: string }>; narrative: string[]; caseStudies: ProposalCaseStudy[] };
  assumptions: { losses: { soilingPct: number; wiringPct: number; mismatchPct: number; inverterEfficiencyPct: number }; degradationPctPerYear: number; lifetimeYears: number; windSpeedKmph: number };
  environment: { gridFactorKgPerKwh: number; coalKgPerKwh: number; kgCo2PerTreeYear: number; kgCo2PerKm: number; tonnesCo2PerForestAcreYear: number; kgCo2PerLitrePetrol: number };
  commercial: {
    includeByDefault: boolean;
    costPerKwp: number | null;
    tariffPerKwh: number;
    tariffEscalationPct: number;
    gstPct: number;
    omPctPerYear: number;
    subsidy: { enabled: boolean; schemeName: string; appliesTo: ProposalCustomerType[]; slabs: Array<{ fromKw: number; toKw: number; perKw: number }>; maxAmount: number | null };
  };
  texts: { mountingDescription: string; inverterNote: string; moduleFallbackName: string; thankYouLine: string };
  links: { validityDays: number };
}
export interface ProposalDefaults {
  settings: ProposalSettings;
  kwp: number;
  customerName: string;
  customerEmail: string;
  customerType: ProposalCustomerType;
  bomTotal: number | null;
  suggestedGrossCost: number | null;
  subsidyPreview: number;
  systemLossPct: number;
  link: { active: boolean; expiresAt: string; viewCount: number; lastViewedAt: string | null } | null;
  shareable: boolean;
}
export interface ProposalHistoryRow { id: string; customer_name: string | null; capacity_kwp: number | null; annual_kwh: number | null; sent_to: string | null; sent_at: string | null; created_at: string; file_size_bytes: number | null }
export interface GenerateProposalPayload {
  images: Partial<Record<'hero' | 'qr' | 'summerShadows' | 'winterShadows' | 'heatmap' | 'solarAccess', string>>;
  /** Text under the shadow pictures, e.g. "9:00 AM & 5:00 PM" — the hours really used for each. */
  captions?: { summerShadowTimes?: string; winterShadowTimes?: string };
  customerName?: string;
  caseStudyIds?: string[] | null;
  overrides?: Partial<ProposalSettings> | Record<string, unknown>;
  commercial?: { include: boolean; customerType?: ProposalCustomerType; grossCost?: number | null; tariffPerKwh?: number | null; gstPct?: number | null; subsidyAmount?: number | null };
  send?: { to: string; cc?: string; message?: string };
}

// ── Surrounding buildings (OpenStreetMap footprints; same data the backend shadow engine ray-casts) ──
export type SurroundingHeightSource = 'user_verified' | 'tiles_geometry' | 'osm_height' | 'building_levels_estimate' | 'default_estimate';
export type SurroundingObjectType = 'building' | 'tree' | 'wall' | 'structure' | 'utility_pole' | 'vehicle' | 'road' | 'unknown';

export interface SurroundingBuilding {
  id: string;
  type: SurroundingObjectType;
  /** Provider of the footprint geometry. */
  source: 'openstreetmap';
  /** Roof-local metres around the active roof's centroid: x = east, y = north (same frame as roofLocal / obstacles). */
  footprint: Array<{ x: number; y: number }>;
  heightM: number;
  heightSource: SurroundingHeightSource;
  confidence: number;
  levels: number | null;
  distanceM: number;
  /** Within the shadow radius → participates in the heat-map / simulation ray-casting. */
  inShadowRadius: boolean;
  /** inShadowRadius AND a shadow-casting type — what the analysis actually uses. */
  includedInAnalysis: boolean;
  confidenceLabel?: 'High' | 'Medium' | 'Low';
}

export interface SurroundingsData {
  buildings: SurroundingBuilding[];
  config: { visualRadiusM: number; shadowRadiusM: number; floorHeightM: number; defaultHeightM: number } | null;
  roofElevationM?: number;
  disabled?: boolean;
  origin?: LatLng;
  /** Provider/time of the last 3D Tiles height sampling for this roof, if any. */
  tileProvider?: string | null;
  tileSampledAt?: string | null;
}

// ── User-marked surrounding buildings ("Add Surrounding Building") ──
export type SiteBuildingType = 'general' | 'temple' | 'church' | 'mosque' | 'residential' | 'commercial' | 'industrial' | 'institutional' | 'other';
export const SITE_BUILDING_TYPES: Array<{ value: SiteBuildingType; label: string }> = [
  { value: 'general', label: 'General Building' },
  { value: 'temple', label: 'Temple' },
  { value: 'church', label: 'Church' },
  { value: 'mosque', label: 'Mosque' },
  { value: 'other', label: 'Other Building' },
  // Older marks keep their label:
  { value: 'residential', label: 'Residential' },
  { value: 'commercial', label: 'Commercial' },
  { value: 'industrial', label: 'Industrial' },
  { value: 'institutional', label: 'Institutional' },
];

/** Independent 3D object: closed footprint (lat/lng, >= 3 corners) extruded by height. Heights/elevation are metres (the UI converts from ft). */
export interface SiteBuilding {
  id: string;
  design_id: string;
  name: string;
  building_type: SiteBuildingType;
  /** Always 'surrounding_building' (these live in their own collection, never in obstacles); `subtype` repeats building_type. */
  classification?: 'surrounding_building';
  subtype?: string;
  footprint: LatLng[];
  height_m: number;
  /** Base elevation relative to the design's ground level. */
  elevation_m: number;
}

// ── 3D Shadows playback: the whole day's instantaneous shading, computed once by the backend (same ray-caster as the heat-map) ──
export interface ShadeTimelineFrame {
  /** Solar time in hours (e.g. 8.25). */
  timeHr: number;
  sunElevationDeg: number;
  sunAzimuthDeg: number;
  /** One char per cell: '1' = direct sun to this cell is blocked by an obstacle, '0' = open / sun below the horizon. */
  blocked: string;
  /** Per-cell W/m² on the roof plane. Blocked cells have direct 0 but keep diffuse. */
  directWm2: number[];
  diffuseWm2: number[];
  /** W/m² an unshaded, clear-sky roof point would get now — reference for the shade colouring. */
  referenceWm2?: number;
}
export interface ShadeTimeline {
  date: string;
  cells: Array<{ x: number; y: number; obstructed?: boolean }>;
  gridCellSizeM: number;
  frames: ShadeTimelineFrame[];
}

/** One alternative route for a cable, from POST /cable-routes/suggest. Nothing is saved until the user picks one. */
export interface RouteSuggestion {
  id: string;
  label: string;
  reason: string;
  recommended: boolean;
  /** The riser stands on a front (panel-facing) wall — offered only as an explicit choice. */
  usesFrontWall: boolean;
  riser: { x: number; y: number } | null;
  routePoints: Array<{ x: number; y: number; z: number; floor_id: string }>;
  lengthM: number;
  horizontalM: number;
  verticalM: number;
  bends: number;
  isValid: boolean;
  validationNotes: string | null;
  cable_size_sqmm: number;
  voltage_drop_pct: number;
  ampacity_a: number;
  sizing_valid: boolean;
}
