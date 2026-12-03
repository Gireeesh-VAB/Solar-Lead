import { IonIcon, IonLabel, IonRouterOutlet, IonTabBar, IonTabButton, IonTabs } from "@ionic/react";
import { documentTextOutline, homeOutline, personOutline } from "ionicons/icons";
import { Route, useLocation } from "react-router-dom";
import { SafeNavigate } from "@/lib/compat/SafeNavigate";
import { LanguageProvider } from "@/lib/i18n/LanguageContext";
import {
  BoundaryRoute,
  NewCheckRoute,
  ObstaclesRoute,
  StartCheckRoute,
  ChecksRoute,
  EnquiryRoute,
  HomeRoute,
  ProcessingRoute,
  ProfileRoute,
} from "@/pages/customer/CustomerRoutes";
import { lazy, Suspense } from "react";
import { IonSpinner } from "@ionic/react";

// The result screen brings charts and the 3D code; it is loaded when first opened.
const ResultRoute = lazy(() =>
  import("@/pages/customer/check/result/ResultRoute").then((m) => ({ default: m.ResultRoute }))
);

function LazyResult() {
  return (
    <Suspense
      fallback={
        <div className="ion-page flex items-center justify-center">
          <IonSpinner name="crescent" />
        </div>
      }
    >
      <ResultRoute />
    </Suspense>
  );
}

// Customer area: three tabs, plus the check screens (/check/...), which hide
// the tab bar so the map and result get the whole screen.
export function CustomerShell() {
  const { pathname } = useLocation();
  const inCheckFlow = pathname.startsWith("/check/");

  return (
    <LanguageProvider>
      <IonTabs>
        <IonRouterOutlet>
          <Route index element={<SafeNavigate to="/home" when={(p) => p === "/"} />} />
          <Route path="home" element={<HomeRoute />} />
          <Route path="checks" element={<ChecksRoute />} />
          <Route path="profile" element={<ProfileRoute />} />
          <Route path="check/:checkId/processing" element={<ProcessingRoute />} />
          <Route path="check/:checkId/enquiry" element={<EnquiryRoute />} />
          <Route path="check/start" element={<StartCheckRoute />} />
          <Route path="check/new" element={<NewCheckRoute />} />
          <Route path="check/:checkId/boundary" element={<BoundaryRoute />} />
          <Route path="check/:checkId/obstacles" element={<ObstaclesRoute />} />
          <Route path="check/:checkId/result" element={<LazyResult />} />
        </IonRouterOutlet>
        <IonTabBar slot="bottom" className={inCheckFlow ? "hidden" : undefined}>
          <IonTabButton tab="home" href="/home">
            <IonIcon icon={homeOutline} aria-hidden="true" />
            <IonLabel>Home</IonLabel>
          </IonTabButton>
          <IonTabButton tab="checks" href="/checks">
            <IonIcon icon={documentTextOutline} aria-hidden="true" />
            <IonLabel>My checks</IonLabel>
          </IonTabButton>
          <IonTabButton tab="profile" href="/profile">
            <IonIcon icon={personOutline} aria-hidden="true" />
            <IonLabel>Profile</IonLabel>
          </IonTabButton>
        </IonTabBar>
      </IonTabs>
    </LanguageProvider>
  );
}
