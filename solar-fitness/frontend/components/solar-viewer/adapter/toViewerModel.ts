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
} from "../vab/types";
import type { DayTimeline, RoofHeatmap } from "@/components/shadow-analysis/api";
import type { ViewerContext } from "../api";

const ROOF_ID = "roof";
const DESIGN_ID = "check";
/** The viewer draws the roof slab at least this thick, on top of `elevation`. */
const SLAB_M = 0.15;
/** Height of a panel's low edge above the roof: on tilted racks / lying on a roof plane. */
const RACK_LEG_M = 0.3;
const FLUSH_LEG_M = 0.1;
const SQFT_PER_M2 = 10.7639;
/** An outline filling at least this much of its bounding rectangle is drawn as that rectangle. */
const RECTANGLE_FILL = 0.85;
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

/** One packed panel. Position, size and direction follow the drawn outline:
 *  corner 0 to corner 1 runs along the slope, and the end nearer the stated
 *  azimuth is the low one. */
function toPanel(
  panel: ViewerContext["panels"][number],
  index: number,
  origin: { lat: number; lng: number },
  watts: number,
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
  const filled = polygonArea(local) / Math.max(rect.width * rect.length, 1e-6);
  const asRectangle = filled >= RECTANGLE_FILL;
  return {
    id: obstacle.id,
    design_id: DESIGN_ID,
    roof_id: ROOF_ID,
    type: vabObstacleType(obstacle.type),
    geometry: asRectangle ? toLatLng([{ x: rect.cx, y: rect.cy }], origin)[0] : obstacle.polygon,
    height: obstacle.heightM,
    width: rect.width,
    length: rect.length,
    rotation_deg: asRectangle ? rect.rotationDeg : 0,
    clearance_m: 0,
    source: "manual",
    is_confirmed: true,
  };
}

/** Null when there is no roof outline to build on. */
export function toViewerModel(context: ViewerContext, buildingHeightM: number): ViewerModel | null {
  if (context.status !== "ok" || context.boundary.length < 3) return null;
  const origin = polygonCentroidLatLng(context.boundary);
  const watts = context.panelWatts ?? 0;
  const built = context.panels
    .map((panel, i) => toPanel(panel, i, origin, watts))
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
  const misaligned = built.filter((p) => p.misaligned).length;
  if (misaligned) {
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
      area_sqft: polygonArea(toLocalMeters(context.boundary, origin)) * SQFT_PER_M2,
      azimuth: panelAzimuthDeg,
      tilt: 0,
      elevation: Math.max(0.5, buildingHeightM - SLAB_M),
      parapet_height_m: 0,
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
    structureHeightM: racked ? RACK_LEG_M : FLUSH_LEG_M,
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
