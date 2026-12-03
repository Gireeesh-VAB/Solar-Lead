/**
 * Spatial lookup over a roof's irradiation grid, shared by the 3D heat-map
 * texture and the per-panel averages so both read the SAME field.
 *
 * Values are interpolated LOCALLY (bilinear between the four surrounding grid
 * cells), so each cell's own value shows at its own location and the colour
 * scale's real extremes are reachable. (The first version blended every cell
 * on the roof with 1/d² weights; far sunny cells then outweighed a shadowed
 * cell standing on its own spot, flattening shadows toward the roof average.)
 *
 * Cells under an obstacle (`obstructed`) are left out of the field: a panel
 * can't sit there, the 3D obstacle covers them anyway, and their self-shaded
 * values would bleed dark colour onto the neighbouring roof.
 */
import type { IrradianceCell } from './types';

export function cellMetric(c: IrradianceCell): number {
  return c.irradianceWm2 ?? c.dayIrradiationKwhM2 ?? c.annualIrradiationKwhM2 ?? 0;
}

export function makeIrradianceSampler(cells: IrradianceCell[], gridSizeM: number, metric: (c: IrradianceCell) => number = cellMetric): (x: number, y: number) => number {
  const s = Number(gridSizeM) || 1;
  const usable = cells.some((c) => !c.obstructed) ? cells.filter((c) => !c.obstructed) : cells;
  if (usable.length === 0) return () => 0;

  const x0 = Math.min(...usable.map((c) => c.x));
  const y0 = Math.min(...usable.map((c) => c.y));

  // Results saved before the uniform-grid fix were stride-thinned (irregular
  // spacing). Detect that and fall back to a k-nearest blend instead of
  // pretending a lattice exists.
  const misaligned = usable.filter((c) => {
    const fx = (c.x - x0) / s, fy = (c.y - y0) / s;
    return Math.abs(fx - Math.round(fx)) > 0.1 || Math.abs(fy - Math.round(fy)) > 0.1;
  }).length;

  const nearestValue = (px: number, py: number): number => {
    let best = Infinity, v = 0;
    for (const c of usable) {
      const d2 = (c.x - px) ** 2 + (c.y - py) ** 2;
      if (d2 < best) { best = d2; v = metric(c); }
    }
    return v;
  };

  if (misaligned > usable.length * 0.1) {
    const K = 6;
    return (px, py) => {
      const near = usable
        .map((c) => ({ d2: (c.x - px) ** 2 + (c.y - py) ** 2, v: metric(c) }))
        .sort((a, b) => a.d2 - b.d2)
        .slice(0, K);
      let sum = 0, wsum = 0;
      for (const n of near) { const w = 1 / (n.d2 + 0.05); sum += w * n.v; wsum += w; }
      return sum / wsum;
    };
  }

  const index = new Map<string, number>();
  for (const c of usable) index.set(`${Math.round((c.x - x0) / s)},${Math.round((c.y - y0) / s)}`, metric(c));

  return (px, py) => {
    const fx = (px - x0) / s, fy = (py - y0) / s;
    const i = Math.floor(fx), j = Math.floor(fy);
    const tx = fx - i, ty = fy - j;
    let sum = 0, wsum = 0;
    for (const [di, dj, w] of [[0, 0, (1 - tx) * (1 - ty)], [1, 0, tx * (1 - ty)], [0, 1, (1 - tx) * ty], [1, 1, tx * ty]] as Array<[number, number, number]>) {
      const v = index.get(`${i + di},${j + dj}`);
      if (v != null && w > 0) { sum += v * w; wsum += w; }
    }
    return wsum > 1e-9 ? sum / wsum : nearestValue(px, py);
  };
}
