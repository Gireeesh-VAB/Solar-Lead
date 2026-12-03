import type { ReactNode } from "react";
import { IonContent, IonHeader, IonPage, IonTitle, IonToolbar } from "@ionic/react";

/** A screen that is not built yet. Replaced stage by stage. */
export function PlaceholderPage({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <IonPage>
      <IonHeader>
        <IonToolbar>
          <IonTitle>{title}</IonTitle>
        </IonToolbar>
      </IonHeader>
      <IonContent fullscreen>
        <div className="mx-auto max-w-md space-y-4 px-5 py-5">
          {children ?? <p className="text-sm text-ink-soft">This screen is built in a later stage.</p>}
        </div>
      </IonContent>
    </IonPage>
  );
}
