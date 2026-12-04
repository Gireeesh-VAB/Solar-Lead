# Solar-Lead mobile (Android)

Ionic React 9 + Capacitor 9 app for **customers and vendors**. Admins keep using the website.
The code started as a copy of `E:\Solar-Lead-main\Solar-Lead-main\solar-fitness\frontend`
(`src/lib` and parts of `src/components`); changes to the website do not flow in by themselves.

Working copy: `E:\Solar-Lead-mobile`. In git: branch `Goharit-app`, folder `solar-fitness/mobile` (copied there for
each push; `node_modules`, build output and the APK are left out — run `npm install` after a fresh clone).

## Status

| Stage | What | State |
|---|---|---|
| 1 | Tools on drive E, empty app, first APK | done |
| 2 | Theme, server address, sign in / sign up, tabs, Android back button | done |
| 3 | Customer: home, my checks, profile, processing, enquiry | done |
| 4 | Customer: new check, roof boundary, obstacles (maps) | done (maps not yet tried with a key) |
| 5 | Customer: result, savings, shading, 3D, installation | done (3D tested with faked height / satellite picture) |
| 6 | Vendor: dashboard, jobs, job survey forms with photos, capture, installations, submissions, service area, profile, settings | done (map drawing and camera not yet tried on a phone) |
| 7 | Final APK and install guide (`INSTALL.md`) | done 2026-12-04 (7.18 MB debug APK; needs a server and a Maps key before real use) |

## Folders

| Path | What |
|---|---|
| `src/lib` | server calls, data hooks, types, language, theme (copied from the website, see below) |
| `src/components` | shared pieces (copied ones keep the website's names) |
| `src/pages`, `src/shells` | Ionic screens and the customer / vendor tab bars |
| `android/` | the Android project made by Capacitor |
| `tools-env.ps1` | points Java, Android SDK, Gradle, npm cache and temp files at `E:\Android-tools` for one window |
| `build-apk.ps1` | builds `release\solar-lead-debug.apk` |

Tools (all on E): `E:\Android-tools\jdk-21` (Temurin 21), `E:\Android-tools\sdk` (platform 37, build tools 37),
`E:\Android-tools\gradle`. Nothing is installed on drive C and no Windows setting is changed.

## Changed from the website copy

- `lib/api/fetchClient.ts`: the server address is read at run time (`lib/server/serverAddress.ts`), not from
  `NEXT_PUBLIC_API_BASE_URL`; an expired session calls a handler the app registers instead of reloading the page;
  a wrong current password on change-password no longer signs the user out.
- `lib/auth/session.ts`: no cookie (no server pages); notifies screens on sign in / out; admin has no landing.
- `lib/api/auth.ts`: admin accounts are refused and their token is not kept; cached data is cleared on sign in / out.
- `lib/query/`: one shared query client (`client.ts`) so sign out can clear it.
- Removed: `lib/api/serverFetch.ts`, `lib/hooks/useCanGoBack.ts`, fixtures other than `customer.ts`.

## How website screens are reused

Website screen components are copied with their own names (e.g. `pages/customer/home/HomeClient.tsx`) and kept as
close to the original as possible:

- `next/link` and `next/navigation` resolve to small stand-ins in `src/lib/compat` (see `vite.config.ts`,
  `tsconfig.json`), so copied files keep their imports. `router.refresh()` reloads cached data.
- The website's server pages (`page.tsx`) are replaced by Ionic pages in `pages/customer/CustomerRoutes.tsx`, which
  load data with the same hooks (`lib/query/hooks.ts`) and show a spinner / retry box.
- Ionic's global CSS is imported in the lowest CSS layer (`styles/app.css`), so the website's Tailwind classes win.
- Edits made to copied screens are marked with a "Mobile app:" comment: refresh data after a check finishes
  (`ProcessingClient`), replace instead of push after an enquiry (`EnquiryClient`), switch knob position
  (`ProfileForm`; the website has the same fault).

## Map screens on a phone (stage 4)

Changes to the copied map code, each marked "Mobile app:" in the file:

- `components/map/RoofBoundaryEditor.tsx`: tap a corner -> "Remove this corner?" (phones have no right-click);
  the outline itself is not draggable, so a finger on the roof pans the map instead of moving the whole shape.
- `components/map/CropRectangleSelector.tsx`, `FreehandPolygonSelector.tsx`: bigger drag handles.
- `components/map/BuildingSelector.tsx`: "Undo last point" while tracing; panels span the phone width; "Tap" wording.
- `components/map/RoofCropEditor.tsx`: phone-width panels, "Tap a corner" wording.
- `pages/customer/check/start/StartCheckWizard.tsx`: fills the app screen; Android back steps back one wizard step.
- `pages/customer/check/obstacles/ObstacleTypeDialog.tsx`: Android back closes the pop-up.
- `pages/customer/check/new/NewCheckForm.tsx`: main button at the screen bottom (no tab bar on check screens).
- `android/app/src/main/AndroidManifest.xml`: location permission for "Use my current location" (Android asks the
  user the first time; Capacitor passes the answer to the web view).

## Result screen (stage 5)

- `pages/customer/check/result/ResultRoute.tsx` (new) stands in for the website's server page: same content
  (`ResultPageContent`, USN entry), the two buttons in a bar at the screen bottom, pull down to reload.
  The other files in that folder are website copies.
- The result screen, three.js, MUI and the charts load only when first opened (`shells/CustomerShell.tsx`,
  `components/panorama/Scene3DSection.tsx`, `components/solar-viewer/SolarViewerPanel.tsx`), so the app starts fast.
- `Scene3DSection.tsx`: the 3D view is dropped while another screen is in front (`lib/native/usePageShowing.ts`);
  `VITE_VIEWER_3D=classic` replaces `NEXT_PUBLIC_VIEWER_3D`. `VabViewer.tsx`: 360 px high so the page can still be
  scrolled past it.
- 3D tests: `node --test src/components/solar-viewer/adapter/adapter.test.mjs` (39 tests).
- Opening 3D asks the server for the building height and a satellite picture: both are paid Google requests.

## Vendor screens (stage 6)

- Tabs: Dashboard, Jobs, Installs, Profile (`shells/VendorShell.tsx`). Submissions, service area and settings (in the
  website's sidebar) open from the Profile screen's menu. Ionic tabs remember the last screen in each tab: tapping a tab
  again goes back to its list.
- `pages/vendor/VendorRoutes.tsx` stands in for the website's server pages (job, capture, submission, profile): same
  content, loaded on the phone. `JobDetailContent.tsx`, `SubmissionDetailContent.tsx`, `ProfileOverview.tsx` are those
  pages as plain components. The other files under `pages/vendor`, `components/vendor` and `components/field` are
  website copies.
- Phone layout: the job's **Actions** (accept / start / capture / submit) and the installation's **Stage** card come
  right after the summary instead of below every form (the website's right-hand column).
- The capture screen (boundary on the map, USN) hides the tab bar, like the customer map screens. Loading its map is a
  paid Google request.
- Photos (meter / DB, obstacle survey, installation progress) use the phone's camera or gallery through the normal file
  picker (Capacitor's web view opens the camera; no extra permission is declared). `lib/native/photo.ts` shrinks each
  photo to at most 1600 px (JPEG) before upload: the server keeps photos as text in the job record with no size limit,
  and a 10 MB camera photo becomes about 0.5 MB.

## Redirects

`lib/compat/SafeNavigate.tsx` replaces React Router's `<Navigate>` everywhere. Ionic keeps old screens mounted and
re-renders them, and `<Navigate>` fires on every render, so a redirect left in a hidden screen dragged the user back
(seen: customer signs out, vendor signs in, the Jobs tab bounced back to the dashboard). `SafeNavigate` acts only
while the real address belongs to its screen.

### Google Maps key for the APK

The APK has **no Maps key** until you add one, and the maps then say "Map unavailable". Create
`E:\Solar-Lead-mobile\.env.production.local` (git-ignored) with one line:

```
VITE_GOOGLE_MAPS_API_KEY=<a new key, only for this app>
```

then run `build-apk.ps1`. Anyone with the APK can read the key, so make a **separate** key in Google Cloud: allow only
the *Maps JavaScript API*, and restrict it to the website `https://localhost/*` (the address the app's pages run
under). Address search, building detection and the obstacle scan go through your server and use its own keys.

## Develop in a browser

```powershell
. .\tools-env.ps1
npm run dev        # http://127.0.0.1:5180, phone size in the browser's device mode
npm test           # unit tests
npm run typecheck
```

`npm run dev` talks to the local API through `/api-proxy` (see `vite.config.ts` and `.env.development`), so the
API's allowed origins do not need changing for browser work. It borrows the website's Maps key for that session
(loading a map is a paid Google request); `$env:MOBILE_NO_MAPS="1"; npm run dev` starts it with no key at all.

## Build the APK

```powershell
powershell -NoProfile -File .\build-apk.ps1
```

About 2-8 minutes. Needs about 1.5 GB of free memory (Gradle is limited to 1 GB in `android/gradle.properties`).
Output: `release\solar-lead-debug.apk`. It is a **debug** build signed with a debug key from
`E:\Android-tools\android-user`: fine for testing, not for the Play Store.

## Install on a phone

Full guide, for whoever installs the app: [INSTALL.md](INSTALL.md). In short:

1. Gmail blocks `.apk` files (also inside a zip). Upload the APK to Google Drive and share the link.
2. On the phone open the link, download, and allow "Install unknown apps" for the browser or Drive when asked.
3. Open Solar-Lead. On the sign-in screen tap **Change** next to *Server* and enter the server's `https://` address.
   **Test and save** must say "Connected to the server".

## The server the phone uses

The app works only with an `https` address the phone can reach (not `localhost`). That server must allow the app's
origin `https://localhost` in `CORS_ALLOWED_ORIGINS` / `cors_allowed_origins` (`solar-fitness/backend/src/solarfit/config.py`).
This is not set up yet.
