// Customer login is ON HOLD: "Get started" and "Analyze" go straight to the
// customer home page, and a visitor without a session is signed in as a guest
// customer behind the scenes (lib/api/auth.ts::ensureGuestSession). The login
// and sign-up pages are not deleted.
//
// Set to false to bring customer login back exactly as before.
// Vendor and admin login are not affected either way.
export const CUSTOMER_LOGIN_ON_HOLD = true;
