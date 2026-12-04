"use client";

// "Choose your solar system size" on the "What's on your roof" step.
//
// Shows the size recommended from the customer's electricity use and
// budget (never more than the roof holds), and the sizes around it —
// "3 kW recommended, or 2, 4, 5, 6, 7 kW" — each with its estimated cost
// after subsidy and savings. The parent keeps the selected size and saves
// it before the assessment, which then lays out panels for that size.
// Figures come from the server (GET /app/checks/{id}/system-size).

import { useEffect } from "react";
import { Check, Loader2, Zap } from "lucide-react";
import type { SystemSize, SystemSizeOption } from "@/lib/api/client";
import { useCheckSystemSize } from "@/lib/query/hooks";

const inr = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });

function rupees(value: number): string {
  return `₹${inr.format(Math.round(value))}`;
}

/** ₹1,11,000 -> "₹1.11 lakh"; small amounts stay in full. */
function rupeesShort(value: number): string {
  if (value >= 1_00_000) return `₹${(value / 1_00_000).toFixed(2).replace(/\.?0+$/, "")} lakh`;
  return rupees(value);
}

function reason(size: SystemSize): string {
  const units = size.annualConsumptionKwh ? Math.round(size.annualConsumptionKwh / 12) : null;
  const budget = size.budgetInr ? rupees(size.budgetInr) : null;
  switch (size.limitedBy) {
    case "bill": {
      const use = size.monthlyBillInr
        ? `your monthly bill of about ${rupees(size.monthlyBillInr)}`
        : `your electricity use (about ${inr.format(units ?? 0)} units a month)`;
      return budget ? `Matches ${use}, and fits your budget of ${budget}.` : `Matches ${use}.`;
    }
    case "budget":
      return size.billKw
        ? `Your use needs about ${size.billKw} kW, but your budget of ${budget} covers up to ${Math.max(1, size.budgetKw ?? 1)} kW after the subsidy.`
        : `What your budget of ${budget} covers after the subsidy.`;
    case "roof":
      return `The most that fits on your roof (about ${size.roofMaxKw} kW of usable space).`;
    default:
      return "A typical home size. Your electricity bill or budget would let us size it more closely.";
  }
}

export function SystemSizePicker({
  checkId,
  value,
  onChange,
}: {
  checkId: string;
  value: number | null;
  onChange: (kw: number) => void;
}) {
  const query = useCheckSystemSize(checkId);
  const size = query.data;

  // Start on the saved choice, else the recommendation; and if the roof
  // shrinks (an obstacle confirmed) so the selection is no longer offered,
  // fall back the same way.
  useEffect(() => {
    if (!size || size.options.length === 0) return;
    const offered = size.options.map((o) => o.kw);
    if (value !== null && offered.includes(value)) return;
    const saved = size.chosenKw !== null && offered.includes(size.chosenKw) ? size.chosenKw : null;
    const next = saved ?? size.recommendedKw;
    if (next !== null) onChange(next);
  }, [size, value, onChange]);

  if (query.isPending) {
    return (
      <section className="flex items-center gap-2 rounded-[var(--radius-app)] border border-line bg-surface p-4 text-sm text-ink-soft">
        <Loader2 size={16} className="animate-spin" aria-hidden="true" /> Working out your system size…
      </section>
    );
  }
  if (query.isError || !size) {
    return (
      <section className="rounded-[var(--radius-app)] border border-line bg-surface p-4 text-sm text-ink-soft">
        We couldn&apos;t work out the system sizes just now. You can continue — we&apos;ll size it from your
        roof and bill.{" "}
        <button type="button" onClick={() => query.refetch()} className="font-medium text-blue underline">
          Try again
        </button>
      </section>
    );
  }
  if (size.options.length === 0) {
    return (
      <section className="rounded-[var(--radius-app)] border border-line bg-surface p-4 text-sm text-ink-soft">
        The usable space on this roof is too small for a 1 kW system. A surveyor can check it during the site
        visit.
      </section>
    );
  }

  const selected = size.options.find((o) => o.kw === value) ?? null;

  return (
    <section className="rounded-[var(--radius-app)] border border-line bg-surface p-4">
      <div className="mb-1 flex items-center gap-1.5">
        <Zap size={15} strokeWidth={1.75} className="text-ink-faint" aria-hidden="true" />
        <h2 className="text-sm font-medium text-ink">Choose your solar system size</h2>
      </div>
      <p className="text-sm text-ink">
        Recommended for you: <span className="font-semibold">{size.recommendedKw} kW</span>
      </p>
      <p className="mt-0.5 text-xs leading-relaxed text-ink-soft">{reason(size)}</p>

      <div className="mt-3 grid grid-cols-3 gap-2" role="radiogroup" aria-label="System size">
        {size.options.map((option) => (
          <SizeButton key={option.kw} option={option} active={option.kw === value} onPick={() => onChange(option.kw)} />
        ))}
      </div>

      {selected && <SizeDetail option={selected} />}

      <p className="mt-3 text-xs leading-relaxed text-ink-faint">
        Estimates{size.pricesExcludeGst ? ", excluding GST" : ""}.
        {size.monthlyBillInr && size.savingsShareOfBill
          ? ` Savings are about ${Math.round(size.savingsShareOfBill * 100)}% of your monthly bill.`
          : ""}{" "}
        Panels are laid out for the size you choose, up to what fits on your roof; your installer confirms the
        final size and price after the site visit.
      </p>
    </section>
  );
}

function SizeButton({ option, active, onPick }: { option: SystemSizeOption; active: boolean; onPick: () => void }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={active}
      onClick={onPick}
      className="relative flex min-h-16 flex-col items-center justify-center rounded-[var(--radius-app)] border px-1 py-2 text-center transition-colors"
      style={
        active
          ? { borderColor: "var(--good)", background: "var(--good-bg)", boxShadow: "0 0 0 1px var(--good)" }
          : { borderColor: "var(--line)", background: "var(--paper)" }
      }
    >
      {active && (
        <Check size={13} strokeWidth={2.5} className="absolute right-1.5 top-1.5" style={{ color: "var(--good)" }} aria-hidden="true" />
      )}
      <span className="text-base font-semibold text-ink">{option.kw} kW</span>
      <span className="text-[11px] text-ink-soft">{rupeesShort(option.netCostInr)}</span>
      {option.recommended ? (
        <span className="mt-0.5 text-[10px] font-semibold uppercase tracking-wide" style={{ color: "var(--good)" }}>
          Recommended
        </span>
      ) : option.withinBudget === false ? (
        <span className="mt-0.5 text-[10px] font-medium uppercase tracking-wide" style={{ color: "var(--bad)" }}>
          Over budget
        </span>
      ) : null}
    </button>
  );
}

function SizeDetail({ option }: { option: SystemSizeOption }) {
  const rows: [string, string][] = [
    ["Cost before subsidy", rupees(option.grossCostInr)],
    ["Government subsidy", option.subsidyInr > 0 ? `− ${rupees(option.subsidyInr)}` : "Not applicable"],
    ["You pay (about)", rupees(option.netCostInr)],
    ["Electricity made", `about ${inr.format(option.annualGenerationKwh)} units a year`],
    ["Saves you", `about ${rupees(option.monthlySavingsInr)} a month`],
  ];
  if (option.billCoveragePct !== null) {
    rows.push(["Covers your use", `about ${Math.min(option.billCoveragePct, 999)}%`]);
  }
  if (option.withinBudget !== null) {
    rows.push(["Your budget", option.withinBudget ? "Fits your budget" : "More than your budget"]);
  }
  return (
    <dl className="mt-3 divide-y divide-line rounded-[var(--radius-app)] border border-line bg-paper px-3 text-sm">
      {rows.map(([label, text]) => (
        <div key={label} className="flex items-center justify-between gap-3 py-2">
          <dt className="text-ink-soft">{label}</dt>
          <dd
            className="text-right font-medium text-ink"
            style={
              label === "Your budget" ? { color: option.withinBudget ? "var(--good)" : "var(--bad)" } : undefined
            }
          >
            {text}
          </dd>
        </div>
      ))}
    </dl>
  );
}
