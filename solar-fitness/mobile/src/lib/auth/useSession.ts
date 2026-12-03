import { useSyncExternalStore } from "react";
import { getStoredSession, subscribeSession, type StoredSession } from "@/lib/auth/session";

// getStoredSession() parses JSON on every call; cache by the raw string so
// useSyncExternalStore sees a stable object between changes.
let lastRaw: string | null | undefined;
let lastSession: StoredSession | null = null;

function snapshot(): StoredSession | null {
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem("solarfit.session");
  } catch {
    raw = null;
  }
  if (raw !== lastRaw) {
    lastRaw = raw;
    lastSession = getStoredSession();
  }
  return lastSession;
}

/** The signed-in user, or null. Updates when the user signs in or out. */
export function useSession(): StoredSession | null {
  return useSyncExternalStore(subscribeSession, snapshot, () => null);
}
