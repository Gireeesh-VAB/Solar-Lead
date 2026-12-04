import { IonIcon, IonLabel, IonRouterOutlet, IonTabBar, IonTabButton, IonTabs } from "@ionic/react";
import { buildOutline, clipboardOutline, personOutline, speedometerOutline } from "ionicons/icons";
import { Route, useLocation } from "react-router-dom";
import { SafeNavigate } from "@/lib/compat/SafeNavigate";
import {
  VendorCaptureRoute,
  VendorDashboardRoute,
  VendorInstallationRoute,
  VendorInstallationsRoute,
  VendorJobRoute,
  VendorJobsRoute,
  VendorProfileRoute,
  VendorServiceAreaRoute,
  VendorSettingsRoute,
  VendorSubmissionRoute,
  VendorSubmissionsRoute,
} from "@/pages/vendor/VendorRoutes";

/** The capture screen is a map: it gets the whole screen, like the customer map screens. */
export const isVendorCapturePath = (p: string) => /^\/vendor\/jobs\/[^/]+\/capture\/?$/.test(p);

// Vendor area, mounted at /vendor/*: four tabs (dashboard, jobs, installations,
// profile) and the screens opened from them. Submissions, service area and
// settings - in the website's sidebar - open from the Profile tab.
export function VendorShell() {
  const { pathname } = useLocation();

  return (
    <IonTabs>
      <IonRouterOutlet>
        <Route index element={<SafeNavigate to="/vendor/dashboard" when={(p) => p === "/vendor" || p === "/vendor/"} />} />
        <Route path="dashboard" element={<VendorDashboardRoute />} />
        <Route path="jobs" element={<VendorJobsRoute />} />
        <Route path="jobs/:jobId" element={<VendorJobRoute />} />
        <Route path="jobs/:jobId/capture" element={<VendorCaptureRoute />} />
        <Route path="installations" element={<VendorInstallationsRoute />} />
        <Route path="installations/:projectId" element={<VendorInstallationRoute />} />
        <Route path="submissions" element={<VendorSubmissionsRoute />} />
        <Route path="submissions/:id" element={<VendorSubmissionRoute />} />
        <Route path="service-area" element={<VendorServiceAreaRoute />} />
        <Route path="profile" element={<VendorProfileRoute />} />
        <Route path="profile/settings" element={<VendorSettingsRoute />} />
      </IonRouterOutlet>
      <IonTabBar slot="bottom" className={isVendorCapturePath(pathname) ? "hidden" : undefined}>
        <IonTabButton tab="dashboard" href="/vendor/dashboard">
          <IonIcon icon={speedometerOutline} aria-hidden="true" />
          <IonLabel>Dashboard</IonLabel>
        </IonTabButton>
        <IonTabButton tab="jobs" href="/vendor/jobs">
          <IonIcon icon={clipboardOutline} aria-hidden="true" />
          <IonLabel>Jobs</IonLabel>
        </IonTabButton>
        <IonTabButton tab="installations" href="/vendor/installations">
          <IonIcon icon={buildOutline} aria-hidden="true" />
          <IonLabel>Installs</IonLabel>
        </IonTabButton>
        <IonTabButton tab="profile" href="/vendor/profile">
          <IonIcon icon={personOutline} aria-hidden="true" />
          <IonLabel>Profile</IonLabel>
        </IonTabButton>
      </IonTabBar>
    </IonTabs>
  );
}
