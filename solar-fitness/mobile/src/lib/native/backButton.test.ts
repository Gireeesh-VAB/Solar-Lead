import { describe, expect, it } from "vitest";
import { addBackHandler, backHandlerCount, runBackHandlers } from "@/lib/native/backButton";

describe("back button handlers", () => {
  it("returns false when nothing is registered", async () => {
    expect(backHandlerCount()).toBe(0);
    expect(await runBackHandlers()).toBe(false);
  });

  it("runs the newest handler first and stops when one handles the press", async () => {
    const calls: string[] = [];
    const removeOld = addBackHandler(() => (calls.push("old"), true));
    const removeNew = addBackHandler(() => (calls.push("new"), true));
    expect(await runBackHandlers()).toBe(true);
    expect(calls).toEqual(["new"]);
    removeNew();
    removeOld();
  });

  it("falls through to an older handler when the newest does not handle it", async () => {
    const calls: string[] = [];
    const removeOld = addBackHandler(() => (calls.push("old"), true));
    const removeNew = addBackHandler(() => (calls.push("new"), false));
    expect(await runBackHandlers()).toBe(true);
    expect(calls).toEqual(["new", "old"]);
    removeNew();
    removeOld();
  });

  it("stops calling a handler after it is removed", async () => {
    const remove = addBackHandler(() => true);
    remove();
    expect(backHandlerCount()).toBe(0);
    expect(await runBackHandlers()).toBe(false);
  });

  it("supports handlers that answer later", async () => {
    const remove = addBackHandler(async () => true);
    expect(await runBackHandlers()).toBe(true);
    remove();
  });
});
