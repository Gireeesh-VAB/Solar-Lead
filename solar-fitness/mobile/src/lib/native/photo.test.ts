import { describe, expect, it } from "vitest";
import { fitWithin, PHOTO_MAX_SIDE } from "./photo";

describe("photo size before upload", () => {
  it("shrinks a landscape camera photo to the long-side limit", () => {
    expect(fitWithin(4000, 3000)).toEqual({ width: PHOTO_MAX_SIDE, height: 1200 });
  });

  it("shrinks a portrait photo the same way", () => {
    expect(fitWithin(3000, 4000)).toEqual({ width: 1200, height: PHOTO_MAX_SIDE });
  });

  it("never enlarges a small photo", () => {
    expect(fitWithin(800, 600)).toEqual({ width: 800, height: 600 });
  });

  it("keeps very thin pictures at least one pixel wide", () => {
    expect(fitWithin(10000, 2)).toEqual({ width: PHOTO_MAX_SIDE, height: 1 });
  });
});
