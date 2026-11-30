// Turns Solar-Lead's data into the shapes the copied VAB viewer expects.
// Pure functions: no network, no React. Tests: adapter.test.mjs.
//
// Frame: metres east (x) and north (y) of the average of the roof outline's
// corners, the same frame the viewer builds and the backend's shadow analysis
// uses, so heat-map cells line up.
import { polygonCentroidLatLng, toLatLng, toLocalMeters } from "../vab/geo";
import { orientedBoundingRect } from "../vab/planRotate";
import type {
  IrradianceAnalysis,
  ShadeTimeline,
  SolarDesignObstacle,
  SolarDesignPanel,
  SolarDesignRoof,
  SolarDesignRoofWall,
} from "../vab/types";
import type { DayTimeline, RoofHeatmap } from "@/components/shadow-analysis/api";
import type { ViewerContext } from "../api";

const ROOF_ID = "roof";
const DESIGN_ID = "check";
/** The viewer draws the roof slab at least this thick, on top of `elevation`. */
const SLAB_M = 0.15;
/** The parapet wall drawn round every roof. A typical size: the check's data
 *  does not say how high or thick the real one is. */
export const PARAPET_HEIGHT_M = 1.0;
export const PARAPET_THICKNESS_M = 0.15;
/** Height of a panel's low edge above the roof: on tilted racks (the backend
 *  says how high; this stands in if it does not) / lying on a roof plane. */
const RACK_LEG_M = 1.2;
const FLUSH_LEG_M = 0.1;
const SQFT_PER_M2 = 10.7639;
/** An outline gets a detailed model only if no side of its bounding rectangle
 *  strays further than this from it. Any other outline is drawn exactly, so an
 *  object never reaches into the panels around it. */
const RECTANGLE_TOLERANCE_M = 0.1;
/** Always drawn as their outline: the viewer's model reaches well past its own
 *  footprint (steps outside a staircase, the long coping of a parapet). */
const OUTLINE_ONLY = new Set(["staircase", "parapet_structure"]);
/** Round models, sized from one side, so only a nearly square footprint suits
 *  them. The value shrinks the model to keep it on that footprint. */
const ROUND_MODEL_SCALE: Record<string, number> = { water_tank: 1, tree: 1 / 1.1 };
const NEARLY_SQUARE = 0.85;
const SLOPED_DEG = 10;
const MISALIGNED_DEG = 10;

/** Solar-Lead obstacle types whose VAB name differs. */
const VAB_TYPE: Record<string, string> = {
  hvac_unit: "hvac",
  solar_water_heater: "solar_heater",
  parapet: "parapet_structure",
  existing_solar_panel: "existing_solar_panels",
  vent: "chimney",
  antenna: "other",
};
const SAME_NAME = new Set([
  "water_tank",
  "staircase",
  "lift_room",
  "chimney",
  "electrical_equipment",
  "tree",
  "walkway",
  "other",
]);

export function vabObstacleType(type: string | null): string {
  if (!type) return "other";
  return VAB_TYPE[type] ?? (SAME_NAME.has(type) ? type : "other");
}

export interface ViewerModel {
  roof: SolarDesignRoof;
  obstacles: SolarDesignObstacle[];
  panels: SolarDesignPanel[];
  panelWidthM: number;
  panelHeightM: number;
  latitude: number;
  panelAzimuthDeg: number;
  structureHeightM: number;
  /** Things the picture simplifies, to show under it. */
  notes: string[];
}

const mod360 = (deg: number) => ((deg % 360) + 360) % 360;
const angleBetween = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);
const median = (values: number[], fallback: number) => {
  if (!values.length) return fallback;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
};

function polygonArea(points: { x: number; y: number }[]): number {
  let twice = 0;
  points.forEach((p, i) => {
    const q = points[(i + 1) % points.length];
    twice += p.x * q.y - q.x * p.y;
  });
  return Math.abs(twice) / 2;
}

type Point = { x: number; y: number };

function distanceToOutline(p: Point, outline: Point[]): number {
  return Math.min(
    ...outline.map((a, i) => {
      const b = outline[(i + 1) % outline.length];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const along = ((p.x - a.x) * dx + (p.y - a.y) * dy) / Math.max(dx * dx + dy * dy, 1e-12);
      const t = Math.min(1, Math.max(0, along));
      return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
    }),
  );
}

/** True when every side of the rectangle runs along the outline. */
function isRectangle(outline: Point[], rect: ReturnType<typeof orientedBoundingRect>): boolean {
  const turn = (rect.rotationDeg * Math.PI) / 180;
  const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => {
    const x = (u * rect.width) / 2;
    const y = (v * rect.length) / 2;
    return {
      x: rect.cx + x * Math.cos(turn) - y * Math.sin(turn),
      y: rect.cy + x * Math.sin(turn) + y * Math.cos(turn),
    };
  });
  return corners.every((a, i) => {
    const b = corners[(i + 1) % 4];
    const steps = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / RECTANGLE_TOLERANCE_M) || 1;
    return Array.from({ length: steps }, (_, step) => ({
      x: a.x + ((b.x - a.x) * step) / steps,
      y: a.y + ((b.y - a.y) * step) / steps,
    })).every((p) => distanceToOutline(p, outline) <= RECTANGLE_TOLERANCE_M);
  });
}

/** One wall along each edge of the roof outline, standing on the roof. */
function toParapetWalls(
  boundary: ViewerContext["boundary"],
  local: { x: number; y: number }[],
): SolarDesignRoofWall[] {
  // +1 when the corners run anticlockwise, which decides which side is outside.
  const twiceArea = local.reduce((sum, p, i) => {
    const q = local[(i + 1) % local.length];
    return sum + p.x * q.y - q.x * p.y;
  }, 0);
  const winding = twiceArea >= 0 ? 1 : -1;
  return local.map((p, i) => {
    const next = (i + 1) % local.length;
    const dx = local[next].x - p.x;
    const dy = local[next].y - p.y;
    return {
      id: `parapet-${i}`,
      roof_id: ROOF_ID,
      edge_index: i,
      start_point: boundary[i],
      end_point: boundary[next],
      length_m: Math.hypot(dx, dy),
      azimuth_deg: mod360((Math.atan2(winding * dy, -winding * dx) * 180) / Math.PI),
      height_m: PARAPET_HEIGHT_M,
      thickness_m: PARAPET_THICKNESS_M,
      wall_type: "parapet",
    };
  });
}

/** One packed panel. Position, size and direction follow the drawn outline:
 *  corner 0 to corner 1 runs along the slope, and the end nearer the stated
 *  azimuth is the low one. */
function toPanel(
  panel: ViewerContext["panels"][number],
  index: number,
  origin: { lat: number; lng: number },
  watts: number,
  rackLegM: number,
): { panel: SolarDesignPanel; facing: number; misaligned: boolean } | null {
  const [c0, c1, c2, c3] = toLocalMeters(panel.corners.slice(0, 4), origin);
  const slope = { x: c1.x - c0.x, y: c1.y - c0.y };
  const planLength = Math.hypot(slope.x, slope.y);
  const width = Math.hypot(c2.x - c1.x, c2.y - c1.y);
  if (planLength < 0.01 || width < 0.01) return null;

  const along = mod360((Math.atan2(slope.x, slope.y) * 180) / Math.PI); // compass bearing c0 -> c1
  const stated = panel.azimuthDeg ?? mod360(along + 180);
  const facing = angleBetween(along, stated) < angleBetween(along + 180, stated) ? along : mod360(along + 180);
  const tilt = panel.tiltDeg;
  return {
    facing,
    misaligned: angleBetween(facing, stated) > MISALIGNED_DEG,
    panel: {
      id: `panel-${index}`,
      design_id: DESIGN_ID,
      roof_id: ROOF_ID,
      x: (c0.x + c1.x + c2.x + c3.x) / 4,
      y: (c0.y + c1.y + c2.y + c3.y) / 4,
      z: 0,
      // The viewer turns a panel anticlockwise from facing north.
      rotation: mod360(360 - facing),
      tilt,
      orientation: "custom",
      wattage: watts,
      is_manual: false,
      width_m: width,
      height_m: planLength / Math.max(Math.cos((tilt * Math.PI) / 180), 0.1),
      front_leg_m: panel.segmentIndex === null ? rackLegM : FLUSH_LEG_M,
    },
  };
}

function toObstacle(
  obstacle: ViewerContext["obstacles"][number],
  origin: { lat: number; lng: number },
): SolarDesignObstacle | null {
  if (obstacle.polygon.length < 3) return null;
  const local = toLocalMeters(obstacle.polygon, origin);
  const rect = orientedBoundingRect(local);
  const type = vabObstacleType(obstacle.type);
  const roundScale = ROUND_MODEL_SCALE[type];
  const shorter = Math.min(rect.width, rect.length);
  const asModel =
    !OUTLINE_ONLY.has(type) &&
    (roundScale === undefined || shorter >= NEARLY_SQUARE * Math.max(rect.width, rect.length)) &&
    isRectangle(local, rect);
  const side = asModel && roundScale !== undefined ? shorter * roundScale : null;
  return {
    id: obstacle.id,
    design_id: DESIGN_ID,
    roof_id: ROOF_ID,
    type,
    geometry: asModel ? toLatLng([{ x: rect.cx, y: rect.cy }], origin)[0] : obstacle.polygon,
    height: obstacle.heightM,
    width: side ?? rect.width,
    length: side ?? rect.length,
    rotation_deg: asModel ? rect.rotationDeg : 0,
    clearance_m: 0,
    source: "manual",
    is_confirmed: true,
  };
}

/** Null when there is no roof outline to build on. */
export function toViewerModel(context: ViewerContext, buildingHeightM: number): ViewerModel | null {
  if (context.status !== "ok" || context.boundary.length < 3) return null;
  const origin = polygonCentroidLatLng(context.boundary);
  const roofLocal = toLocalMeters(context.boundary, origin);
  const watts = context.panelWatts ?? 0;
  const rackLegM = context.rackFrontLegM ?? RACK_LEG_M;
  const built = context.panels
    .map((panel, i) => toPanel(panel, i, origin, watts, rackLegM))
    .filter((p): p is NonNullable<typeof p> => p !== null);

  const racked = context.panels.some((p) => p.segmentIndex === null);
  const sumX = built.reduce((s, p) => s + Math.sin((p.facing * Math.PI) / 180), 0);
  const sumY = built.reduce((s, p) => s + Math.cos((p.facing * Math.PI) / 180), 0);
  const panelAzimuthDeg =
    built.length && Math.hypot(sumX, sumY) > 1e-6 ? mod360((Math.atan2(sumX, sumY) * 180) / Math.PI) : 180;

  const notes: string[] = [];
  if (context.panels.some((p) => p.segmentIndex !== null && p.tiltDeg > SLOPED_DEG)) {
    notes.push("Sloped roof parts are drawn as one flat roof, with each panel at its real tilt and direction.");
  }
  // A nearly flat panel tied to a roof segment comes from the earlier packing;
  // flat roofs now get racks.
  const oldFlat = context.panels.filter((p) => p.segmentIndex !== null && p.tiltDeg <= SLOPED_DEG).length;
  const misaligned = built.filter((p) => p.misaligned).length;
  if (oldFlat) {
    notes.push(
      `${oldFlat} panel(s) were laid out lying on the roof by an earlier version. Run the assessment again to stand them on raised racks facing south.`,
    );
  } else if (misaligned) {
    notes.push(
      `${misaligned} panel(s) were laid out at the wrong angle by an earlier version. Run the assessment again to correct them.`,
    );
  }

  return {
    roof: {
      id: ROOF_ID,
      design_id: DESIGN_ID,
      roof_section: "Roof",
      polygon: context.boundary,
      area_sqft: polygonArea(roofLocal) * SQFT_PER_M2,
      azimuth: panelAzimuthDeg,
      tilt: 0,
      elevation: Math.max(0.5, buildingHeightM - SLAB_M),
      // Stays 0: the viewer also uses this as the roof slab's thickness. The
      // wall itself comes from `walls`.
      parapet_height_m: 0,
      walls: toParapetWalls(context.boundary, roofLocal),
      sort_order: 0,
      roof_type: "flat_rcc",
    },
    obstacles: context.obstacles
      .map((o) => toObstacle(o, origin))
      .filter((o): o is SolarDesignObstacle => o !== null),
    panels: built.map((p) => p.panel),
    panelWidthM: median(built.map((p) => p.panel.width_m!), 1.045),
    panelHeightM: median(built.map((p) => p.panel.height_m!), 1.879),
    latitude: origin.lat,
    panelAzimuthDeg,
    structureHeightM: racked ? rackLegM : FLUSH_LEG_M,
    notes,
  };
}

export function toViewerHeatmap(heatmap: RoofHeatmap): IrradianceAnalysis | null {
  if (heatmap.status !== "ok") return null;
  return {
    id: `${heatmap.mode}-${heatmap.date ?? "year"}`,
    design_id: DESIGN_ID,
    roof_id: ROOF_ID,
    analysis_type: heatmap.mode,
    data_source: heatmap.weatherSource,
    analysis_date: heatmap.date,
    analysis_hour: heatmap.hour,
    grid_cell_size_m: heatmap.gridCellSizeM,
    latitude: heatmap.originLat,
    longitude: heatmap.originLng,
    cells: heatmap.cells,
    stats: heatmap.stats,
  };
}

export function toViewerTimeline(timeline: DayTimeline): ShadeTimeline | null {
  if (timeline.status !== "ok") return null;
  const { date, cells, gridCellSizeM, frames } = timeline;
  return { date, cells, gridCellSizeM, frames };
}
