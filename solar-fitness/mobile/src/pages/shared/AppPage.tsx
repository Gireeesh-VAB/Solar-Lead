import type { ReactNode } from "react";
import {
  IonBackButton,
  IonButtons,
  IonContent,
  IonFooter,
  IonHeader,
  IonPage,
  IonRefresher,
  IonRefresherContent,
  IonSpinner,
  IonTitle,
  IonToolbar,
} from "@ionic/react";
import type { UseQueryResult } from "@tanstack/react-query";
import { ErrorState } from "@/components/ui/Primitives";

interface AppPageProps {
  title: string;
  /** Shows a back arrow; used when the screen was opened directly (no history). */
  backHref?: string;
  /** Pull down to reload. */
  onRefresh?: () => Promise<unknown>;
  toolbarEnd?: ReactNode;
  /** Content width; most screens read best narrow on a phone anyway. */
  wide?: boolean;
  /** Stays at the bottom of the screen while the content scrolls. */
  footer?: ReactNode;
  children: ReactNode;
}

/** The frame every app screen uses: a toolbar, then scrolling content. */
export function AppPage({ title, backHref, onRefresh, toolbarEnd, wide, footer, children }: AppPageProps) {
  return (
    <IonPage>
      <IonHeader>
        <IonToolbar>
          {backHref && (
            <IonButtons slot="start">
              <IonBackButton defaultHref={backHref} text="" />
            </IonButtons>
          )}
          <IonTitle>{title}</IonTitle>
          {toolbarEnd && <IonButtons slot="end">{toolbarEnd}</IonButtons>}
        </IonToolbar>
      </IonHeader>
      <IonContent fullscreen>
        {onRefresh && (
          <IonRefresher
            slot="fixed"
            onIonRefresh={async (event) => {
              try {
                await onRefresh();
              } finally {
                event.detail.complete();
              }
            }}
          >
            <IonRefresherContent />
          </IonRefresher>
        )}
        <div className={`mx-auto w-full px-4 pb-10 pt-4 ${wide ? "max-w-3xl" : "max-w-xl"}`}>{children}</div>
      </IonContent>
      {footer && (
        <IonFooter>
          <div className="border-t border-line bg-surface px-4 py-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
            <div className={`mx-auto flex w-full gap-2 ${wide ? "max-w-3xl" : "max-w-xl"}`}>{footer}</div>
          </div>
        </IonFooter>
      )}
    </IonPage>
  );
}

/** Spinner while loading, a retry box on error, otherwise the content. */
export function QueryView<T>({
  query,
  errorTitle = "Could not load this",
  children,
}: {
  query: UseQueryResult<T>;
  errorTitle?: string;
  children: (data: T) => ReactNode;
}) {
  if (query.isPending) {
    return (
      <div className="flex justify-center py-16" role="status" aria-label="Loading">
        <IonSpinner name="crescent" />
      </div>
    );
  }
  if (query.isError) {
    return (
      <div className="py-10">
        <ErrorState title={errorTitle} description={query.error.message} onRetry={() => void query.refetch()} />
      </div>
    );
  }
  return <>{children(query.data)}</>;
}
