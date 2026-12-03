/**
 * Client-side mirror of backend-src/src/services/solarSimulation.service.ts's
 * sun-position formulas (declination + equation of time + hour angle ->
 * elevation/azimuth). Kept in sync deliberately, same reasoning as geo.ts:
 * this is pure math and the 3D viewer's shadow preview needs the exact same
 * sun position the backend's /simulate endpoint reasons about, not an
 * independent approximation, so the shadows shown are physically meaningful
 * rather than cosmetic.
 */

const DEG = Math.PI / 180;

export interface SunPosition {
  elevationDeg: number;
  azimuthDeg: number;
}

export function dayOfYear(date: Date): number {
  const start = Date.UTC(date.getUTCFullYear(), 0, 0);
  const diff = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()) - start;
  return Math.floor(diff / 86400000);
}

function solarDeclinationDeg(doy: number): number {
  return 23.45 * Math.sin((((360 / 365) * (doy + 284)) * DEG));
}

export function sunPositionAtSolarTime(latDeg: number, doy: number, solarTimeHr: number): SunPosition {
  const decl = solarDeclinationDeg(doy) * DEG;
  const hourAngleDeg = 15 * (solarTimeHr - 12);
  const ha = hourAngleDeg * DEG;
  const lat = latDeg * DEG;

  const sinElev = Math.sin(decl) * Math.sin(lat) + Math.cos(decl) * Math.cos(lat) * Math.cos(ha);
  const elevation = Math.asin(Math.max(-1, Math.min(1, sinElev)));

  const cosAz =
    (Math.sin(decl) * Math.cos(lat) - Math.cos(decl) * Math.sin(lat) * Math.cos(ha)) /
    Math.max(0.0001, Math.cos(elevation));
  let azimuth = Math.acos(Math.max(-1, Math.min(1, cosAz)));
  if (hourAngleDeg > 0) azimuth = 2 * Math.PI - azimuth;

  return { elevationDeg: elevation / DEG, azimuthDeg: azimuth / DEG };
}

/** Compass-azimuth (0=N,90=E,180=S,270=W) + elevation -> a unit vector in world space (worldX=east, worldY=up, worldZ=-north). */
export function sunDirectionWorld(pos: SunPosition): [number, number, number] {
  const elev = pos.elevationDeg * DEG;
  const az = pos.azimuthDeg * DEG;
  const east = Math.sin(az) * Math.cos(elev);
  const north = Math.cos(az) * Math.cos(elev);
  const up = Math.sin(elev);
  return [east, up, -north];
}
