import { describe, expect, it } from "vitest";
import { normalizeServerAddress } from "@/lib/server/serverAddress";

describe("normalizeServerAddress", () => {
  it("adds https when no scheme is typed", () => {
    expect(normalizeServerAddress("api.example.com", false)).toEqual({ ok: true, url: "https://api.example.com" });
  });

  it("keeps a path and drops the trailing slash", () => {
    expect(normalizeServerAddress(" https://example.com/solar/ ", false)).toEqual({
      ok: true,
      url: "https://example.com/solar",
    });
  });

  it("drops a query string and a fragment", () => {
    expect(normalizeServerAddress("https://example.com/?a=1#top", false)).toEqual({ ok: true, url: "https://example.com" });
  });

  it("refuses an empty address", () => {
    expect(normalizeServerAddress("   ", false).ok).toBe(false);
  });

  it("refuses plain http for a real server", () => {
    const result = normalizeServerAddress("http://api.example.com", true);
    expect(result.ok).toBe(false);
  });

  it("refuses plain http for localhost in a production build", () => {
    expect(normalizeServerAddress("http://localhost:8000", false).ok).toBe(false);
  });

  it("allows plain http for localhost only while developing in a browser", () => {
    expect(normalizeServerAddress("http://localhost:5180/api-proxy", true)).toEqual({
      ok: true,
      url: "http://localhost:5180/api-proxy",
    });
  });

  it("refuses other schemes", () => {
    expect(normalizeServerAddress("ftp://example.com", false).ok).toBe(false);
    expect(normalizeServerAddress("javascript:alert(1)", false).ok).toBe(false);
  });

  it("refuses a user name or password inside the address", () => {
    expect(normalizeServerAddress("https://admin:secret@example.com", false).ok).toBe(false);
  });

  it("refuses text that is not an address", () => {
    expect(normalizeServerAddress("not an address", false).ok).toBe(false);
  });
});
