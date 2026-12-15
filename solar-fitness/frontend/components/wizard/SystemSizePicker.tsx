"use client";

// "Choose your solar system size" on the "What's on your roof" step.
//
// Shows the size recommended from the customer's electricity use and
// budget (never more than the roof holds), and the sizes around it —
// "3 kW recommended, or 2, 4, 5, 6, 7 kW" — each with its estimated cost
// after subsidy and savings. The parent keeps the selected size and saves
// it before the assessment, which then lays out panels for that size.
// Figures come from the server (GET /app/checks/{id}/system-size).
//
// The last box, "Other", is for a size that is not offered: the customer
// types their own kW (say 22, when the roof is recommended 14 and holds 17).
// The server prices it like the others (`?kw=`). The roof still limits the
// panel layout, and the box says so when the size is more than the roof holds.

import { useEffect, useState } from "react";
import { Check, Loader2, PencilLine, TriangleAlert, Zap } from "lucide-react";
import type { SystemSize, SystemSizeOption } from "@/lib/api/client";
import { useCheckSystemSize, useCheckSystemSizePreview } from "@/lib/query/hooks";

// The server's own limit for a typed size (GET/PUT system-size, 1..1000).
const MIN_OTHER_KW = 1;
const MAX_OTHER_KW = 1000;

/** The typed text as a size, or null when it is not a whole number the server accepts. */
function parseOtherKw(text: string): number | null {
  if (!/^\d+$/.test(text)) return null;
  const kw = Number(text);
  return kw >= MIN_OTHER_KW && kw <= MAX_OTHER_KW ? kw : null;
}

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
  const offered = size?.options.map((o) => o.kw) ?? [];

  // "Other": opened by its box, or already the case when the saved size is
  // not one of the boxes. `otherText` is what is typed; null means "show the
  // current size".
  const [otherOpen, setOtherOpen] = useState(false);
  const [otherText, setOtherText] = useState<string | null>(null);
  const isCustomValue = value !== null && !offered.includes(value);
  const otherActive = otherOpen || isCustomValue;
  const text = otherText ?? (isCustomValue ? String(value) : "");
  const typedKw = parseOtherKw(text);
  // Only a size with no box of its own needs pricing separately.
  const previewKw = otherActive && typedKw !== null && !offered.includes(typedKw) ? typedKw : null;
  const preview = useCheckSystemSizePreview(checkId, previewKw);

  // Start on the saved choice (a typed "Other" size included), else the
  // recommendation. After that the customer's pick is theirs to change.
  useEffect(() => {
    if (!size || size.options.length === 0 || value !== null) return;
    const saved = size.chosenKw !== null && Number.isInteger(size.chosenKw) ? size.chosenKw : null;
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

  const pickBox = (kw: number) => {
    setOtherOpen(false);
    setOtherText(null);
    onChange(kw);
  };

  const onOtherChange = (raw: string) => {
    const digits = raw.replace(/\D/g, "").slice(0, String(MAX_OTHER_KW).length);
    setOtherText(digits);
    const kw = parseOtherKw(digits);
    if (kw !== null) onChange(kw);
  };

  // The figures under the boxes: the box picked, or, for "Other", the
  // server's pricing of the typed size (ignored while it is for an older one).
  const customPreview = preview.data?.preview;
  const selected = otherActive
    ? (size.options.find((o) => o.kw === value) ?? (customPreview?.kw === value ? customPreview : null))
    : (size.options.find((o) => o.kw === value) ?? null);
  const pricing = otherActive && previewKw !== null && selected === null;
  // More than the roof holds: priced as asked, but the panels stop at the roof.
  const roofWhole = size.roofMaxKw !== null ? Math.floor(size.roofMaxKw) : null;
  const overRoof = otherActive && value !== null && roofWhole !== null && value > roofWhole;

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
          <SizeButton
            key={option.kw}
            option={option}
            active={!otherActive && option.kw === value}
            onPick={() => pickBox(option.kw)}
          />
        ))}
        <OtherButton active={otherActive} kw={otherActive ? typedKw : null} onPick={() => setOtherOpen(true)} />
      </div>

      {otherActive && (
        <div className="mt-3 rounded-[var(--radius-app)] border border-line bg-paper p-3">
          <label htmlFor="other-system-kw" className="block text-sm font-medium text-ink">
            Your own system size
          </label>
          <div className="mt-1.5 flex items-center gap-2">
            <input
              id="other-system-kw"
              type="text"
              inputMode="numeric"
              autoComplete="off"
              autoFocus
              placeholder="e.g. 20"
              value={text}
              onChange={(event) => onOtherChange(event.target.value)}
              aria-invalid={text !== "" && typedKw === null}
              className="w-28 rounded-[var(--radius-app)] border border-line bg-surface px-3 py-2 text-sm text-ink outline-none focus:border-blue"
            />
            <span className="text-sm text-ink-soft">kW</span>
          </div>
          {typedKw === null && (
            <p className="mt-1.5 text-xs text-ink-soft" role={text !== "" ? "alert" : undefined}>
              Enter a whole number from {MIN_OTHER_KW} to {MAX_OTHER_KW}.
              {value !== null ? ` Until then we'll use ${value} kW.` : ""}
            </p>
          )}
          {overRoof && (
            <p
              className="mt-2 flex items-start gap-1.5 rounded-[var(--radius-app)] border border-line bg-surface px-2.5 py-2 text-xs leading-relaxed text-ink-soft"
              role="status"
            >
              <TriangleAlert size={13} strokeWidth={1.75} className="mt-0.5 shrink-0 text-warn" aria-hidden="true" />
              <span>
                Your roof fits about {roofWhole} kW of panels. We&apos;ll price {value} kW as you asked, but the
                panel layout can only cover what fits. Your installer confirms the final size after the site
                visit.
              </span>
            </p>
          )}
        </div>
      )}

      {pricing && (
        <p className="mt-3 flex items-center gap-2 text-xs text-ink-soft" role="status">
          <Loader2 size={13} className="animate-spin" aria-hidden="true" /> Working out the cost of {value} kW…
        </p>
      )}
      {otherActive && previewKw !== null && preview.isError && (
        <p className="mt-3 text-xs text-ink-soft" role="alert">
          We couldn&apos;t price {previewKw} kW just now.{" "}
          <button type="button" onClick={() => preview.refetch()} className="font-medium text-blue underline">
            Try again
          </button>
        </p>
      )}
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

function OtherButton({ active, kw, onPick }: { active: boolean; kw: number | null; onPick: () => void }) {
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
      <span className="flex items-center gap-1 text-base font-semibold text-ink">
        {!active && <PencilLine size={14} strokeWidth={1.75} aria-hidden="true" />}
        {active && kw !== null ? `${kw} kW` : "Other"}
      </span>
      <span className="text-[11px] text-ink-soft">{active ? "Your own size" : "Enter kW"}</span>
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
