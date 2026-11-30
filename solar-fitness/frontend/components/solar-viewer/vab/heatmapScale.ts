/**
 * The single definition of how an irradiance heat-map cell becomes a colour.
 * irradianceCanvas.ts (3D roof texture + 2D map overlay) paints with these
 * functions and SolarAnalysisPanel's legend reads its ticks from the same ones,
 * so what the legend says can never drift from what is painted.
 *
 * Colour is driven by LOSS relative to the best (unshaded) cell, not by a
 * linear min..max stretch:  loss = 1 - value / reference.
 */
import type { IrradianceCell } from './types';
import { cellMetric } from './irradianceGrid';
import { irradianceColorRgb } from './heatmapPalette';

/** Loss at or below this stays pure green (tolerates float noise). */
export const SHADOW_DEADZONE = 0.005;
/** The red end-point is the roof's own worst usable cell, clamped to this range. */
export const SCALE_MIN = 0.1;
export const SCALE_MAX = 0.3;
/** Gamma applied to the normalised loss so small losses are visibly tinted. */
export const LOSS_GAMMA = 0.6;

export interface HeatmapScale {
  /** True for Current Time (instant) cells: colour is the whole-day sun-path loss (`pathLoss`), not the selected hour's W/m². */
  usePath: boolean;
  /** Value of an unshaded cell (stats.max). Unused when usePath. */
  reference: number;
  /** Loss that maps to full red. */
  observedMaxLoss: number;
  /** (observedMaxLoss - SHADOW_DEADZONE), the span the gradient covers. */
  scaleSpan: number;
  lossOf: (c: IrradianceCell) => number;
}

export function buildHeatmapScale(cells: IrradianceCell[], max: number): HeatmapScale {
  const usePath = cells.some((c) => c.pathLoss != null);
  const reference = Math.max(1e-6, max);
  const lossOf = (c: IrradianceCell): number => (usePath ? Math.max(0, c.pathLoss ?? 0) : Math.max(0, 1 - cellMetric(c) / reference));
  const unobstructed = cells.filter((c) => !c.obstructed);
  const observedMaxLoss = unobstructed.length ? Math.max(SCALE_MIN, Math.min(SCALE_MAX, Math.max(...unobstructed.map(lossOf)))) : SCALE_MIN;
  return { usePath, reference, observedMaxLoss, scaleSpan: Math.max(1e-6, observedMaxLoss - SHADOW_DEADZONE), lossOf };
}

/** loss (0-1) -> palette position t (1 = green, 0 = red). */
export function lossToT(loss: number, scale: Pick<HeatmapScale, 'scaleSpan'>): number {
  const normalised = Math.min(1, Math.max(0, (loss - SHADOW_DEADZONE) / scale.scaleSpan));
  return Math.max(0, Math.min(1, 1 - Math.pow(normalised, LOSS_GAMMA)));
}

/** Exact inverse of lossToT (for legend ticks). t=1 -> the deadzone edge, t=0 -> observedMaxLoss. */
export function tToLoss(t: number, scale: Pick<HeatmapScale, 'scaleSpan'>): number {
  const c = Math.max(0, Math.min(1, t));
  return SHADOW_DEADZONE + Math.pow(1 - c, 1 / LOSS_GAMMA) * scale.scaleSpan;
}

/** The RGB the roof is painted for a given loss. */
export function lossToRgb(loss: number, scale: Pick<HeatmapScale, 'scaleSpan'>): [number, number, number] {
  return irradianceColorRgb(lossToT(loss, scale));
}

export interface LegendTick {
  /** 0 = left/red end, 1 = right/green end (palette position). */
  t: number;
  /** Shading loss at this colour, 0-1. */
  loss: number;
  /** Cell value at this colour (same unit as the stats). Not meaningful when usePath. */
  value: number;
}

/** Legend ticks at palette positions `ts` (default red, 1/3, 2/3, green). */
export function legendTicks(scale: HeatmapScale, ts: number[] = [0, 1 / 3, 2 / 3, 1]): LegendTick[] {
  return ts.map((t) => {
    const loss = t >= 1 ? 0 : tToLoss(t, scale);
    return { t, loss, value: scale.reference * (1 - loss) };
  });
}
