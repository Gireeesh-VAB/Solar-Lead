import { useEffect, useRef } from "react";
import { addBackHandler, type BackHandler } from "@/lib/native/backButton";
import { usePageShowing } from "@/lib/native/usePageShowing";

/**
 * While `active` AND its screen is the one showing, the Android back button
 * calls `handler` first. Return true when it handled the press.
 *
 * Without the "showing" check a wizard left behind (still mounted, hidden)
 * would catch the back presses meant for the screen in front of it. Must be
 * used inside an IonPage.
 */
export function useBackHandler(handler: BackHandler, active = true): void {
  const latest = useRef(handler);
  latest.current = handler;
  const showing = usePageShowing();

  useEffect(() => {
    if (!active || !showing) return;
    return addBackHandler(() => latest.current());
  }, [active, showing]);
}
