import { describe, expect, it } from "vitest";
import { boxCenter, fitZoom, paddedRoofBox } from "./mapLock";

// A ~20 m x 15 m roof in Hyderabad.
const roof = [
  { lat: 17.385, lng: 78.4867 },
  { lat: 17.385, lng: 78.48689 },
  { lat: 17.38514, lng: 78.48689 },
  { lat: 17.38514, lng: 78.4867 },
];

describe("paddedRoofBox", () => {
  it("contains the whole roof with room around it", () => {
    const box = paddedRoofBox(roof)!;
    for (const p of roof) {
      expect(p.lat).toBeLessThan(box.north);
      expect(p.lat).toBeGreaterThan(box.south);
      expect(p.lng).toBeLessThan(box.east);
      expect(p.lng).toBeGreaterThan(box.west);
    }
    const c = boxCenter(box);
    expect(c.lat).toBeCloseTo(17.38507, 5);
    expect(c.lng).toBeCloseTo(78.486795, 5);
  });

  it("is at least 20 m across for a tiny roof", () => {
    const box = paddedRoofBox([roof[0], { lat: 17.38501, lng: 78.48671 }, { lat: 17.385, lng: 78.48671 }])!;
    expect((box.north - box.south) * 111_320).toBeGreaterThanOrEqual(19.99);
  });

  it("returns null with no corners", () => {
    expect(paddedRoofBox([])).toBeNull();
  });
});

describe("fitZoom", () => {
  it("picks a close roof zoom that still fits the roof", () => {
    const box = paddedRoofBox(roof)!;
    const z = fitZoom(box, 400, 300);
    expect(z).toBeGreaterThanOrEqual(19);
    expect(z).toBeLessThanOrEqual(21);
    // One level closer would no longer fit the width or height.
    const metresPerPx = (156_543.03 * Math.cos((17.385 * Math.PI) / 180)) / 2 ** (z + 1);
    const wideM = (box.east - box.west) * 111_320 * Math.cos((17.385 * Math.PI) / 180);
    const tallM = (box.north - box.south) * 111_320;
    expect(wideM / metresPerPx > 400 || tallM / metresPerPx > 300).toBe(true);
  });

  it("zooms out further on a smaller screen, and stays within limits", () => {
    const box = paddedRoofBox(roof)!;
    expect(fitZoom(box, 200, 150)).toBeLessThan(fitZoom(box, 800, 600));
    expect(fitZoom(box, 10_000, 10_000)).toBe(21);
    const huge = { north: 18, south: 17, east: 79, west: 78 };
    expect(fitZoom(huge, 400, 300)).toBe(15);
  });
});
