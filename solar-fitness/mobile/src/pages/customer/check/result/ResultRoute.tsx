// The result screen. Stands in for the website's server page
// (app/(customer)/check/[checkId]/result/page.tsx): same content, same
// actions, but the check is loaded on the phone and the two buttons sit in a
// bar at the bottom of the screen (the website's sticky phone bar).
import { useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import Link from "next/link";
import { useParams } from "react-router-dom";
import { Button } from "@/components/ui/Primitives";
import { UsnCaptureFlow } from "@/components/sites/UsnCaptureFlow";
import { useCheck } from "@/lib/query/hooks";
import { AppPage, QueryView } from "@/pages/shared/AppPage";
import { AnimatedSection } from "./AnimatedSection";
import { ResultPageContent } from "./ResultPageContent";

// domain/site.py's BILLING_LINKED_SITE_TYPES (as on the website page).
const BILLING_LINKED_SITE_TYPES = new Set(["ROOFTOP_RESIDENTIAL", "ROOFTOP_CI"]);
const POSITIVE_VERDICTS = new Set(["SUITABLE", "SUITABLE_SUBJECT_TO_SURVEY", "CONDITIONAL"]);

export function ResultRoute() {
  const { checkId = "" } = useParams();
  const check = useCheck(checkId);
  const queryClient = useQueryClient();

  // Pull down: reload the check and everything shown about it. The building
  // height is left alone: asking for it again can be a paid Google request.
  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({
        queryKey: ["check", checkId],
        predicate: (q) => q.queryKey[2] !== "building-height",
      }),
      queryClient.invalidateQueries({ queryKey: ["check-installation", checkId] }),
    ]);

  const assessment = check.data?.latestAssessment;
  const footer =
    check.data && assessment ? (
      <>
        <Link href="/check/new" className="flex-1">
          <Button variant="secondary" className="w-full">
            Check another location
          </Button>
        </Link>
        {POSITIVE_VERDICTS.has(assessment.verdict) && (
          <EnquiryCta checkId={check.data.id} reviewStatus={assessment.reviewStatus} />
        )}
      </>
    ) : undefined;

  return (
    <AppPage title="Your result" backHref="/checks" onRefresh={refresh} footer={footer}>
      <QueryView query={check} errorTitle="Could not load this check">
        {(data) =>
          !data.latestAssessment ? (
            <div className="mx-auto flex max-w-sm flex-col items-center gap-4 py-16 text-center">
              <Loader2 size={28} strokeWidth={1.75} className="animate-spin text-brand" aria-hidden="true" />
              <p className="text-sm text-ink-soft">Still finishing up this check.</p>
              <Link href={`/check/${checkId}/processing`}>
                <Button variant="secondary">Go to processing</Button>
              </Link>
            </div>
          ) : (
            <div>
              <ResultPageContent assessment={data.latestAssessment} check={data} />
              {BILLING_LINKED_SITE_TYPES.has(data.siteType) && (
                <AnimatedSection className="mt-4">
                  <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-faint">
                    Electricity connection number (USN)
                  </p>
                  <UsnCaptureFlow site={data} mobile />
                </AnimatedSection>
              )}
            </div>
          )
        }
      </QueryView>
    </AppPage>
  );
}

// As on the website: once an enquiry is raised, its status replaces the button.
function EnquiryCta({ checkId, reviewStatus }: { checkId: string; reviewStatus?: string }) {
  if (!reviewStatus || reviewStatus === "not_submitted") {
    return (
      <Link href={`/check/${checkId}/enquiry`} className="flex-1">
        <Button className="w-full">Raise enquiry</Button>
      </Link>
    );
  }
  const label =
    reviewStatus === "pending"
      ? "Enquiry submitted — pending review"
      : reviewStatus === "approved"
        ? "Enquiry approved — vendor assigned"
        : reviewStatus === "rejected"
          ? "Enquiry not approved"
          : "Enquiry submitted";
  return (
    <Button className="flex-1" variant="secondary" disabled title={label}>
      {label}
    </Button>
  );
}
