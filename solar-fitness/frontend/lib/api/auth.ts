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

/** A new customer account that now waits for the SMS code (backend
 *  routers/app_auth.py). */
export interface OtpChallenge {
  challengeId: string;
  /** Last 4 digits of the number the code went to; null when the account
   *  has no phone yet and the customer must give one (sendLoginCode). */
  phoneHint: string | null;
  codeSent: boolean;
  resendInSeconds: number;
}

type LoginResponse = AuthResponse | (OtpChallenge & { otpRequired: true });

export type LoginResult =
  | { kind: "session"; session: StoredSession }
  | { kind: "otp"; challenge: OtpChallenge };

function adoptSession(response: AuthResponse): StoredSession {
  const session = toStoredSession(response);
  setStoredSession(session);
  return session;
}

function toLoginResult(response: LoginResponse): LoginResult {
  if ("otpRequired" in response) {
    const { challengeId, phoneHint, codeSent, resendInSeconds } = response;
    return { kind: "otp", challenge: { challengeId, phoneHint, codeSent, resendInSeconds } };
  }
  return { kind: "session", session: adoptSession(response) };
}

/** Email and password, signed in straight away. Only a customer who never
 *  entered their sign-up code gets an OTP challenge, to finish with
 *  verifyLoginCode(). */
export async function startLogin(email: string, password: string): Promise<LoginResult> {
  const response = await apiFetch<LoginResponse>("/app/auth/login", {
    method: "POST",
    body: { email, password },
  });
  return toLoginResult(response);
}

/** Sign in where no SMS step can happen (the hidden guest accounts, which
 *  the backend never asks for a code). */
export async function login(email: string, password: string): Promise<StoredSession> {
  const result = await startLogin(email, password);
  if (result.kind === "otp") throw new Error("This account needs a verification code to sign in.");
  return result.session;
}

/** Send the code again, or for the first time to `phone` when the account
 *  had no number of its own. */
export async function sendLoginCode(challengeId: string, phone?: string): Promise<OtpChallenge> {
  const response = await apiFetch<OtpChallenge>("/app/auth/otp/send", {
    method: "POST",
    body: { challengeId, phone },
  });
  const { phoneHint, codeSent, resendInSeconds } = response;
  return { challengeId: response.challengeId, phoneHint, codeSent, resendInSeconds };
}

export async function verifyLoginCode(challengeId: string, code: string): Promise<StoredSession> {
  const response = await apiFetch<AuthResponse>("/app/auth/otp/verify", {
    method: "POST",
    body: { challengeId, code },
  });
  return adoptSession(response);
}

export interface SignupInput {
  name: string;
  email: string;
  password: string;
  phone?: string;
}

/** Create a customer account. A new customer gets an OTP challenge for the
 *  number they gave; the account is signed in once verifyLoginCode() passes. */
export async function startSignup(input: SignupInput): Promise<LoginResult> {
  const response = await apiFetch<LoginResponse>("/app/auth/signup", {
    method: "POST",
    body: {
      name: input.name,
      email: input.email,
      password: input.password,
      phone: input.phone,
      // Self-service signup has no company name to offer — ownerOrg is a
      // required free-text field on the backend (it groups paid tenant
      // seats), so an individual consumer gets their own email as a
      // synthetic one-person org. The consumer "checks" flow scopes by
      // the user's id, not this value, so it's otherwise unused for them.
      ownerOrg: input.email,
    },
  });
  return toLoginResult(response);
}

/** Sign up where no SMS step can happen (the hidden guest accounts). */
export async function signup(input: SignupInput): Promise<StoredSession> {
  const result = await startSignup(input);
  if (result.kind === "otp") throw new Error("This account needs a verification code.");
  return result.session;
}

// -----------------------------------------------------------------------------
// Guest access, used while customer login is on hold (lib/auth/loginHold.ts):
// a visitor without a session gets a guest customer account created behind
// the scenes. Its credentials are kept in this browser, so a returning
// visitor (or one whose token expired) is signed back into the SAME account
// and keeps their checks.
// -----------------------------------------------------------------------------

const GUEST_KEY = "solarfit.guest";
// Matches the backend's routers/app_checks.py::_GUEST_EMAIL_SUFFIX.
const GUEST_EMAIL_SUFFIX = "@guest.goharit.local";

/** Whether `email` is the generated address of a guest account — never shown
 *  to the visitor, who did not choose it. */
export function isGuestEmail(email: string): boolean {
  return email.endsWith(GUEST_EMAIL_SUFFIX);
}

/** Whether `session` is one of the guest accounts made behind the scenes. */
export function isGuestSession(session: StoredSession | null): boolean {
  return !!session && session.role === "customer" && isGuestEmail(session.email);
}

/** `next` from the page's URL — where to go after logging in — when it is a
 *  page of this site (never another site: "//host" is refused). */
export function safeNextPath(): string | null {
  if (typeof window === "undefined") return null;
  const next = new URLSearchParams(window.location.search).get("next");
  return next && next.startsWith("/") && !next.startsWith("//") ? next : null;
}

/** Just logged in or signed up as `session` while `previous` was a guest
 *  session: move the guest's checks to this account (the backend checks the
 *  guest token), and stop signing back in as that guest. Best effort — a
 *  failure leaves the checks with the guest and does not block the login. */
export async function adoptGuestChecks(previous: StoredSession | null, session: StoredSession): Promise<void> {
  if (!previous || !isGuestSession(previous) || session.role !== "customer" || previous.userId === session.userId) {
    return;
  }
  try {
    await apiFetch("/app/checks/claim-guest", { method: "POST", body: { guestToken: previous.token } });
    window.localStorage.removeItem(GUEST_KEY);
  } catch {
    // The checks stay with the guest account; nothing else depends on this.
  }
}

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
  const guest = { email: `guest-${randomHex(8)}${GUEST_EMAIL_SUFFIX}`, password: randomHex(16) };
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
