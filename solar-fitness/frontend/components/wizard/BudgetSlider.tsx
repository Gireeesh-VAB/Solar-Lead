"use client";

// "What is your budget for solar?" — a ₹ box plus a slider, on the check
// wizard's Review & start step. Optional: empty means "not given", and the
// slider sits greyed at the start until the customer moves it or types.
// The box accepts any amount up to MAX_BUDGET_INR; the slider covers the
// usual home range and stays at its end for anything bigger.

import { useId } from "react";

export const BUDGET_SLIDER_MIN = 50_000;
export const BUDGET_SLIDER_MAX = 10_00_000;
export const BUDGET_SLIDER_STEP = 10_000;
/** Same upper limit the server accepts (app_checks.py NewCheckInput). */
export const MAX_BUDGET_INR = 10_00_00_000;

const inr = new Intl.NumberFormat("en-IN");

/** Digits typed into the box -> whole rupees, or null when empty. */
export function parseBudget(text: string): number | null {
  const digits = text.replace(/\D/g, "");
  if (!digits) return null;
  return Math.min(Number.parseInt(digits, 10), MAX_BUDGET_INR);
}

export function formatBudget(value: number | null): string {
  return value === null ? "" : inr.format(value);
}

export function BudgetSlider({
  value,
  onChange,
  label = "Budget",
}: {
  value: number | null;
  onChange: (value: number | null) => void;
  label?: string;
}) {
  const id = useId();
  const sliderValue = Math.min(Math.max(value ?? BUDGET_SLIDER_MIN, BUDGET_SLIDER_MIN), BUDGET_SLIDER_MAX);
  const percent = ((sliderValue - BUDGET_SLIDER_MIN) / (BUDGET_SLIDER_MAX - BUDGET_SLIDER_MIN)) * 100;
  const fill = value === null ? "var(--line)" : "var(--good)";

  return (
    <div>
      <div className="flex items-center justify-between gap-3">
        <label htmlFor={`${id}-amount`} className="text-sm text-ink">
          {label}
        </label>
        <div
          className="flex w-40 items-center gap-1.5 rounded-[var(--radius-app)] px-2.5 py-1.5 transition-shadow focus-within:shadow-[0_0_0_2px_var(--good)]"
          style={{ background: "var(--good-bg)", color: "var(--good)" }}
        >
          <span className="text-sm">₹</span>
          <input
            id={`${id}-amount`}
            type="text"
            inputMode="numeric"
            value={formatBudget(value)}
            onChange={(e) => onChange(parseBudget(e.target.value))}
            placeholder="Not set"
            className="w-full min-w-0 bg-transparent text-right text-base font-medium outline-none placeholder:font-normal placeholder:text-ink-faint"
          />
        </div>
      </div>

      <input
        type="range"
        aria-label={label}
        min={BUDGET_SLIDER_MIN}
        max={BUDGET_SLIDER_MAX}
        step={BUDGET_SLIDER_STEP}
        value={sliderValue}
        onChange={(e) => onChange(Number(e.target.value))}
        className="budget-slider mt-4 w-full"
        style={{ background: `linear-gradient(to right, ${fill} ${percent}%, var(--line) ${percent}%)` }}
      />
      <div className="mt-1 flex justify-between text-xs text-ink-faint">
        <span>₹{inr.format(BUDGET_SLIDER_MIN)}</span>
        <span>₹{inr.format(BUDGET_SLIDER_MAX)}+</span>
      </div>

      <style>{`
        .budget-slider { -webkit-appearance: none; appearance: none; height: 4px; border-radius: 9999px; outline: none; cursor: pointer; }
        .budget-slider::-webkit-slider-thumb { -webkit-appearance: none; appearance: none; width: 28px; height: 28px; border-radius: 9999px; background: var(--surface); border: 1px solid var(--line); box-shadow: 0 1px 4px rgb(0 0 0 / 0.18); }
        .budget-slider::-moz-range-thumb { width: 28px; height: 28px; border-radius: 9999px; background: var(--surface); border: 1px solid var(--line); box-shadow: 0 1px 4px rgb(0 0 0 / 0.18); }
        .budget-slider:focus-visible::-webkit-slider-thumb { box-shadow: 0 0 0 3px var(--good); }
        .budget-slider:focus-visible::-moz-range-thumb { box-shadow: 0 0 0 3px var(--good); }
      `}</style>
    </div>
  );
}
