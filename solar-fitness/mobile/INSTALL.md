# Installing the Solar-Lead app (Android)

The app is for **customers** and **vendors**. Admins keep using the website.

## Before anyone installs it (one time, done by the person who runs the server)

The app needs these three things. Until they are done it opens, but it cannot sign in or show maps.

1. **A server address the phone can reach**, starting with `https://`. `localhost` or a `192.168...` address does
   not work from a phone on mobile data.
2. **The server must accept the app.** Add `https://localhost` to the API's allowed origins
   (`cors_allowed_origins` in `solar-fitness/backend/src/solarfit/config.py`, or the `CORS_ALLOWED_ORIGINS`
   setting), then restart the API. `https://localhost` is the address the app's screens run under inside the phone.
3. **A Google Maps key for the app** (only for the map screens). Make a new key in Google Cloud that allows only the
   *Maps JavaScript API* and only the website `https://localhost/*`. Put it in
   `E:\Solar-Lead-mobile\.env.production.local` as `VITE_GOOGLE_MAPS_API_KEY=...` and build the APK again
   (`build-apk.ps1`). Anyone who has the APK can read this key, which is why it should be a separate, restricted key.

## 1. Get the APK onto the phone

The file is `E:\Solar-Lead-mobile\release\solar-lead-debug.apk` (about 7-8 MB).

- **Gmail blocks .apk files**, even inside a zip. Upload the file to **Google Drive** and share the link instead.
- WhatsApp or a USB cable also work.

## 2. Install

1. On the phone, open the Drive link and tap **Download**.
2. Open the downloaded file. Android asks to **allow installing apps from this source** (Drive or Chrome): allow it,
   then go back and tap **Install**.
3. Google Play Protect may warn that the app is unknown or unsafe, because it is a test build that is not on the
   Play Store. Tap **More details > Install anyway**.
4. Needs Android 8.0 or newer.

## 3. First start

1. Open **Solar-Lead**.
2. On the sign-in screen, tap **Change** next to *Server*, type the server's `https://` address and tap
   **Test and save**. It must say **"Connected to the server"**.
3. Choose **Customer** or **Vendor** and sign in, or sign up as a new customer.

The app asks for permissions only when they are needed:

- **Location**: when you tap "Use my current location" (customer) or "Tag location" on an installation photo
  (vendor). Saying no is fine: tap the map or skip the location instead.
- **Camera**: vendor photo buttons open the camera or the gallery. Photos are made smaller on the phone before upload.

## 4. Updating

Install the new APK over the old one: sign-in and the server address are kept. If Android says the app
"conflicts with an existing package", the APK was signed with a different key: uninstall the old app first (you will
need to set the server address and sign in again).

## When something does not work

| You see | What to do |
|---|---|
| "Could not reach the server" when testing the address | Check the address starts with `https://` and opens in the phone's browser. Check step 2 of "Before anyone installs it". |
| "Map unavailable" | The APK was built without a Maps key (step 3 above). |
| Sent back to sign in | The session ran out. Sign in again. |
| An admin account cannot sign in | Expected: admins use the website. |
| The camera does not open | Choose the photo from the gallery instead, and tell the developer the phone model. |

This is a **test build** (debug-signed). It is fine for sharing with your own team, not for the Play Store.
