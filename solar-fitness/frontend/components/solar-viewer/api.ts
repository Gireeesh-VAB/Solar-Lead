// Types and calls for the 3D viewer's endpoints
// (backend: solarfit/routers/app_viewer3d.py).
import { apiFetch, apiFetchBlob } from "@/lib/api/fetchClient";

export interface ViewerContext {
  status: "ok" | "no_data";
  reason: string | null;
  boundary: { lat: number; lng: number }[];
  obstacles: { id: string; type: string | null; heightM: number; polygon: { lat: number; lng: number }[] }[];
  panels: {
    /** The panel's position in the saved layout — what a move refers to. */
    index: number;
    corners: { lat: number; lng: number }[];
    azimuthDeg: number | null;
    tiltDeg: number;
    segmentIndex: number | null;
  }[];
  panelWatts: number | null;
  /** Height of a racked panel's low edge above the roof. */
  rackFrontLegM: number | null;
  /** Where panels may stand: polygons, each a list of rings (outline first, then holes). */
  usableArea: { lat: number; lng: number }[][][];
}

export interface BuildingHeight {
  status: "ok" | "no_data";
  reason: string | null;
  heightM: number | null;
  source: "measured" | "fallback" | null;
}

export function getViewerContext(checkId: string): Promise<ViewerContext> {
  return apiFetch(`/app/checks/${checkId}/viewer-context`);
}

/** Saves panels moved in the 3D view; answers with the updated context. The
 *  backend refuses (ApiError, 422) a panel off the usable roof, onto an
 *  obstacle, or overlapping another panel. */
export function movePanels(
  checkId: string,
  panels: { index: number; corners: { lat: number; lng: number }[] }[],
): Promise<ViewerContext> {
  return apiFetch(`/app/checks/${checkId}/panels`, { method: "PATCH", body: { panels } });
}

export function getBuildingHeight(checkId: string): Promise<BuildingHeight> {
  return apiFetch(`/app/checks/${checkId}/building-height`);
}

export function getSatelliteImage(
  checkId: string,
  tile: { lat: number; lng: number; zoom: number },
): Promise<Blob> {
  return apiFetchBlob(`/app/checks/${checkId}/satellite-image`, { query: { ...tile } });
}
