// -----------------------------------------------------------------------------
// The Android back button. Screens that have something to close first (a wizard
// step, a pop-up, a drawer) register a handler. The newest handler runs first;
// if it returns true the press is used up. When nothing handles it, the app
// goes back one screen, and leaves the app from a root screen.
// -----------------------------------------------------------------------------

export type BackHandler = () => boolean | Promise<boolean>;

const handlers: BackHandler[] = [];

export function addBackHandler(handler: BackHandler): () => void {
  handlers.push(handler);
  return () => {
    const index = handlers.lastIndexOf(handler);
    if (index >= 0) handlers.splice(index, 1);
  };
}

/** Runs the handlers, newest first. Resolves true when one of them used the press. */
export async function runBackHandlers(): Promise<boolean> {
  for (let i = handlers.length - 1; i >= 0; i--) {
    if (await handlers[i]()) return true;
  }
  return false;
}

export function backHandlerCount(): number {
  return handlers.length;
}
