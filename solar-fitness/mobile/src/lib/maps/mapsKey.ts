// The Google Maps key the app's maps use.
//
// APK build: read from `.env.production.local` (VITE_GOOGLE_MAPS_API_KEY), a file
// you create on this PC; it is never part of the code. Anyone who has the APK can
// read the key out of it, so use a SEPARATE key for the app, restricted to the
// Maps JavaScript API and to this app.
//
// Browser preview (`npm run dev`): vite.config.ts borrows the website's key from
// its .env.local for that session only; it is never written into a build.
export const MAPS_API_KEY: string = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined) ?? "";
