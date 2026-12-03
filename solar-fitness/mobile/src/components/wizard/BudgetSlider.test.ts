import { describe, expect, it } from "vitest";
import { formatBudget, MAX_BUDGET_INR, parseBudget } from "./BudgetSlider";

describe("solar budget box", () => {
  it("reads typed digits as whole rupees", () => {
    expect(parseBudget("250000")).toBe(250000);
    expect(parseBudget("2,50,000")).toBe(250000);
    expect(parseBudget("₹ 1,00,000")).toBe(100000);
  });

  it("empty box means no budget", () => {
    expect(parseBudget("")).toBeNull();
    expect(parseBudget("abc")).toBeNull();
  });

  it("caps at the server's upper limit", () => {
    expect(parseBudget("99999999999")).toBe(MAX_BUDGET_INR);
  });

  it("shows Indian digit grouping", () => {
    expect(formatBudget(250000)).toBe("2,50,000");
    expect(formatBudget(null)).toBe("");
  });
});
