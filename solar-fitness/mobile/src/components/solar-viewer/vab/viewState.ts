/**
 * Viewport state the studio keeps while you switch between the 2D map and 3D tabs (each tab unmounts
 * its view, so without this every switch snapped back to the default framing). The design data
 * itself — roofs, obstacles, orientation, selection — already lives once in SolarDesignStudioPage;
 * this only carries the *camera*.
 */
import type { LatLng } from './types';

/** 2D map framing. `center`/`zoom` for the Google map, `metersPerPixel` for the mock canvas. */
export interface MapViewState {
  center?: LatLng;
  zoom?: number;
  metersPerPixel?: number;
}

/** 3D orbit camera, tied to the roof it was captured for (a different roof has a different default framing). */
export interface CameraViewState {
  roofId: string;
  position: [number, number, number];
  target: [number, number, number];
}
