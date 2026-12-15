"use client";

import { useUserAnalytics } from "@/lib/query/hooks";
import { Card, CardSkeleton, EmptyState, ErrorState } from "@/components/ui/Primitives";
import { DailyColumnChart, formatDay } from "@/components/admin/DailyColumnChart";
import { MiniBarChart } from "@/components/admin/MiniBarChart";

const HEADING = "mb-3 text-sm font-semibold uppercase tracking-wide text-ink-faint";

function formatDate(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

function formatDateTime(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
}

function Stat({ label, value, note }: { label: string; value: number; note: string }) {
  return (
    <Card className="h-full p-4">
      <p className="text-xs text-ink-soft">{label}</p>
      <p className="mt-1 font-mono tabular text-2xl text-ink">{value.toLocaleString("en-IN")}</p>
      <p className="mt-1 text-xs text-ink-faint">{note}</p>
    </Card>
  );
}

export function UserAnalyticsClient() {
  const analytics = useUserAnalytics();

  if (analytics.isLoading) {
    return (
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <CardSkeleton key={i} />
        ))}
      </div>
    );
  }

  if (analytics.isError || !analytics.data) {
    return <ErrorState description="Could not load user analytics." onRetry={() => analytics.refetch()} />;
  }

  const { totals, funnel, dailySignups, recentCustomers, recentGuests, windowDays } = analytics.data;
  const percent = (part: number) => (funnel.visitors ? `${Math.round((part / funnel.visitors) * 100)}%` : "0%");

  return (
    // minmax(0, 1fr) lets the wide tables scroll inside their cards on a phone
    // instead of stretching the whole page.
    <div className="grid grid-cols-[minmax(0,1fr)] gap-8">
      <section aria-labelledby="users-overview-heading">
        <h2 id="users-overview-heading" className={HEADING}>
          Overview
        </h2>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat
            label="Registered customers"
            value={totals.registeredCustomers}
            note={`${totals.newCustomers} joined in the last ${windowDays} days`}
          />
          <Stat
            label={`Active customers (${windowDays}d)`}
            value={totals.activeCustomers}
            note="Joined, signed in or checked a roof"
          />
          <Stat
            label="Guest visitors"
            value={totals.guestVisitors}
            note={`${totals.newGuests} new in the last ${windowDays} days`}
          />
          <Stat label="Vendor and admin logins" value={totals.vendorUsers + totals.admins} note={`${totals.vendorUsers} vendor, ${totals.admins} admin`} />
        </div>
      </section>

      <section aria-labelledby="users-signups-heading">
        <h2 id="users-signups-heading" className={HEADING}>
          Last {windowDays} days
        </h2>
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          <Card className="p-4">
            <p className="text-xs text-ink-soft">New registered customers per day</p>
            <DailyColumnChart title="New registered customers per day" data={dailySignups.map((d) => ({ day: d.day, value: d.customers }))} />
          </Card>
          <Card className="p-4">
            <p className="text-xs text-ink-soft">New guest visitors per day</p>
            <DailyColumnChart title="New guest visitors per day" data={dailySignups.map((d) => ({ day: d.day, value: d.guests }))} />
          </Card>
        </div>
        <details className="mt-2 text-sm">
          <summary className="cursor-pointer text-ink-soft">Show the daily numbers</summary>
          <Card className="mt-2 max-h-64 overflow-auto p-0">
            <table className="w-full text-left text-sm">
              <thead className="sticky top-0 bg-surface text-xs text-ink-faint">
                <tr>
                  <th className="px-4 py-2 font-medium">Day</th>
                  <th className="px-4 py-2 text-right font-medium">Registered</th>
                  <th className="px-4 py-2 text-right font-medium">Guests</th>
                </tr>
              </thead>
              <tbody>
                {[...dailySignups].reverse().map((d) => (
                  <tr key={d.day} className="border-t border-line">
                    <td className="px-4 py-1.5">{formatDay(d.day)}</td>
                    <td className="px-4 py-1.5 text-right font-mono tabular">{d.customers}</td>
                    <td className="px-4 py-1.5 text-right font-mono tabular">{d.guests}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </details>
      </section>

      <section aria-labelledby="users-funnel-heading">
        <h2 id="users-funnel-heading" className={HEADING}>
          How far they get
        </h2>
        <Card className="p-4">
          <p className="text-xs text-ink-soft">All time, customers and guests together</p>
          <div className="mt-3 max-w-2xl">
            <MiniBarChart
              title="How far visitors get"
              data={[
                { label: "Visitors", value: funnel.visitors, color: "var(--brand)" },
                { label: "Ran a check", value: funnel.ranACheck, color: "var(--brand)" },
                { label: "Raised enquiry", value: funnel.raisedAnEnquiry, color: "var(--brand)" },
              ]}
            />
          </div>
          <p className="mt-2 text-xs text-ink-faint">
            {percent(funnel.ranACheck)} ran a check, {percent(funnel.raisedAnEnquiry)} raised an enquiry. A guest is one browser,
            so the same person can be counted more than once.
          </p>
        </Card>
      </section>

      <section aria-labelledby="users-recent-heading">
        <h2 id="users-recent-heading" className={HEADING}>
          Newest registered customers
        </h2>
        {recentCustomers.length === 0 ? (
          <EmptyState title="No registered customers yet" description="They appear here once someone signs up." />
        ) : (
          <Card className="overflow-x-auto p-0">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead className="text-xs text-ink-faint">
                <tr>
                  <th className="px-4 py-2 font-medium">Customer</th>
                  <th className="px-4 py-2 font-medium">Joined</th>
                  <th className="px-4 py-2 font-medium">Last sign-in</th>
                  <th className="px-4 py-2 text-right font-medium">Checks</th>
                  <th className="px-4 py-2 text-right font-medium">Enquiries</th>
                </tr>
              </thead>
              <tbody>
                {recentCustomers.map((c) => (
                  <tr key={c.id} className="border-t border-line">
                    <td className="px-4 py-2">
                      <span className="block text-ink">{c.name}</span>
                      <span className="block text-xs text-ink-faint">{c.email}</span>
                    </td>
                    <td className="px-4 py-2 text-ink-soft">{formatDate(c.joinedAt)}</td>
                    <td className="px-4 py-2 text-ink-soft">{formatDate(c.lastLoginAt)}</td>
                    <td className="px-4 py-2 text-right font-mono tabular">{c.checks}</td>
                    <td className="px-4 py-2 text-right font-mono tabular">{c.enquiries}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        )}
      </section>

      <section aria-labelledby="users-guests-heading">
        <h2 id="users-guests-heading" className={HEADING}>
          Latest guest logins
        </h2>
        {recentGuests.length === 0 ? (
          <EmptyState title="No guest logins yet" description="They appear here once someone uses the app without signing up." />
        ) : (
          <Card className="overflow-x-auto p-0">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead className="text-xs text-ink-faint">
                <tr>
                  <th className="px-4 py-2 font-medium">Guest</th>
                  <th className="px-4 py-2 font-medium">First visit</th>
                  <th className="px-4 py-2 font-medium">Signed in again</th>
                  <th className="px-4 py-2 text-right font-medium">Checks</th>
                  <th className="px-4 py-2 text-right font-medium">Enquiries</th>
                </tr>
              </thead>
              <tbody>
                {recentGuests.map((g) => (
                  <tr key={g.id} className="border-t border-line">
                    {/* A short code, not the generated guest email. */}
                    <td className="px-4 py-2 font-mono text-ink">Guest {g.id.slice(0, 6)}</td>
                    <td className="px-4 py-2 text-ink-soft">{formatDateTime(g.firstVisitAt)}</td>
                    <td className="px-4 py-2 text-ink-soft">{formatDateTime(g.lastLoginAt)}</td>
                    <td className="px-4 py-2 text-right font-mono tabular">{g.checks}</td>
                    <td className="px-4 py-2 text-right font-mono tabular">{g.enquiries}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        )}
      </section>
    </div>
  );
}
