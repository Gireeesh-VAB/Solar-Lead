import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

const src = (path: string) => fileURLToPath(new URL(`./src/${path}`, import.meta.url));

// Browser preview only: borrow the website's Google Maps key for this dev
// session so the map screens can be tried on this PC. Never used for a build;
// an APK takes its key from .env.production.local (see src/lib/maps/mapsKey.ts).
const WEBSITE_ENV = "E:/Solar-Lead-main/Solar-Lead-main/solar-fitness/frontend/.env.local";
function websiteMapsKey(): string {
  if (!existsSync(WEBSITE_ENV)) return "";
  const line = readFileSync(WEBSITE_ENV, "utf8")
    .split(/\r?\n/)
    .find((l) => l.startsWith("NEXT_PUBLIC_GOOGLE_MAPS_API_KEY="));
  return line ? line.slice(line.indexOf("=") + 1).trim() : "";
}

export default defineConfig(({ command }) => ({
  plugins: [react(), tailwindcss()],
  // MOBILE_NO_MAPS=1 starts the preview with NO map key (no Google map loads,
  // no cost) for testing the screens around the maps.
  define:
    command === "serve" && !process.env.VITE_GOOGLE_MAPS_API_KEY
      ? {
          "import.meta.env.VITE_GOOGLE_MAPS_API_KEY": JSON.stringify(
            process.env.MOBILE_NO_MAPS === "1" ? "" : websiteMapsKey()
          ),
        }
      : {},
  resolve: {
    alias: [
      // Screens copied from the website import Next.js's link and router hooks;
      // these small stand-ins (src/lib/compat) take their place.
      { find: /^next\/link$/, replacement: src("lib/compat/link.tsx") },
      { find: /^next\/navigation$/, replacement: src("lib/compat/navigation.ts") },
      // "@/..." points at src/, the same alias the website uses.
      { find: /^@\//, replacement: src("") },
    ],
  },
  build: { target: "chrome111", chunkSizeWarningLimit: 1500 },
  server: {
    host: "127.0.0.1",
    port: 5180,
    strictPort: true,
    // Browser preview on this PC only: forwards /api-proxy/* to the local API so
    // the preview needs no change to the API's allowed origins. Not used by the APK.
    proxy: {
      "/api-proxy": {
        target: "http://127.0.0.1:8000",
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api-proxy/, ""),
      },
    },
  },
  test: { environment: "node", include: ["src/**/*.test.ts"] },
}));
