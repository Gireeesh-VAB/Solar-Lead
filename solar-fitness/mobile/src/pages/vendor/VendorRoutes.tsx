// The vendor screens as Ionic pages. Same pattern as
// pages/customer/CustomerRoutes.tsx: each page loads its data with the
// website's own hooks (lib/query/hooks.ts) and renders the website's own
// screen component, copied into this folder. On the website the job,
// capture, submission and profile pages fetched on the server; here they
// fetch on the phone.
import type { ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useParams } from "react-router-dom";
import Link from "next/link";
import { ChevronRight, ClipboardList, Compass, Settings } from "lucide-react";
import * as api from "@/lib/api/client";
import { useVendorJob, useVendorProfile } from "@/lib/query/hooks";
import { AccountCard } from "@/pages/shared/AccountCard";
import { AppPage, QueryView } from "@/pages/shared/AppPage";
import { EmptyState } from "@/components/ui/Primitives";
import { VendorSettingsClient } from "@/components/vendor/VendorSettingsClient";
import { VendorDashboardClient } from "./dashboard/VendorDashboardClient";
import { JobsListClient } from "./jobs/JobsListClient";
import { JobDetailContent } from "./jobs/detail/JobDetailContent";
import { CaptureTabs } from "./jobs/capture/CaptureTabs";
import { InstallationsListClient } from "./installations/InstallationsListClient";
import { InstallationDetailClient } from "./installations/detail/InstallationDetailClient";
import { SubmissionsListClient } from "./submissions/SubmissionsListClient";
import { SubmissionDetailContent } from "./submissions/detail/SubmissionDetailContent";
import { ServiceAreaClient } from "./service-area/ServiceAreaClient";
import { ProfileOverview } from "./profile/ProfileOverview";

/** Pull-to-refresh: reloads the given cached data and waits for it. */
function useReload(...keys: string[][]) {
  const qc = useQueryClient();
  return () => Promise.all(keys.map((queryKey) => qc.invalidateQueries({ queryKey })));
}

function Intro({ children }: { children: ReactNode }) {
  return <p className="mb-5 text-sm text-ink-soft">{children}</p>;
}

/** The job's site, once the job is known (the job carries its site id). */
function useJobSite(siteId: string | undefined) {
  return useQuery({
    queryKey: ["site", siteId ?? ""],
    queryFn: () => api.getSite(siteId!),
    enabled: !!siteId,
  });
}

function NotFound({ title, description }: { title: string; description: string }) {
  return (
    <div className="py-10">
      <EmptyState icon={<ClipboardList size={28} strokeWidth={1.5} />} title={title} description={description} />
    </div>
  );
}

export function VendorDashboardRoute() {
  const reload = useReload(["vendor-jobs"], ["vendor-profile"]);
  return (
    <AppPage title="Dashboard" onRefresh={reload}>
      <Intro>Your job queue and accuracy at a glance.</Intro>
      <VendorDashboardClient />
    </AppPage>
  );
}

export function VendorJobsRoute() {
  const reload = useReload(["vendor-jobs"]);
  return (
    <AppPage title="Job queue" onRefresh={reload}>
      <Intro>Jobs assigned to you after admin approval. Filter by status or sort by distance, deadline, or payout.</Intro>
      <JobsListClient />
    </AppPage>
  );
}

export function VendorJobRoute() {
  const { jobId = "" } = useParams();
  const job = useVendorJob(jobId);
  // The website showed the page without the site details if they failed to load.
  const site = useJobSite(job.data?.siteId);
  const reload = useReload(["vendor-job", jobId], ["site", job.data?.siteId ?? ""]);
  return (
    <AppPage title="Job" backHref="/vendor/jobs" onRefresh={reload} wide>
      <QueryView query={job} errorTitle="Could not load this job">
        {(data) => <JobDetailContent job={data} site={site.data ?? null} />}
      </QueryView>
    </AppPage>
  );
}

/** The on-site capture (boundary on the map, USN). Hides the tab bar, like the customer map screens. */
export function VendorCaptureRoute() {
  const { jobId = "" } = useParams();
  const job = useVendorJob(jobId);
  const site = useJobSite(job.data?.siteId);
  return (
    <AppPage title="Capture" backHref={`/vendor/jobs/${jobId}`}>
      <QueryView query={job} errorTitle="Could not load this job">
        {(jobData) => (
          <QueryView query={site} errorTitle="Could not load this site">
            {(siteData) => (
              <div className="space-y-4">
                <div>
                  <h1 className="text-xl font-semibold text-ink">{jobData.siteName}</h1>
                  <p className="mt-1 text-sm text-ink-soft">
                    Draw the site boundary and, where applicable, confirm the USN.
                  </p>
                </div>
                <CaptureTabs
                  jobId={jobData.id}
                  site={siteData}
                  showUsn={siteData.siteType === "ROOFTOP_RESIDENTIAL" || siteData.siteType === "ROOFTOP_CI"}
                />
              </div>
            )}
          </QueryView>
        )}
      </QueryView>
    </AppPage>
  );
}

export function VendorInstallationsRoute() {
  const reload = useReload(["vendor-installations"]);
  return (
    <AppPage title="Installations" onRefresh={reload}>
      <Intro>
        Projects that opened when the customer accepted their quotation. Advance the stage as work completes, capture QC
        and geotagged photos, then submit commissioning.
      </Intro>
      <InstallationsListClient />
    </AppPage>
  );
}

export function VendorInstallationRoute() {
  const { projectId = "" } = useParams();
  const reload = useReload(
    ["vendor-installation", projectId],
    ["installation-qc", projectId],
    ["installation-photos", projectId],
    ["installation-commissioning", projectId]
  );
  return (
    <AppPage title="Installation" backHref="/vendor/installations" onRefresh={reload} wide>
      <InstallationDetailClient key={projectId} projectId={projectId} />
    </AppPage>
  );
}

export function VendorSubmissionsRoute() {
  const reload = useReload(["vendor-submissions"]);
  return (
    <AppPage title="Submissions" backHref="/vendor/profile" onRefresh={reload}>
      <Intro>History of jobs you&apos;ve submitted, and their reconciliation status.</Intro>
      <SubmissionsListClient />
    </AppPage>
  );
}

export function VendorSubmissionRoute() {
  const { id = "" } = useParams();
  const job = useVendorJob(id);
  const reload = useReload(["vendor-job", id]);
  return (
    <AppPage title="Submission" backHref="/vendor/submissions" onRefresh={reload}>
      <QueryView query={job} errorTitle="Could not load this submission">
        {(data) =>
          data.status === "submitted" ? (
            <SubmissionDetailContent job={data} />
          ) : (
            <NotFound title="Not a submission" description="This job has not been submitted yet." />
          )
        }
      </QueryView>
    </AppPage>
  );
}

export function VendorServiceAreaRoute() {
  const reload = useReload(["vendor-profile"]);
  return (
    <AppPage title="Service area" backHref="/vendor/profile" onRefresh={reload}>
      <Intro>Your coverage region, and whether you&apos;re currently available for new jobs.</Intro>
      <ServiceAreaClient />
    </AppPage>
  );
}

const PROFILE_MENU = [
  { href: "/vendor/submissions", label: "Submissions", hint: "Payout and dispute status", icon: ClipboardList },
  { href: "/vendor/service-area", label: "Service area", hint: "Coverage and availability", icon: Compass },
  { href: "/vendor/profile/settings", label: "Settings", hint: "Account, security, notifications", icon: Settings },
];

/** The website's Profile overview, with a menu for the pages its sidebar linked to. */
export function VendorProfileRoute() {
  const profile = useVendorProfile();
  return (
    <AppPage title="Profile" onRefresh={() => profile.refetch()}>
      <div className="flex flex-col gap-6">
        <QueryView query={profile} errorTitle="Could not load your profile">
          {(data) => <ProfileOverview profile={data} />}
        </QueryView>
        <nav aria-label="More" className="overflow-hidden rounded-[var(--radius-app)] border border-line bg-surface">
          {PROFILE_MENU.map((item, i) => (
            <Link
              key={item.href}
              href={item.href}
              className={`flex items-center gap-3 px-4 py-3.5 ${i > 0 ? "border-t border-line" : ""}`}
            >
              <item.icon size={18} strokeWidth={1.75} className="text-brand" aria-hidden="true" />
              <span className="flex-1">
                <span className="block text-sm font-medium text-ink">{item.label}</span>
                <span className="block text-xs text-ink-faint">{item.hint}</span>
              </span>
              <ChevronRight size={16} strokeWidth={1.75} className="text-ink-faint" aria-hidden="true" />
            </Link>
          ))}
        </nav>
        <AccountCard />
      </div>
    </AppPage>
  );
}

export function VendorSettingsRoute() {
  return (
    <AppPage title="Settings" backHref="/vendor/profile">
      <Intro>Manage your account and application preferences.</Intro>
      <VendorSettingsClient />
    </AppPage>
  );
}
