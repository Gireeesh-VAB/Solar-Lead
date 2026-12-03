import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.solarlead.app",
  appName: "Solar-Lead",
  webDir: "dist",
  android: {
    // The website's Tailwind 4 styles need a reasonably recent system WebView.
    minWebViewVersion: 111,
    // The app talks to its server over https only.
    allowMixedContent: false,
  },
  plugins: {
    SplashScreen: { launchAutoHide: true, launchShowDuration: 600 },
    // Android draws apps edge to edge. "native" keeps the web view clear of the
    // status and gesture bars (index.html asks for viewport-fit=cover).
    SystemBars: { insetsHandling: "native", initialViewportFitValueHint: "cover" },
  },
};

export default config;
