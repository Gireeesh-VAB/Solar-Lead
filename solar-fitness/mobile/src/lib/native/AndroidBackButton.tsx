import { useEffect } from "react";
import { useIonRouter } from "@ionic/react";
import { App } from "@capacitor/app";
import { Capacitor } from "@capacitor/core";
import { runBackHandlers } from "@/lib/native/backButton";

// Open Ionic pop-ups, newest last. Closed ones stay in the page with this class.
const OVERLAYS = "ion-alert, ion-action-sheet, ion-popover, ion-modal";

async function closeTopOverlay(): Promise<boolean> {
  const open = Array.from(document.querySelectorAll<HTMLElement & { dismiss?: () => Promise<boolean> }>(OVERLAYS)).filter(
    (element) => !element.classList.contains("overlay-hidden")
  );
  const top = open[open.length - 1];
  if (!top?.dismiss) return false;
  await top.dismiss();
  return true;
}

/**
 * Android's back button: first anything a screen registered (wizard step,
 * pop-up), then an open Ionic pop-up, then one screen back, and from a root
 * screen it leaves the app. Does nothing in a desktop browser, except that the
 * development preview exposes the same steps as `window.__solarleadBack()` so
 * they can be tested without a phone.
 */
export function AndroidBackButton() {
  const ionRouter = useIonRouter();

  useEffect(() => {
    /** Returns what the press did. */
    const press = async (): Promise<"handled" | "back" | "exit"> => {
      if (await runBackHandlers()) return "handled";
      if (await closeTopOverlay()) return "handled";
      if (ionRouter.canGoBack()) {
        ionRouter.goBack();
        return "back";
      }
      return "exit";
    };

    if (!Capacitor.isNativePlatform()) {
      if (import.meta.env.DEV) (window as unknown as { __solarleadBack?: typeof press }).__solarleadBack = press;
      return;
    }

    let cancelled = false;
    let remove: (() => Promise<void>) | undefined;
    void App.addListener("backButton", async () => {
      if ((await press()) === "exit") void App.exitApp();
    }).then((handle) => {
      if (cancelled) void handle.remove();
      else remove = () => handle.remove();
    });

    return () => {
      cancelled = true;
      void remove?.();
    };
  }, [ionRouter]);

  return null;
}
