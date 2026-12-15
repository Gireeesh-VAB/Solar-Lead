/**
 * Carries the place a visitor chose on the landing page into the check
 * wizard (/check/start), which opens with the pin already on it.
 *
 * sessionStorage, not a query string: it survives the signup/login detour
 * a signed-out visitor may take on the way, without putting the address in
 * a URL (history, referrers, logs). It is read once and cleared, so a
 * later visit to the wizard does not start on a stale address.
 */

const KEY = "solarfit.pendingLocation";

/** Either a resolved point (a picked suggestion) or just the typed text,
 *  which the wizard geocodes itself. */
export type PendingLocation =
  | { kind: "point"; lat: number; lng: number; formatted?: string }
  | { kind: "text"; query: string };

export function savePendingLocation(location: PendingLocation): void {
  try {
    window.sessionStorage.setItem(KEY, JSON.stringify(location));
  } catch {
    // Storage unavailable — the wizard just opens empty.
  }
}

function parse(raw: string | null): PendingLocation | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as PendingLocation;
    if (value.kind === "point" && Number.isFinite(value.lat) && Number.isFinite(value.lng)) return value;
    if (value.kind === "text" && typeof value.query === "string" && value.query.trim()) return value;
  } catch {
    // Unreadable — treated as nothing saved.
  }
  return null;
}

/** Reads the saved location without removing it, so it is safe to call from
 *  a render-time initialiser (which React StrictMode runs twice). */
export function peekPendingLocation(): PendingLocation | null {
  try {
    return parse(window.sessionStorage.getItem(KEY));
  } catch {
    return null;
  }
}

/** Forget the saved location once the wizard has used it. */
export function clearPendingLocation(): void {
  try {
    window.sessionStorage.removeItem(KEY);
  } catch {
    // Nothing to clear.
  }
}
