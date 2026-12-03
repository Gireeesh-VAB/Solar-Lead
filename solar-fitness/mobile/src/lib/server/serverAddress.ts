// -----------------------------------------------------------------------------
// The server the app talks to. On a phone there is no "localhost" server, so
// the address is typed once on the login screen and remembered on the device.
// The APK holds no server address of its own.
// -----------------------------------------------------------------------------

const STORAGE_KEY = "solarlead.serverAddress";

export type AddressResult = { ok: true; url: string } | { ok: false; error: string };

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * Turns what the user typed into a clean base address (no trailing slash).
 * `https` is required. Plain `http` is accepted only for localhost while
 * developing in a desktop browser: the Android app cannot call `http` at all.
 */
export function normalizeServerAddress(input: string, allowLocalHttp: boolean = import.meta.env.DEV): AddressResult {
  const text = input.trim();
  if (!text) return { ok: false, error: "Enter the server address." };

  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    return { ok: false, error: "That does not look like a web address." };
  }
  if (url.protocol === "http:") {
    if (!(allowLocalHttp && LOCAL_HOSTS.has(url.hostname))) {
      return { ok: false, error: "The address must start with https://" };
    }
  } else if (url.protocol !== "https:") {
    return { ok: false, error: "The address must start with https://" };
  }
  if (url.username || url.password) return { ok: false, error: "Do not put a user name or password in the address." };

  const path = url.pathname.replace(/\/+$/, "");
  return { ok: true, url: `${url.origin}${path}` };
}

export function getServerAddress(): string | null {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (stored) return stored;
  } catch {
    // storage unavailable: fall through to the build-time default
  }
  const fallback = import.meta.env.VITE_DEFAULT_API_URL as string | undefined;
  if (fallback) {
    const result = normalizeServerAddress(fallback);
    if (result.ok) return result.url;
  }
  return null;
}

export function setServerAddress(url: string): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, url);
  } catch {
    // storage unavailable: the address just will not be remembered
  }
}

export function clearServerAddress(): void {
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // nothing to clear
  }
}

/** Asks the server's /health endpoint. Never throws. */
export async function testServerAddress(url: string, timeoutMs = 8000): Promise<{ ok: boolean; message: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${url}/health`, { signal: controller.signal, headers: { Accept: "application/json" } });
    if (!response.ok) return { ok: false, message: `The server answered with an error (${response.status}).` };
    const data: unknown = await response.json().catch(() => null);
    if (data && typeof data === "object" && (data as { status?: unknown }).status === "ok") {
      return { ok: true, message: "Connected to the server." };
    }
    return { ok: false, message: "That address answered, but it does not look like the Solar-Lead server." };
  } catch {
    return {
      ok: false,
      message: "Could not reach the server. Check the address and your internet, and that the server allows this app.",
    };
  } finally {
    clearTimeout(timer);
  }
}
