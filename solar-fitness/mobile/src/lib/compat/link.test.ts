import { describe, expect, it } from "vitest";
import { toPath } from "@/lib/compat/link";

describe("next/link stand-in", () => {
  it("passes a plain path through", () => {
    expect(toPath("/check/abc/result")).toBe("/check/abc/result");
  });

  it("builds a path from a Next.js href object", () => {
    expect(toPath({ pathname: "/checks", query: { verdict: "SUITABLE", page: 2 } })).toBe("/checks?verdict=SUITABLE&page=2");
  });

  it("handles an href object without a query", () => {
    expect(toPath({ pathname: "/home" })).toBe("/home");
  });
});
