// -----------------------------------------------------------------------------
// Real auth calls against /app/auth/* — the one place the sign-in and sign-up
// screens go through, rather than each building its own fetchClient calls.
// -----------------------------------------------------------------------------

import { apiFetch } from "@/lib/api/fetchClient";
import {
  clearStoredSession,
  isAppRole,
  setStoredSession,
  type AppRole,
  type PortalRole,
  type StoredSession,
} from "@/lib/auth/session";
import { queryClient } from "@/lib/query/client";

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

/** Raised when an admin signs in to the app: admins use the website. */
export class AdminNotSupportedError extends Error {
  constructor() {
    super("Admin accounts use the Solar-Lead website. This app is for customers and vendors.");
  }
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

// Keeps the session only for roles the app serves. An admin's token is never
// stored, so nothing in the app can act as an admin.
function acceptSession(response: AuthResponse): StoredSession & { role: AppRole } {
  if (!isAppRole(response.user.role)) throw new AdminNotSupportedError();
  const session = toStoredSession(response) as StoredSession & { role: AppRole };
  queryClient.clear(); // nothing cached for a previous user may show
  setStoredSession(session);
  return session;
}

export async function login(email: string, password: string): Promise<StoredSession & { role: AppRole }> {
  const response = await apiFetch<AuthResponse>("/app/auth/login", {
    method: "POST",
    body: { email, password },
  });
  return acceptSession(response);
}

export interface SignupInput {
  name: string;
  email: string;
  password: string;
  phone?: string;
}

export async function signup(input: SignupInput): Promise<StoredSession & { role: AppRole }> {
  const response = await apiFetch<AuthResponse>("/app/auth/signup", {
    method: "POST",
    body: {
      name: input.name,
      email: input.email,
      password: input.password,
      // Self-service signup has no company name to offer — ownerOrg is a
      // required free-text field on the backend (it groups paid tenant
      // seats), so an individual consumer gets their own email as a
      // synthetic one-person org.
      ownerOrg: input.email,
    },
  });
  const session = acceptSession(response);

  if (input.phone) {
    try {
      await apiFetch("/app/customer/profile", {
        method: "PATCH",
        body: { phone: input.phone },
      });
    } catch {
      // Non-fatal — the account and session are already created; the
      // customer can set their phone later from the profile screen.
    }
  }

  return session;
}

export function logout(): void {
  clearStoredSession();
  queryClient.clear();
}

export async function getMe(): Promise<UserOut> {
  return apiFetch<UserOut>("/app/auth/me");
}
