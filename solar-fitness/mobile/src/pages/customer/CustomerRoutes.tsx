// The customer screens as Ionic pages. Each one loads its data with the
// website's own hooks (lib/query/hooks.ts) and renders the website's own
// screen component, copied into this folder. On the website these pages
// fetched on the server; here they fetch on the phone.
import { useRef } from "react";
import {
  IonBackButton,
  IonButtons,
  IonContent,
  IonHeader,
  IonPage,
  IonTitle,
  IonToolbar,
} from "@ionic/react";
import { useQuery } from "@tanstack/react-query";
import { useParams } from "react-router-dom";
import { SafeNavigate } from "@/lib/compat/SafeNavigate";
import * as api from "@/lib/api/client";
import { StartCheckWizard } from "./check/start/StartCheckWizard";
import { NewCheckForm } from "./check/new/NewCheckForm";
import { BoundaryEditorClient } from "./check/boundary/BoundaryEditorClient";
import { ObstacleMarkerClient } from "./check/obstacles/ObstacleMarkerClient";
import { LanguageSwitcher } from "@/components/layout/LanguageSwitcher";
import { useCheck, useChecks, useCustomerProfile } from "@/lib/query/hooks";
import { AccountCard } from "@/pages/shared/AccountCard";
import { AppPage, QueryView } from "@/pages/shared/AppPage";
import { HomeClient } from "./home/HomeClient";
import { ChecksListClient } from "./checks/ChecksListClient";
import { ProfileForm } from "./profile/ProfileForm";
import { ProcessingClient } from "./check/processing/ProcessingClient";
import { EnquiryClient } from "./check/enquiry/EnquiryClient";

export function HomeRoute() {
  const checks = useChecks();
  return (
    <AppPage title="Solar Check" onRefresh={() => checks.refetch()} toolbarEnd={<LanguageSwitcher />}>
      <QueryView query={checks} errorTitle="Could not load your checks">
        {(data) => <HomeClient checks={data} />}
      </QueryView>
    </AppPage>
  );
}

export function ChecksRoute() {
  const checks = useChecks();
  return (
    <AppPage title="My checks" onRefresh={() => checks.refetch()}>
      <div className="flex flex-col gap-5">
        <p className="text-sm text-ink-soft">Every location you&apos;ve checked, with its latest result.</p>
        <QueryView query={checks} errorTitle="Could not load your checks">
          {(data) => <ChecksListClient checks={data} />}
        </QueryView>
      </div>
    </AppPage>
  );
}

export function ProfileRoute() {
  const profile = useCustomerProfile();
  return (
    <AppPage title="Profile" onRefresh={() => profile.refetch()}>
      <div className="flex flex-col gap-6">
        <QueryView query={profile} errorTitle="Could not load your profile">
          {(data) => <ProfileForm profile={data} />}
        </QueryView>
        <section className="flex items-center justify-between rounded-[var(--radius-app)] border border-line bg-surface p-4">
          <span className="text-sm font-medium text-ink">Language</span>
          <LanguageSwitcher />
        </section>
        <AccountCard />
      </div>
    </AppPage>
  );
}

export function ProcessingRoute() {
  const { checkId = "" } = useParams();
  return (
    <AppPage title="Checking your roof" backHref="/home">
      {/* key: a different check starts a fresh job */}
      <ProcessingClient key={checkId} checkId={checkId} />
    </AppPage>
  );
}

/**
 * The website decided on the server whether this step still applies. Here the
 * check is loaded first, and the decision is taken ONCE, on fresh data — so the
 * success message after raising the enquiry is not cut short when the check
 * reloads with its new status.
 */
export function EnquiryRoute() {
  const { checkId = "" } = useParams();
  const check = useCheck(checkId);
  const decision = useRef<string | null>(null);

  if (decision.current === null && check.data && !check.isFetching) {
    const assessment = check.data.latestAssessment;
    decision.current = !assessment
      ? `/check/${checkId}/processing`
      : assessment.reviewStatus !== "not_submitted"
        ? `/check/${checkId}/result`
        : "show";
  }
  if (decision.current && decision.current !== "show") {
    const here = `/check/${checkId}/enquiry`;
    return <SafeNavigate to={decision.current} when={(p) => p === here} />;
  }

  return (
    <AppPage title="Raise an enquiry" backHref={`/check/${checkId}/result`}>
      <QueryView query={check} errorTitle="Could not load this check">
        {(data) =>
          decision.current === "show" && data.latestAssessment ? (
            <EnquiryClient
              checkId={checkId}
              checkName={data.name}
              verdict={data.latestAssessment.verdict}
              capacityKwp={data.latestAssessment.capacityKwp}
            />
          ) : null
        }
      </QueryView>
    </AppPage>
  );
}

/**
 * The check, re-read from the server when the screen opens (not served from
 * cache). The roof-outline and obstacle screens act on the roof outline, and
 * the website loaded it fresh on the server for every visit.
 */
function useFreshCheck(checkId: string) {
  const query = useQuery({
    queryKey: ["check", checkId],
    queryFn: () => api.getCheck(checkId),
    refetchOnMount: "always",
    enabled: checkId !== "",
  });
  // Until this screen's own fetch is back, show the spinner, not old data.
  return query.isFetchedAfterMount ? query : ({ ...query, isPending: true } as typeof query);
}

/** The map-driven wizard. Fills the screen; its steps scroll on their own. */
export function StartCheckRoute() {
  return (
    <IonPage>
      <IonHeader>
        <IonToolbar>
          <IonButtons slot="start">
            <IonBackButton defaultHref="/home" text="" />
          </IonButtons>
          <IonTitle>New check</IonTitle>
        </IonToolbar>
      </IonHeader>
      <IonContent scrollY={false}>
        <StartCheckWizard />
      </IonContent>
    </IonPage>
  );
}

export function NewCheckRoute() {
  return (
    <AppPage title="Check a new location" backHref="/home">
      <div className="space-y-6">
        <p className="text-sm text-ink-soft">
          Search for an address, use your current location, or drop a pin on the map.
        </p>
        <NewCheckForm />
      </div>
    </AppPage>
  );
}

export function BoundaryRoute() {
  const { checkId = "" } = useParams();
  const check = useFreshCheck(checkId);
  return (
    <AppPage title="Confirm your roof" backHref={`/check/${checkId}/result`}>
      <QueryView query={check} errorTitle="Could not load this check">
        {(data) => <BoundaryEditorClient check={data} />}
      </QueryView>
    </AppPage>
  );
}

export function ObstaclesRoute() {
  const { checkId = "" } = useParams();
  const check = useFreshCheck(checkId);
  return (
    <AppPage title="What's on your roof" backHref="/home">
      <QueryView query={check} errorTitle="Could not load this check">
        {(data) => <ObstacleMarkerClient check={data} />}
      </QueryView>
    </AppPage>
  );
}

/** Screens that arrive in later stages. */
export function NotYetRoute({ title, stage }: { title: string; stage: number }) {
  return (
    <AppPage title={title} backHref="/home">
      <div className="rounded-[var(--radius-app)] border border-dashed border-line px-6 py-10 text-center">
        <p className="text-sm font-medium text-ink">{title}</p>
        <p className="mt-1 text-xs text-ink-faint">This screen is added to the app in stage {stage}.</p>
      </div>
    </AppPage>
  );
}
