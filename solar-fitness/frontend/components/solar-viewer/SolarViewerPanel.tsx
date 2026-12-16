"use client";

// Loads a check's data, converts it, and shows the 3D viewer with its heat-map
// controls. Anything that stops it (no data, no WebGL, a crash) shows
// `fallback`, the older 3D view.
import dynamic from "next/dynamic";
import { useCallback, useMemo, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { getDayTimeline, getRoofHeatmap } from "@/components/shadow-analysis/api";
import { PARAPET_HEIGHT_M, toViewerHeatmap, toViewerModel, toViewerTimeline } from "./adapter/toViewerModel";
import { getBuildingHeight, getViewerContext, movePanels, type ViewerContext } from "./api";
import { buildPanelMoveLimiter } from "./panelLimits";
import { polygonCentroidLatLng, toLatLng, toLocalMeters } from "./vab/geo";
import { ViewerBoundary } from "./ViewerBoundary";

/** Used when the height cannot be asked for at all. */
const TYPICAL_HEIGHT_M = 6;
/** The viewer's own sun uses the middle of each month, in this year. */
const SUN_YEAR = 2026;
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

const midMonth = (month: number) => `${SUN_YEAR}-${String(month + 1).padStart(2, "0")}-15`;

function Loading({ label }: { label: string }) {
  return (
    <div className="flex h-[440px] flex-col items-center justify-center gap-2 rounded-[var(--radius-app)] border border-dashed border-line bg-surface-2 text-sm text-ink-soft">
      <Loader2 className="animate-spin text-ink-faint" size={22} aria-hidden="true" />
      {label}
    </div>
  );
}

const VabViewer = dynamic(() => import("./VabViewer"), {
  ssr: false,
  loading: () => <Loading label="Loading the 3D viewer" />,
});

function hasWebGl(): boolean {
  try {
    const canvas = document.createElement("canvas");
    return !!(canvas.getContext("webgl2") ?? canvas.getContext("webgl"));
  } catch {
    return false;
  }
}

function Viewer({ checkId, fallback }: { checkId: string; fallback: ReactNode }) {
  const [showHeatmap, setShowHeatmap] = useState(false);
  const [period, setPeriod] = useState<"year" | number>("year");

  const context = useQuery({
    queryKey: ["check", checkId, "viewer-context"],
    queryFn: () => getViewerContext(checkId),
    staleTime: 5 * 60 * 1000,
    retry: 1,
  });
  const height = useQuery({
    queryKey: ["check", checkId, "building-height"],
    queryFn: () => getBuildingHeight(checkId),
    staleTime: 60 * 60 * 1000,
    retry: 0,
  });
  const heatmap = useQuery({
    queryKey: ["check", checkId, "heatmap", period],
    queryFn: () =>
      getRoofHeatmap(
        checkId,
        period === "year" ? { mode: "annual" } : { mode: "monthly", date: midMonth(period) },
      ),
    enabled: showHeatmap,
    staleTime: 5 * 60 * 1000,
    retry: 1,
  });

  const model = useMemo(() => {
    if (!context.data || height.isLoading) return null;
    return toViewerModel(context.data, height.data?.heightM ?? TYPICAL_HEIGHT_M);
  }, [context.data, height.data, height.isLoading]);
  const analysis = useMemo(() => (heatmap.data ? toViewerHeatmap(heatmap.data) : null), [heatmap.data]);
  // Stops a dragged panel at the roof edge, an obstacle or another panel.
  const limitPanelMove = useMemo(() => (context.data ? buildPanelMoveLimiter(context.data) : undefined), [context.data]);
  const loadShadeTimeline = useCallback(
    (month: number) => getDayTimeline(checkId, midMonth(month)).then(toViewerTimeline),
    [checkId],
  );
  // Changes whenever what casts shadows changes.
  const shadeTimelineKey = useMemo(
    () => JSON.stringify([context.data?.boundary, context.data?.obstacles]),
    [context.data],
  );

  // Dragging a panel in the 3D view: show it in its new spot straight away,
  // save it, and put it back (with the reason) if the backend refuses — off
  // the usable roof, onto an obstacle, or over another panel.
  const queryClient = useQueryClient();
  const [moveError, setMoveError] = useState<string | null>(null);
  const [savingMove, setSavingMove] = useState(false);
  const handleMovePanels = useCallback(
    (panelIds: string[], dx: number, dy: number) => {
      const key = ["check", checkId, "viewer-context"];
      const current = queryClient.getQueryData<ViewerContext>(key);
      if (!current) return;
      // The same frame the viewer draws in (adapter/toViewerModel.ts): metres
      // east/north of the average of the roof outline's corners. Viewer panel
      // ids are "panel-<position in current.panels>".
      const origin = polygonCentroidLatLng(current.boundary);
      const moves = panelIds.flatMap((id) => {
        const panel = current.panels[Number(id.replace("panel-", ""))];
        if (!panel) return [];
        const shifted = toLocalMeters(panel.corners.slice(0, 4), origin).map((p) => ({ x: p.x + dx, y: p.y + dy }));
        return [{ index: panel.index, corners: toLatLng(shifted, origin) }];
      });
      if (!moves.length) return;

      const movedCorners = new Map(moves.map((move) => [move.index, move.corners]));
      queryClient.setQueryData<ViewerContext>(key, {
        ...current,
        panels: current.panels.map((p) => {
          const corners = movedCorners.get(p.index);
          return corners ? { ...p, corners } : p;
        }),
      });
      setMoveError(null);
      setSavingMove(true);
      movePanels(checkId, moves)
        .then((saved) => {
          queryClient.setQueryData(key, saved);
          // The 2D views of the same layout.
          void queryClient.invalidateQueries({ queryKey: ["check", checkId, "solar-layout"] });
          void queryClient.invalidateQueries({ queryKey: ["check", checkId, "scene"] });
        })
        .catch((err: unknown) => {
          queryClient.setQueryData(key, current);
          setMoveError(err instanceof Error ? err.message : "Couldn't move that panel. Please try again.");
        })
        .finally(() => setSavingMove(false));
    },
    [checkId, queryClient],
  );

  if (context.isLoading || height.isLoading) return <Loading label="Building the 3D model" />;
  if (!model) return <>{fallback}</>;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <label className="flex items-center gap-2 text-ink">
          <input type="checkbox" checked={showHeatmap} onChange={(e) => setShowHeatmap(e.target.checked)} />
          Sunlight on the roof (heat map)
        </label>
        {showHeatmap && (
          <select
            aria-label="Heat map period"
            className="rounded-[var(--radius-app)] border border-line bg-surface px-2 py-1 text-sm text-ink"
            value={period}
            onChange={(e) => setPeriod(e.target.value === "year" ? "year" : Number(e.target.value))}
          >
            <option value="year">Whole year</option>
            {MONTHS.map((name, i) => (
              <option key={name} value={i}>
                {name}
              </option>
            ))}
          </select>
        )}
        {showHeatmap && heatmap.isFetching && (
          <Loader2 className="animate-spin text-ink-faint" size={16} aria-label="Working out the heat map" />
        )}
        {showHeatmap && (heatmap.isError || (heatmap.data && heatmap.data.status !== "ok")) && (
          <span className="text-xs text-ink-soft">The heat map isn&apos;t available right now.</span>
        )}
        {model.panels.length > 0 && (
          <span className="flex items-center gap-1.5 text-xs text-ink-soft">
            {savingMove && <Loader2 className="animate-spin text-ink-faint" size={13} aria-hidden="true" />}
            {savingMove ? "Saving the panel's new spot…" : "Drag a panel to move it."}
          </span>
        )}
      </div>
      {moveError && (
        <p
          role="alert"
          className="rounded-[var(--radius-app)] border px-3 py-2 text-xs"
          style={{ borderColor: "var(--bad)", color: "var(--bad)" }}
        >
          {moveError}
        </p>
      )}

      {/* The viewer's controls are designed for a light background. */}
      <div className="rounded-[var(--radius-app)] border border-line bg-white p-2 text-black">
        <VabViewer
          checkId={checkId}
          model={model}
          heatmap={analysis}
          showHeatmap={showHeatmap}
          onHeatmapChange={setShowHeatmap}
          loadShadeTimeline={loadShadeTimeline}
          shadeTimelineKey={shadeTimelineKey}
          onMovePanels={handleMovePanels}
          limitPanelMove={limitPanelMove}
        />
      </div>

      <ul className="space-y-0.5 text-[11px] leading-relaxed text-ink-faint">
        {model.notes.map((note) => (
          <li key={note}>{note}</li>
        ))}
        {height.data?.source !== "measured" && <li>The building height is a typical value, not a measurement.</li>}
        <li>
          The wall round the roof is drawn {PARAPET_HEIGHT_M} m high on every building. It is not measured, and
          the heat map and shade figures do not count its shadow.
        </li>
        <li>
          Windows, doors and other building details are decoration. Object shapes and heights are typical values
          for their type. Times are solar time.
        </li>
      </ul>
    </div>
  );
}

export function SolarViewerPanel({ checkId, fallback }: { checkId: string; fallback: ReactNode }) {
  // Only ever rendered after a click, so `document` exists here.
  const [webGl] = useState(() => typeof document !== "undefined" && hasWebGl());
  if (!webGl) return <>{fallback}</>;
  return (
    <ViewerBoundary fallback={fallback}>
      <Viewer checkId={checkId} fallback={fallback} />
    </ViewerBoundary>
  );
}
