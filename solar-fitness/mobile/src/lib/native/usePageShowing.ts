import { useState } from "react";
import { useIonViewDidEnter, useIonViewWillLeave } from "@ionic/react";

/**
 * True while the Ionic screen this component sits in is the one showing.
 * Ionic keeps earlier screens mounted (hidden) when you move forward, so
 * anything heavy or anything that listens for input checks this. Must be used
 * inside an IonPage.
 */
export function usePageShowing(): boolean {
  const [showing, setShowing] = useState(true);
  useIonViewDidEnter(() => setShowing(true));
  useIonViewWillLeave(() => setShowing(false));
  return showing;
}
