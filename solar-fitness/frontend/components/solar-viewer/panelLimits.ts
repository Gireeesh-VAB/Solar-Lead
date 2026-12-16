// Feeds panelGeometry.ts the check's usable roof area and panels, in the
// frame the 3D view draws in: metres east/north of the average of the roof
// outline's corners (adapter/toViewerModel.ts). Viewer panel ids are
// "panel-<position in context.panels>".
import type { ViewerContext } from "./api";
import { makePanelMoveLimiter, type PanelMoveLimiter, type RegionPolygon } from "./panelGeometry";
import { polygonCentroidLatLng, toLocalMeters } from "./vab/geo";

/** Undefined when the backend sent no usable area: the view then lets the
 *  drag run and the backend decides when the move is saved. */
export function buildPanelMoveLimiter(context: ViewerContext): PanelMoveLimiter | undefined {
  const area = context.usableArea ?? [];
  if (area.length === 0 || context.boundary.length === 0) return undefined;
  const origin = polygonCentroidLatLng(context.boundary);
  const region: RegionPolygon[] = area.map((polygon) => polygon.map((ring) => toLocalMeters(ring, origin)));
  const panels = context.panels.map((panel, position) => ({
    id: `panel-${position}`,
    corners: toLocalMeters(panel.corners.slice(0, 4), origin),
  }));
  return makePanelMoveLimiter(region, panels);
}
