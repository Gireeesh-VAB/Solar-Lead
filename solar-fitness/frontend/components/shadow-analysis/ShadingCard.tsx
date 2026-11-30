"use client";

// Yearly shading on the packed panel layout: how much sunlight shadows take
// away, what causes it, and when. Information only; it does not change the
// verdict or the generation estimate shown elsewhere on the page.
import { AlertTriangle, Info, Loader2 } from "lucide-react";
import { Card } from "@/components/ui/Primitives";
import { obstacleName } from "./obstacleNames";
import { useShadingReport } from "./useShading";
import type { ShadingReport } from "./api";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const pct = (value: number) => (value > 0 && value < 0.1 ? "<0.1%" : `${value.toFixed(1)}%`);

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-[var(--radius-app)] border border-line bg-surface-2 px-2 py-3 text-center">
      <p className="text-base font-semibold text-ink">{value}</p>
      <p className="mt-0.5 text-[11px] text-ink-faint">{label}</p>
    </div>
  );
}

function MonthChart({ values }: { values: number[] }) {
  // At least a 2% scale, so a tiny loss does not draw as a full-height bar.
  const top = Math.max(2, ...values);
  return (
    <div>
      <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-faint">Loss by month</p>
      <ul className="flex h-24 items-end gap-1">
        {values.map((value, i) => (
          <li
            key={MONTHS[i]}
            className="flex h-full flex-1 flex-col justify-end"
            title={`${MONTHS[i]}: ${pct(value)}`}
            aria-label={`${MONTHS[i]}: ${pct(value)}`}
          >
            <span
              className="block w-full rounded-t-sm bg-amber"
              style={{ height: `${(value / top) * 100}%`, minHeight: value > 0 ? 2 : 0 }}
            />
          </li>
        ))}
      </ul>
      <div aria-hidden="true" className="mt-1 flex gap-1 text-center text-[10px] text-ink-faint">
        {MONTHS.map((month) => (
          <span key={month} className="flex-1">
            {month[0]}
          </span>
        ))}
      </div>
      <p className="mt-1 text-[11px] text-ink-faint">Chart scale: 0 to {pct(top)} lost</p>
    </div>
  );
}

function Report({ report }: { report: ShadingReport }) {
  const causes = report.obstacles.filter((o) => o.lossPct > 0).slice(0, 5);
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-3 gap-2">
        <Figure label="Sunlight lost a year" value={pct(report.annualLossPct ?? 0)} />
        <Figure label="Panels losing over 1%" value={`${report.affectedPanels} of ${report.panelCount}`} />
        <Figure label="From rows of panels" value={pct(report.rowLossPct ?? 0)} />
      </div>

      <div>
        <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-ink-faint">Main causes</p>
        {causes.length === 0 && (report.rowLossPct ?? 0) === 0 ? (
          <p className="text-sm text-ink-soft">No marked object or panel row casts a shadow worth counting.</p>
        ) : (
          <ul className="divide-y divide-line text-sm">
            {causes.map((cause) => (
              <li key={cause.id} className="flex justify-between gap-3 py-1.5">
                <span className="text-ink">
                  {obstacleName(cause.type)}
                  <span className="text-ink-faint"> · taken as {cause.heightM} m tall</span>
                </span>
                <span className="shrink-0 font-medium text-ink">{pct(cause.lossPct)}</span>
              </li>
            ))}
            {(report.rowLossPct ?? 0) > 0 && (
              <li className="flex justify-between gap-3 py-1.5">
                <span className="text-ink">Rows of panels shading each other</span>
                <span className="shrink-0 font-medium text-ink">{pct(report.rowLossPct ?? 0)}</span>
              </li>
            )}
          </ul>
        )}
        {causes.length > 1 && (
          <p className="mt-1 text-[11px] text-ink-faint">
            Shadows can overlap, so these may add up to more than the total.
          </p>
        )}
      </div>

      {report.monthlyLossPct.length === 12 && <MonthChart values={report.monthlyLossPct} />}
    </div>
  );
}

export function ShadingCard({ checkId }: { checkId: string }) {
  const shading = useShadingReport(checkId);

  if (shading.isLoading) {
    return (
      <Card className="flex items-center justify-center gap-2 p-6 text-sm text-ink-soft">
        <Loader2 className="animate-spin" size={18} aria-hidden="true" />
        Tracing a year of shadows. This can take a few seconds.
      </Card>
    );
  }

  const report = shading.data;
  if (shading.isError || !report || report.status !== "ok") {
    return (
      <Card className="p-4 text-sm text-ink-soft">
        {shading.isError
          ? "Couldn't work out the shading. Try again in a moment."
          : (report?.reason ?? "Shading isn't available for this check yet.")}
      </Card>
    );
  }

  return (
    <Card className="space-y-4 p-4">
      <Report report={report} />
      {report.warnings.map((warning) => (
        <p
          key={warning}
          className="flex items-start gap-2 rounded-[var(--radius-app)] px-3 py-2 text-xs"
          style={{ background: "var(--warn-bg)", color: "var(--warn)" }}
        >
          <AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
          {warning}
        </p>
      ))}
      <p className="flex items-start gap-2 text-[11px] leading-relaxed text-ink-faint">
        <Info size={13} className="mt-0.5 shrink-0" aria-hidden="true" />
        An estimate for a typical weather year. It counts only objects marked on this roof and the panels
        themselves, not trees off the roof, nearby buildings or parapet walls. Object heights are typical
        values, not measurements. It does not change the result or the energy estimate above.
      </p>
    </Card>
  );
}
