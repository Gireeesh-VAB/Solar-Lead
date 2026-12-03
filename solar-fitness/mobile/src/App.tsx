import { useEffect, type ReactNode } from "react";
import { IonApp, IonRouterOutlet } from "@ionic/react";
import { IonReactRouter } from "@ionic/react-router";
import { Route, useNavigate } from "react-router-dom";
import { SafeNavigate, isCustomerPath, isPublicPath, isVendorPath } from "@/lib/compat/SafeNavigate";
import { setUnauthorizedHandler } from "@/lib/api/fetchClient";
import { ROLE_LANDING, type AppRole } from "@/lib/auth/session";
import { useSession } from "@/lib/auth/useSession";
import { AndroidBackButton } from "@/lib/native/AndroidBackButton";
import { queryClient } from "@/lib/query/client";
import { QueryProvider } from "@/lib/query/provider";
import LoginPage from "@/pages/auth/LoginPage";
import SignupPage from "@/pages/auth/SignupPage";
import { CustomerShell } from "@/shells/CustomerShell";
import { VendorShell } from "@/shells/VendorShell";

/** Sign-in and sign-up are only for people who are not signed in. */
function PublicOnly({ children }: { children: ReactNode }) {
  const session = useSession();
  if (session && (session.role === "customer" || session.role === "vendor")) {
    return <SafeNavigate to={ROLE_LANDING[session.role]} when={isPublicPath} />;
  }
  return <>{children}</>;
}

/** Keeps each role in its own area; anyone not signed in goes to sign-in. */
function RequireRole({ role, children }: { role: AppRole; children: ReactNode }) {
  const session = useSession();
  const owns = role === "vendor" ? isVendorPath : isCustomerPath;
  if (!session) return <SafeNavigate to="/login" when={owns} />;
  if (session.role !== role) {
    return (
      <SafeNavigate
        to={session.role === "customer" || session.role === "vendor" ? ROLE_LANDING[session.role] : "/login"}
        when={owns}
      />
    );
  }
  return <>{children}</>;
}

function AppRoutes() {
  const navigate = useNavigate();

  // The server said the session is no longer valid: clear cached data and sign in again.
  useEffect(() => {
    setUnauthorizedHandler(() => {
      queryClient.clear();
      navigate("/login", { replace: true });
    });
    return () => setUnauthorizedHandler(null);
  }, [navigate]);

  return (
    <>
      <AndroidBackButton />
      <IonRouterOutlet>
        <Route
          path="/login"
          element={
            <PublicOnly>
              <LoginPage />
            </PublicOnly>
          }
        />
        <Route
          path="/signup"
          element={
            <PublicOnly>
              <SignupPage />
            </PublicOnly>
          }
        />
        <Route
          path="/vendor/*"
          element={
            <RequireRole role="vendor">
              <VendorShell />
            </RequireRole>
          }
        />
        <Route
          path="/*"
          element={
            <RequireRole role="customer">
              <CustomerShell />
            </RequireRole>
          }
        />
      </IonRouterOutlet>
    </>
  );
}

export default function App() {
  return (
    <IonApp>
      <QueryProvider>
        <IonReactRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
          <AppRoutes />
        </IonReactRouter>
      </QueryProvider>
    </IonApp>
  );
}
