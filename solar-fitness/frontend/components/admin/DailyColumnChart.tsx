"use client";

import { useState } from "react";

// One count per day as columns, in the same no-dependency spirit as
// MiniBarChart. Single series, so no legend: the card's heading names it.

export type DailyDatum = { day: string; value: number };

const PLOT_H = 112;

/** "2026-01-05" → "5 Jan", without the browser's time zone shifting the day. */
export function formatDay(day: string): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
}

export function DailyColumnChart({ data, title }: { data: DailyDatum[]; title: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...data.map((d) => d.value));
  const total = data.reduce((sum, d) => sum + d.value, 0);
  const hovered = hover === null ? null : data[hover];

  return (
    <div>
      <p className="h-4 text-right text-xs text-ink-faint" aria-live="polite">
        {hovered ? `${formatDay(hovered.day)}: ${hovered.value}` : `Highest day: ${Math.max(0, ...data.map((d) => d.value))}`}
      </p>
      <div
        role="img"
        aria-label={`${title}: ${total} over ${data.length} days`}
        className="mt-1 flex items-end gap-[2px] border-b border-line"
        style={{ height: PLOT_H }}
        onPointerLeave={() => setHover(null)}
      >
        {data.map((d, i) => (
          // The whole column is the hover target, not just the bar.
          <div key={d.day} className="flex h-full min-w-0 flex-1 items-end justify-center" onPointerEnter={() => setHover(i)}>
            <div
              className="w-full max-w-4 rounded-t-[4px]"
              style={{
                height: d.value > 0 ? Math.max(3, (d.value / max) * PLOT_H) : 0,
                background: "var(--brand)",
                opacity: hover === null || hover === i ? 1 : 0.45,
              }}
            />
          </div>
        ))}
      </div>
      <div className="mt-1 flex justify-between text-[11px] text-ink-faint">
        <span>{data.length > 0 && formatDay(data[0].day)}</span>
        <span>{data.length > 0 && formatDay(data[data.length - 1].day)}</span>
      </div>
    </div>
  );
}
