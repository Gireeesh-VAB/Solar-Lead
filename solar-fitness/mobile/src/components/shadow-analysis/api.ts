// Types and calls for the shadow analysis endpoints
// (backend: solarfit/routers/app_shadow.py).
import { apiFetch } from "@/lib/api/fetchClient";

export type ShadingStatus = "ok" | "no_data" | "no_layout" | "not_available";

export interface ShadingReport {
  status: ShadingStatus;
  reason: string | null;
  weatherSource: "pvgis_tmy" | "clear_sky" | null;
  panelCount: number;
  totalPanelCount: number;
  annualLossPct: number | null;
  obstacleLossPct: number | null;
  rowLossPct: number | null;
  affectedPanels: number;
  monthlyLossPct: number[];
  panels: { index: number; lossPct: number }[];
  obstacles: { id: string; type: string | null; heightM: number; lossPct: number }[];
  unshadedKwhPerM2: number | null;
  warnings: string[];
}

export interface RoofIrradianceCell {
  x: number;
  y: number;
  lat: number;
  lng: number;
  irradianceWm2?: number;
  dayIrradiationKwhM2?: number;
  annualIrradiationKwhM2?: number;
  directWm2?: number;
  diffuseWm2?: number;
  shadowFactor: number;
  pathLoss?: number;
  skyVisibility?: number;
  obstructed?: boolean;
}

export type HeatmapMode = "instant" | "day" | "monthly" | "annual";

export type RoofHeatmap =
  | { status: "no_data" | "not_available"; reason: string }
  | {
      status: "ok";
      mode: HeatmapMode;
      date: string | null;
      hour: number | null;
      weatherSource: "pvgis_tmy" | "clear_sky";
      gridCellSizeM: number;
      originLat: number;
      originLng: number;
      cells: RoofIrradianceCell[];
      stats: {
        min: number;
        max: number;
        avg: number;
        metric: string;
        roofAreaM2: number;
        usableAreaM2: number;
        cellCount: number;
        requestedGridCellSizeM: number;
      };
    };

export type DayTimeline =
  | { status: "no_data"; reason: string }
  | {
      status: "ok";
      date: string;
      weatherSource: "pvgis_tmy" | "clear_sky";
      gridCellSizeM: number;
      originLat: number;
      originLng: number;
      cells: { x: number; y: number; obstructed?: boolean }[];
      frames: {
        timeHr: number;
        sunElevationDeg: number;
        sunAzimuthDeg: number;
        blocked: string;
        directWm2: number[];
        diffuseWm2: number[];
        referenceWm2: number;
      }[];
    };

export function getShadingReport(checkId: string): Promise<ShadingReport> {
  return apiFetch(`/app/checks/${checkId}/shading`);
}

export function getRoofHeatmap(
  checkId: string,
  options: { mode: HeatmapMode; date?: string; hour?: number },
): Promise<RoofHeatmap> {
  return apiFetch(`/app/checks/${checkId}/shading/heatmap`, { query: { ...options } });
}

export function getDayTimeline(checkId: string, date: string): Promise<DayTimeline> {
  return apiFetch(`/app/checks/${checkId}/shading/day-timeline`, { query: { date } });
}
