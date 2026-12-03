import { IonButton } from "@ionic/react";
import { useNavigate } from "react-router-dom";
import { logout } from "@/lib/api/auth";
import { useSession } from "@/lib/auth/useSession";

/** Who is signed in, with a Sign out button. */
export function AccountCard() {
  const session = useSession();
  const navigate = useNavigate();
  if (!session) return null;
  return (
    <section className="rounded-[var(--radius-app)] border border-line bg-surface p-4">
      <p className="text-xs font-medium uppercase tracking-wide text-ink-faint">Signed in as</p>
      <p className="mt-1 text-base font-semibold text-ink">{session.name}</p>
      <p className="text-sm text-ink-soft">{session.email}</p>
      <p className="mt-0.5 text-xs capitalize text-ink-faint">{session.role}</p>
      <IonButton
        className="mt-3"
        fill="outline"
        onClick={() => {
          logout();
          navigate("/login", { replace: true });
        }}
      >
        Sign out
      </IonButton>
    </section>
  );
}
