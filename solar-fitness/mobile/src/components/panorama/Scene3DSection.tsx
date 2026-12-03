"use client";

// The "View roof in 3D" panel on the result page. Uses the shared
// TechnicalDetails collapsible (components/ui/TechnicalDetails.tsx) so this
// panel only mounts — and so useCheckScene() only fetches — once the viewer
// opens it: this section's own hook call lives inside Scene3DPanelContent,
// which TechnicalDetails only renders into the tree when `open` is true.
import { lazy, Suspense } from "react";
import { Box, ImageOff, Loader2 } from "lucide-react";
import { TechnicalDetails } from "@/components/ui/TechnicalDetails";
import { SolarViewerPanel } from "@/components/solar-viewer/SolarViewerPanel";

// Mobile app: three.js is loaded only when a 3D view is opened, not when the app starts.
const Scene3DViewer = lazy(() =>
  import("@/components/panorama/Scene3DViewer").then((m) => ({ default: m.Scene3DViewer }))
);

function Spinner() {
  return (
    <div className="flex h-[240px] items-center justify-center rounded-[var(--radius-app)] border border-dashed border-line bg-surface-2">
      <Loader2 className="animate-spin text-ink-faint" size={22} aria-hidden="true" />
    </div>
  );
}
import { useCheckScene } from "@/lib/query/hooks";
import { usePageShowing } from "@/lib/native/usePageShowing";

function Scene3DPanelContent({ checkId }: { checkId: string }) {
  const scene = useCheckScene(checkId);

  if (scene.isLoading) {
    return (
      <div className="flex h-[240px] items-center justify-center rounded-[var(--radius-app)] border border-dashed border-line bg-surface-2">
        <Loader2 className="animate-spin text-ink-faint" size={22} aria-hidden="true" />
      </div>
    );
  }

  const data = scene.data;

  // Mobile app: Vite has no process.env.
  if (import.meta.env.DEV && data) {
    console.debug("[Scene3DSection] scene loaded", {
      status: data.status,
      reason: data.reason,
      originLat: data.originLat,
      originLng: data.originLng,
      heightM: data.heightM,
      groundSource: data.groundSource,
      panelCount: data.panelCount,
      obstacleCount: data.obstacles.length,
      hasMounting: !!data.mounting,
      version: data.version,
    });
  }

  if (scene.isError || !data || data.status !== "ok" || !data.roof) {
    const message = scene.isError
      ? "Couldn't load the 3D view. Try again in a moment."
      : (data?.reason ?? "3D view isn't available for this check yet.");
    return (
      <div className="flex h-[240px] flex-col items-center justify-center gap-2 rounded-[var(--radius-app)] border border-dashed border-line bg-surface-2 px-4 text-center">
        <ImageOff className="text-ink-faint" size={22} aria-hidden="true" />
        <p className="text-sm text-ink-soft">{message}</p>
      </div>
    );
  }

  return (
    <Suspense fallback={<Spinner />}>
      <Scene3DViewer
        roof={data.roof}
        walls={data.walls}
        panels={data.panels}
        mounting={data.mounting}
        obstacles={data.obstacles}
      />
    </Suspense>
  );
}

// "classic" shows only the older view; anything else shows the viewer in
// components/solar-viewer, which falls back to the older one if it cannot run.
// Mobile app: VITE_VIEWER_3D instead of NEXT_PUBLIC_VIEWER_3D.
const USE_CLASSIC_VIEWER = import.meta.env.VITE_VIEWER_3D === "classic";

export function Scene3DSection({ checkId }: { checkId: string }) {
  // Mobile app: the 3D view is dropped while another screen is in front of
  // this one (Ionic keeps it mounted), so it does not hold the phone's memory.
  const showing = usePageShowing();
  const classic = <Scene3DPanelContent checkId={checkId} />;
  return (
    <TechnicalDetails label="View roof in 3D" icon={Box}>
      {!showing ? null : USE_CLASSIC_VIEWER ? classic : <SolarViewerPanel checkId={checkId} fallback={classic} />}
    </TechnicalDetails>
  );
}
