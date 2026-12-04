// Framing for a map that is locked to a confirmed roof: once the customer
// has confirmed their roof, the map shows that roof and cannot pan away
// or zoom out past it (MapView's `lockToRoof`). Zooming IN stays allowed.
//
// Pure maths so it can be tested without Google Maps loaded.

export interface LatLngBox {
  north: number;
  south: number;
  east: number;
  west: number;
}

const METRES_PER_DEG_LAT = 111_320;

/** The roof's bounding box, grown by `padShare` of its size on every side
 *  (so corners and edge obstacles are not jammed against the map edge)
 *  and never smaller than `minSpanM` across, so a tiny roof still shows
 *  a little of its surroundings. */
export function paddedRoofBox(
  points: { lat: number; lng: number }[],
  padShare = 0.2,
  minSpanM = 20,
): LatLngBox | null {
  if (points.length === 0) return null;
  let north = -90;
  let south = 90;
  let east = -180;
  let west = 180;
  for (const p of points) {
    north = Math.max(north, p.lat);
    south = Math.min(south, p.lat);
    east = Math.max(east, p.lng);
    west = Math.min(west, p.lng);
  }
  const midLat = (north + south) / 2;
  const midLng = (east + west) / 2;
  const minLatSpan = minSpanM / METRES_PER_DEG_LAT;
  const minLngSpan = minSpanM / (METRES_PER_DEG_LAT * Math.max(Math.cos((midLat * Math.PI) / 180), 0.01));
  const latHalf = Math.max((north - south) * (1 + 2 * padShare), minLatSpan) / 2;
  const lngHalf = Math.max((east - west) * (1 + 2 * padShare), minLngSpan) / 2;
  return { north: midLat + latHalf, south: midLat - latHalf, east: midLng + lngHalf, west: midLng - lngHalf };
}

export function boxCenter(box: LatLngBox): { lat: number; lng: number } {
  return { lat: (box.north + box.south) / 2, lng: (box.east + box.west) / 2 };
}

function mercatorY(lat: number): number {
  const s = Math.sin((lat * Math.PI) / 180);
  return Math.log((1 + s) / (1 - s)) / 2;
}

/** The highest whole zoom level at which all of `box` fits in a map
 *  `widthPx` x `heightPx`, kept between `minZoom` and `maxZoom`. */
export function fitZoom(box: LatLngBox, widthPx: number, heightPx: number, minZoom = 15, maxZoom = 21): number {
  const xShare = Math.max(box.east - box.west, 1e-9) / 360;
  const yShare = Math.max(mercatorY(box.north) - mercatorY(box.south), 1e-12) / (2 * Math.PI);
  const zx = Math.log2(widthPx / (256 * xShare));
  const zy = Math.log2(heightPx / (256 * yShare));
  const z = Math.floor(Math.min(zx, zy));
  return Math.min(maxZoom, Math.max(minZoom, z));
}
