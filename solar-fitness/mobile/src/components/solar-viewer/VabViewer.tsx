"use client";

// The copied VAB viewer, view-only. Loaded on demand by SolarViewerPanel
// (it brings three.js and Material UI with it).
import { useCallback } from "react";
import RoofDesigner3D, { SatelliteFetcherContext, type SatelliteFetcher } from "./vab/components/RoofDesigner3D";
import type { IrradianceAnalysis, ShadeTimeline } from "./vab/types";
import { getSatelliteImage } from "./api";
import type { ViewerModel } from "./adapter/toViewerModel";

const NOTHING_SELECTED: string[] = [];

export default function VabViewer({
  checkId,
  model,
  heatmap,
  showHeatmap,
  onHeatmapChange,
  loadShadeTimeline,
  shadeTimelineKey,
}: {
  checkId: string;
  model: ViewerModel;
  heatmap: IrradianceAnalysis | null;
  showHeatmap: boolean;
  onHeatmapChange: (visible: boolean) => void;
  loadShadeTimeline: (month: number) => Promise<ShadeTimeline | null>;
  shadeTimelineKey: string;
}) {
  const fetchSatellite = useCallback<SatelliteFetcher>(
    ({ lat, lng, zoom }) => getSatelliteImage(checkId, { lat, lng, zoom }),
    [checkId],
  );

  return (
    <SatelliteFetcherContext.Provider value={fetchSatellite}>
      <RoofDesigner3D
        readOnly
        roof={model.roof}
        obstacles={model.obstacles}
        panels={model.panels}
        panelWidthM={model.panelWidthM}
        panelHeightM={model.panelHeightM}
        latitude={model.latitude}
        structureHeightM={model.structureHeightM}
        panelAzimuthDeg={model.panelAzimuthDeg}
        selectedPanelIds={NOTHING_SELECTED}
        selectedObstacleIds={NOTHING_SELECTED}
        // Mobile app: shorter, so a finger can still scroll the page past it.
        heightPx={360}
        irradianceAnalysis={heatmap}
        heatMapVisible={showHeatmap}
        onHeatMapVisibleChange={onHeatmapChange}
        loadShadeTimeline={loadShadeTimeline}
        shadeTimelineKey={shadeTimelineKey}
      />
    </SatelliteFetcherContext.Provider>
  );
}
