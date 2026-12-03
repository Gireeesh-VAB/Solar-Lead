import { describe, expect, it } from "vitest";
import { isCustomerPath, isPublicPath, isVendorPath } from "./SafeNavigate";

describe("area of an address", () => {
  it("sign-in and sign-up are public", () => {
    expect(isPublicPath("/login")).toBe(true);
    expect(isPublicPath("/signup")).toBe(true);
    expect(isPublicPath("/login/x")).toBe(false);
  });

  it("vendor area is /vendor and below only", () => {
    expect(isVendorPath("/vendor")).toBe(true);
    expect(isVendorPath("/vendor/jobs")).toBe(true);
    expect(isVendorPath("/vendors")).toBe(false);
  });

  it("everything else is the customer area", () => {
    expect(isCustomerPath("/")).toBe(true);
    expect(isCustomerPath("/check/abc/result")).toBe(true);
    expect(isCustomerPath("/vendor/jobs")).toBe(false);
    expect(isCustomerPath("/login")).toBe(false);
  });
});
