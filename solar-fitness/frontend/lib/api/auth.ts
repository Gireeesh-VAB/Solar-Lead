// -----------------------------------------------------------------------------
// Real auth calls against /app/auth/* — the one place LoginForm/SignupForm/
// UserMenu go through, rather than each building its own fetchClient calls.
// -----------------------------------------------------------------------------

import { apiFetch } from "@/lib/api/fetchClient";
import {
  clearStoredSession,
  setStoredSession,
  type PortalRole,
  type StoredSession,
} from "@/lib/auth/session";

interface UserOut {
  id: string;
  email: string;
  role: string;
  name: string;
  ownerOrg: string | null;
  vendorId: string | null;
  tier: string | null;
  status: string | null;
  billingContactEmail: string | null;
  createdAt: string;
}

interface AuthResponse {
  token: string;
  user: UserOut;
}

function toStoredSession(response: AuthResponse): StoredSession {
  return {
    token: response.token,
    userId: response.user.id,
    role: response.user.role as PortalRole,
    name: response.user.name,
    email: response.user.email,
  };
}

export async function login(email: string, password: string): Promise<StoredSession> {
  const response = await apiFetch<AuthResponse>("/app/auth/login", {
    method: "POST",
    body: { email, password },
  });
  const session = toStoredSession(response);
  setStoredSession(session);
  return session;
}

export interface SignupInput {
  name: string;
  email: string;
  password: string;
  phone?: string;
}

export async function signup(input: SignupInput): Promise<StoredSession> {
  const response = await apiFetch<AuthResponse>("/app/auth/signup", {
    method: "POST",
    body: {
      name: input.name,
      email: input.email,
      password: input.password,
      // Self-service signup has no company name to offer — ownerOrg is a
      // required free-text field on the backend (it groups paid tenant
      // seats), so an individual consumer gets their own email as a
      // synthetic one-person org. The consumer "checks" flow scopes by
      // the user's id, not this value, so it's otherwise unused for them.
      ownerOrg: input.email,
    },
  });
  const session = toStoredSession(response);
  setStoredSession(session);

  if (input.phone) {
    try {
      await apiFetch("/app/customer/profile", {
        method: "PATCH",
        body: { phone: input.phone },
      });
    } catch {
      // Non-fatal — the account and session are already created; the
      // customer can set their phone later from the profile page.
    }
  }

  return session;
}

// -----------------------------------------------------------------------------
// Guest access, used while customer login is on hold (lib/auth/loginHold.ts):
// a visitor without a session gets a guest customer account created behind
// the scenes. Its credentials are kept in this browser, so a returning
// visitor (or one whose token expired) is signed back into the SAME account
// and keeps their checks.
// -----------------------------------------------------------------------------

const GUEST_KEY = "solarfit.guest";

interface GuestCredentials {
  email: string;
  password: string;
}

function readGuest(): GuestCredentials | null {
  try {
    const raw = window.localStorage.getItem(GUEST_KEY);
    return raw ? (JSON.parse(raw) as GuestCredentials) : null;
  } catch {
    return null;
  }
}

function writeGuest(guest: GuestCredentials): void {
  try {
    window.localStorage.setItem(GUEST_KEY, JSON.stringify(guest));
  } catch {
    // Storage unavailable — a new guest account is made on the next visit.
  }
}

// crypto.getRandomValues, not randomUUID: randomUUID only exists in secure
// contexts, and the dev server is also opened over plain http on the LAN IP.
function randomHex(bytes: number): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return Array.from(buf, (b) => b.toString(16).padStart(2, "0")).join("");
}

async function createGuestSession(): Promise<StoredSession> {
  const saved = readGuest();
  if (saved) {
    try {
      return await login(saved.email, saved.password);
    } catch {
      // Account gone (e.g. the database was reset) — make a fresh one below.
    }
  }
  const guest = { email: `guest-${randomHex(8)}@guest.goharit.local`, password: randomHex(16) };
  const session = await signup({ name: "Guest", ...guest });
  writeGuest(guest);
  return session;
}

// Shared so concurrent callers (React StrictMode runs effects twice in dev)
// end up with one guest account, not two.
let guestInFlight: Promise<StoredSession> | null = null;

export function ensureGuestSession(): Promise<StoredSession> {
  guestInFlight ??= createGuestSession().finally(() => {
    guestInFlight = null;
  });
  return guestInFlight;
}

export function logout(): void {
  clearStoredSession();
}

export async function getMe(): Promise<UserOut> {
  return apiFetch<UserOut>("/app/auth/me");
}
