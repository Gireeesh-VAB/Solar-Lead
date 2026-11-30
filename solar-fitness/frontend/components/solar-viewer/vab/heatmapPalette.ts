/**
 * Solar-irradiance heat-map palette, shared by the 3D roof surface
 * (RoofDesigner3D) and the legend bar (SolarAnalysisPanel) so the legend can
 * never drift from what is painted on the roof. Low -> high:
 * dark red -> orange -> yellow -> light green -> green.
 */
export const HEATMAP_COLOR_STOPS: Array<[number, [number, number, number]]> = [
  [0, [229, 25, 25]],
  [0.25, [255, 120, 0]],
  [0.5, [255, 225, 0]],
  [0.75, [150, 235, 0]],
  [1, [0, 220, 20]],
];

/** t is 0-1, already normalized against the analysis's own min/max. */
export function irradianceColorRgb(t: number): [number, number, number] {
  const clamped = Math.max(0, Math.min(1, t));
  for (let i = 0; i < HEATMAP_COLOR_STOPS.length - 1; i++) {
    const [t0, c0] = HEATMAP_COLOR_STOPS[i];
    const [t1, c1] = HEATMAP_COLOR_STOPS[i + 1];
    if (clamped <= t1) {
      const f = (clamped - t0) / Math.max(1e-6, t1 - t0);
      return [
        Math.round(c0[0] + (c1[0] - c0[0]) * f),
        Math.round(c0[1] + (c1[1] - c0[1]) * f),
        Math.round(c0[2] + (c1[2] - c0[2]) * f),
      ];
    }
  }
  return HEATMAP_COLOR_STOPS[HEATMAP_COLOR_STOPS.length - 1][1];
}

export const HEATMAP_CSS_GRADIENT = `linear-gradient(90deg, ${HEATMAP_COLOR_STOPS.map(([t, [r, g, b]]) => `rgb(${r}, ${g}, ${b}) ${t * 100}%`).join(', ')})`;

/**
 * "Solar access" palette for the proposal's grid view: low -> high = blue -> green -> yellow. Painted per grid cell (not smoothed),
 * so it reads as the access map of each square of roof rather than a continuous heat map.
 */
export const ACCESS_COLOR_STOPS: Array<[number, [number, number, number]]> = [
  [0, [44, 62, 158]],
  [0.5, [61, 168, 106]],
  [1, [232, 216, 74]],
];
export function accessColorRgb(t: number): [number, number, number] {
  const c = Math.max(0, Math.min(1, t));
  for (let i = 0; i < ACCESS_COLOR_STOPS.length - 1; i++) {
    const [t0, c0] = ACCESS_COLOR_STOPS[i];
    const [t1, c1] = ACCESS_COLOR_STOPS[i + 1];
    if (c <= t1) {
      const f = (c - t0) / Math.max(1e-6, t1 - t0);
      return [Math.round(c0[0] + (c1[0] - c0[0]) * f), Math.round(c0[1] + (c1[1] - c0[1]) * f), Math.round(c0[2] + (c1[2] - c0[2]) * f)];
    }
  }
  return ACCESS_COLOR_STOPS[ACCESS_COLOR_STOPS.length - 1][1];
}
