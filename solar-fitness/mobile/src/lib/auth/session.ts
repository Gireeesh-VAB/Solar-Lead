// -----------------------------------------------------------------------------
// Client-side auth session storage — the one place that reads/writes the
// stored bearer token, rather than scattering localStorage calls across
// login/signup/logout/the fetch wrapper.
//
// localStorage can throw (private mode, storage disabled) — every function
// here is defensive about that. (The website also mirrors the token into a
// cookie for its server-rendered pages; the app has none, so that is gone.)
// -----------------------------------------------------------------------------

export type PortalRole = "customer" | "vendor" | "admin";

export interface StoredSession {
  token: string;
  userId: string;
  role: PortalRole;
  name: string;
  email: string;
}

const SESSION_KEY = "solarfit.session";

// Screens re-check the session when it changes (sign in, sign out, expiry).
const listeners = new Set<() => void>();
export function subscribeSession(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
function notifySession(): void {
  listeners.forEach((listener) => listener());
}

export function getStoredSession(): StoredSession | null {
  try {
    const raw = window.localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as StoredSession;
  } catch {
    return null;
  }
}

export function setStoredSession(session: StoredSession): void {
  try {
    window.localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  } catch {
    // Storage unavailable — the session just won't persist across restarts.
  }
  notifySession();
}

export function clearStoredSession(): void {
  try {
    window.localStorage.removeItem(SESSION_KEY);
  } catch {
    // Nothing to clean up if storage never worked.
  }
  notifySession();
}

export function getStoredToken(): string | null {
  return getStoredSession()?.token ?? null;
}

/** The mobile app serves customers and vendors only; admins use the website. */
export type AppRole = Exclude<PortalRole, "admin">;

export const ROLE_LANDING: Record<AppRole, string> = {
  customer: "/home",
  vendor: "/vendor/dashboard",
};

export function isAppRole(role: string): role is AppRole {
  return role === "customer" || role === "vendor";
}
