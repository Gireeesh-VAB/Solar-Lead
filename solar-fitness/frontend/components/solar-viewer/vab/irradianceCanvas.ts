/**
 * Shared pixel-painting + polygon-clip pass for the irradiance heat-map.
 * Used by BOTH the 3D roof THREE.CanvasTexture (RoofDesigner3D.tsx's
 * IrradianceHeatMapMesh) and the 2D Google Maps GroundOverlay in
 * SiteGoogleMap.tsx, so the two views are guaranteed to paint the exact
 * same values with the exact same palette — no divergence between views.
 *
 * Operates entirely in roof-local metres (the same frame as
 * `IrradianceCell.x/y` and `polygonLocal`), reusing `makeIrradianceSampler`
 * from `irradianceGrid.ts` for the interpolation and `irradianceColorRgb`
 * from `heatmapPalette.ts` for the colour. The 2D caller converts the
 * returned local-metre `bbox` back to lat/lng (via geo.ts `toLatLng`) to
 * place the GroundOverlay; the 3D caller uses the bbox directly.
 *
 * Nothing in here fetches, computes, caches or persists irradiance —
 * physics stays in the backend's irradianceAnalysis.service.ts.
 */
import type { IrradianceCell } from './types';
import type { Point2D } from './geo';
import { makeIrradianceSampler } from './irradianceGrid';
import { accessColorRgb } from './heatmapPalette';
import { buildHeatmapScale, lossToRgb } from './heatmapScale';

export interface IrradianceCanvasBbox {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

export interface IrradianceCanvasResult {
  /** 2D canvas with per-cell irradiance colours, already clipped to the roof polygon so bbox corners outside the polygon are transparent. */
  canvas: HTMLCanvasElement;
  /** Axis-aligned local-metre bounding box of the input polygon. Row 0 of the canvas = `maxY` edge (north); column 0 = `minX` edge (west). */
  bbox: IrradianceCanvasBbox;
  widthM: number;
  heightM: number;
}

/**
 * Pixel density of the canvas in pixels per metre of roof surface. ~8 px/m
 * keeps per-cell detail readable without blowing up memory on a large roof;
 * the ceiling (`maxPx`) caps worst-case canvas size at 512x512 regardless.
 */
const PX_PER_METRE = 8;
const MIN_PX = 64;
const MAX_PX = 512;
// Colour scale constants (dead zone, red end-point clamp, gamma) live in heatmapScale.ts, shared with the legend.

export function buildIrradianceCanvas(params: {
  polygonLocal: Point2D[];
  cells: IrradianceCell[];
  gridSizeM: number;
  min: number;
  max: number;
  /** 'access' = the solar-access view: one flat colour per grid cell with a faint outline, scaled min..max (not the shadow-loss gradient). */
  palette?: 'irradiance' | 'access';
}): IrradianceCanvasResult | null {
  const { polygonLocal, cells, gridSizeM, min, max, palette } = params;
  if (polygonLocal.length < 3 || cells.length === 0) return null;

  const xs = polygonLocal.map((p) => p.x);
  const ys = polygonLocal.map((p) => p.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const widthM = Math.max(0.1, maxX - minX);
  const heightM = Math.max(0.1, maxY - minY);

  const W = Math.max(MIN_PX, Math.min(MAX_PX, Math.round(widthM * PX_PER_METRE)));
  const H = Math.max(MIN_PX / 4, Math.min(MAX_PX, Math.round(heightM * PX_PER_METRE)));

  // Current Time (instant) cells carry the whole-day sun-path loss: colour by
  // that so the shadow arc shows exactly like the annual view. The scale (loss
  // relative to the best cell, dead zone, dynamic red end-point, gamma) is built
  // by heatmapScale.ts so the legend uses the identical mapping.
  const scale = buildHeatmapScale(cells, max);
  const { usePath, reference } = scale;
  const sampleAt = usePath
    ? makeIrradianceSampler(cells, gridSizeM, (c) => c.pathLoss ?? 0)
    : makeIrradianceSampler(cells, gridSizeM);
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  void min;

  const image = ctx.createImageData(W, H);
  const accessSampler = palette === 'access' ? makeIrradianceSampler(cells, gridSizeM) : null;
  const accessRange = Math.max(1e-6, max - min);
  for (let row = 0; row < H; row++) {
    // row 0 = top of canvas = northern edge of the polygon (maxY).
    // Flipping V here matches both the 3D CanvasTexture's default UV
    // orientation and Google Maps GroundOverlay's "image row 0 is north"
    // convention, so no extra flip is needed in either caller.
    const y = maxY - (row / Math.max(1, H - 1)) * heightM;
    for (let col = 0; col < W; col++) {
      const x = minX + (col / Math.max(1, W - 1)) * widthM;
      if (accessSampler) {
        // One flat colour per grid cell, with a faint cell outline.
        const g = Math.max(0.2, gridSizeM);
        const cx = (Math.floor(x / g) + 0.5) * g, cy = (Math.floor(y / g) + 0.5) * g;
        const [ar, ag, ab] = accessColorRgb((accessSampler(cx, cy) - min) / accessRange);
        const fx = (((x % g) + g) % g) / g, fy = (((y % g) + g) % g) / g;
        const edge = fx < 0.06 || fx > 0.94 || fy < 0.06 || fy > 0.94;
        const k = edge ? 0.7 : 1;
        const ai = (row * W + col) * 4;
        image.data[ai] = Math.round(ar * k);
        image.data[ai + 1] = Math.round(ag * k);
        image.data[ai + 2] = Math.round(ab * k);
        image.data[ai + 3] = 255;
        continue;
      }
      const value = sampleAt(x, y);
      const loss = usePath ? Math.max(0, value) : Math.max(0, 1 - value / reference);
      // ≤0.5% loss → pure green (open sun). > observedMaxLoss → pure red.
      // Everything in between gets a smooth gradient slot via a mild gamma
      // (0.6) applied to the normalised loss, so small losses (2-5% — the
      // outer tail of the shadow fan) are perceptibly tinted instead of
      // appearing identical to the fully-open green of the roof interior.
      // Linear mapping with the same scale left 1-5% losses at t ≈ 0.95
      // which still reads as pure green to the eye — exactly the "green
      // gap" users saw between the obstacle halo and the far edge of fan.
      const [r, g, b] = lossToRgb(loss, scale);
      const idx = (row * W + col) * 4;
      image.data[idx] = r;
      image.data[idx + 1] = g;
      image.data[idx + 2] = b;
      image.data[idx + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);

  // Clip to the real roof polygon so a non-rectangular (L-shaped, kite, …)
  // roof doesn't leak colour into the bbox corners it doesn't actually
  // occupy. destination-in composites the current image AGAINST the next
  // path's alpha, so only pixels inside the polygon survive.
  ctx.globalCompositeOperation = 'destination-in';
  ctx.beginPath();
  polygonLocal.forEach((p, i) => {
    const px = ((p.x - minX) / widthM) * W;
    const py = (1 - (p.y - minY) / heightM) * H;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  });
  ctx.closePath();
  ctx.fill();
  ctx.globalCompositeOperation = 'source-over';

  return { canvas, bbox: { minX, maxX, minY, maxY }, widthM, heightM };
}
