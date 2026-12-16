"use client";

// The copied VAB viewer, view-only except that panels can be dragged to a new
// spot (reported through onMovePanels; SolarViewerPanel saves it). Loaded on
// demand by SolarViewerPanel (it brings three.js and Material UI with it).
import { useCallback } from "react";
import RoofDesigner3D, { SatelliteFetcherContext, type SatelliteFetcher } from "./vab/components/RoofDesigner3D";
import type { IrradianceAnalysis, ShadeTimeline } from "./vab/types";
import { getSatelliteImage } from "./api";
import type { ViewerModel } from "./adapter/toViewerModel";
import type { PanelMoveLimiter } from "./panelGeometry";

const NOTHING_SELECTED: string[] = [];

export default function VabViewer({
  checkId,
  model,
  heatmap,
  showHeatmap,
  onHeatmapChange,
  loadShadeTimeline,
  shadeTimelineKey,
  onMovePanels,
  limitPanelMove,
}: {
  checkId: string;
  model: ViewerModel;
  heatmap: IrradianceAnalysis | null;
  showHeatmap: boolean;
  onHeatmapChange: (visible: boolean) => void;
  loadShadeTimeline: (month: number) => Promise<ShadeTimeline | null>;
  shadeTimelineKey: string;
  /** A panel was dragged: its id and the (dx, dy) metres east/north it moved. */
  onMovePanels?: (panelIds: string[], dx: number, dy: number) => void;
  /** Keeps a panel being dragged where it may stand (see panelGeometry.ts). */
  limitPanelMove?: PanelMoveLimiter;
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
        panelsMovable={!!onMovePanels}
        onMovePanels={onMovePanels}
        limitPanelMove={limitPanelMove}
        heightPx={440}
        irradianceAnalysis={heatmap}
        heatMapVisible={showHeatmap}
        onHeatMapVisibleChange={onHeatmapChange}
        loadShadeTimeline={loadShadeTimeline}
        shadeTimelineKey={shadeTimelineKey}
      />
    </SatelliteFetcherContext.Provider>
  );
}
