import { IonIcon, IonLabel, IonRouterOutlet, IonTabBar, IonTabButton, IonTabs } from "@ionic/react";
import { buildOutline, clipboardOutline, personOutline, speedometerOutline } from "ionicons/icons";
import { Route } from "react-router-dom";
import { SafeNavigate } from "@/lib/compat/SafeNavigate";
import { AccountCard } from "@/pages/shared/AccountCard";
import { PlaceholderPage } from "@/pages/shared/PlaceholderPage";

// Vendor area, mounted at /vendor/*: dashboard, jobs, installations, profile.
// Later stages add the job and installation detail screens to this outlet.
export function VendorShell() {
  return (
    <IonTabs>
      <IonRouterOutlet>
        <Route index element={<SafeNavigate to="/vendor/dashboard" when={(p) => p === "/vendor" || p === "/vendor/"} />} />
        <Route path="dashboard" element={<PlaceholderPage title="Dashboard" />} />
        <Route path="jobs" element={<PlaceholderPage title="Jobs" />} />
        <Route path="installations" element={<PlaceholderPage title="Installations" />} />
        <Route
          path="profile"
          element={
            <PlaceholderPage title="Profile">
              <AccountCard />
            </PlaceholderPage>
          }
        />
      </IonRouterOutlet>
      <IonTabBar slot="bottom">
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
