'use client';
/**
 * 3D roof + panel viewer. Covers Phase 2 ("engineering-oriented 3D roof
 * geometry" + panel display, rotation/tilt/orientation) and Phase 5 ("provide
 * visual shadow simulation") of the roadmap — the month/hour controls drive
 * a real sun position (see SunLight below) that casts real Three.js shadows
 * from obstacles and panels onto the roof.
 * Built on react-three-fiber/drei rather than a raw three.js scene so the
 * component stays declarative and composes with React state.
 *
 * Coordinate convention: roof-local meters (x=east, y=north) map to world
 * space as (worldX=x, worldY=up, worldZ=-y) — the standard "extrude a floor
 * plan upward" mapping, kept consistent between the roof mesh (built via
 * Shape+ExtrudeGeometry+rotateX(-90deg), which produces exactly that
 * mapping) and every obstacle/panel placed by hand below.
 */
import React, { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import type { ThreeEvent } from '@react-three/fiber';
import { OrbitControls, Grid, Line, Html } from '@react-three/drei';
import * as THREE from 'three';
import { Button, Chip, IconButton, MenuItem, Slider, Stack, TextField, ToggleButton, ToggleButtonGroup, Tooltip, Typography } from '@mui/material';
import { Box } from '../Box';
import { WbSunny, PlayArrow, Pause, Replay } from '../icons';
import { toLocalMeters, toLatLng, polygonCentroidLatLng, insetPolygon, pointInPolygonLocal } from '../geo';
import type { Point2D } from '../geo';
import { dayOfYear, sunPositionAtSolarTime, sunDirectionWorld } from '../sunPosition';
import { OBSTACLE_COLORS } from '../obstacleColors';
import { isObstacleDrag, readDroppedObstacleType, type ObstacleResizePatch } from '../obstacleDnd';
import { FacingMarker } from './CompassBadge';
import { WalkController, WalkOverlay } from './WalkMode';
import { createWalkInput, obbCollider, obstacleBlocks, type WalkArea, type WalkCollider } from '../walkNavigation';
import type { CameraViewState } from '../viewState';
import type { ShadeTimeline, RoofType, SolarDesignStructure,
  LatLng,
  SolarDesignObstacle,
  SolarDesignPanel,
  SolarDesignString,
  SolarDesignRoof,
  SolarDesignRoofWall,
  WaterTankConfig,
  StaircaseConfig,
  HvacConfig,
  LiftRoomConfig,
  ChimneyConfig,
  SolarHeaterConfig,
  ParapetConfig,
  ElectricalEquipmentConfig,
  ExistingPanelsConfig,
  TreeConfig,
  OtherObstacleConfig,
  WalkwayConfig,
  SolarDesignInverter,
  SolarDesignEquipment,
  SolarDesignFloor,
  SolarDesignCableRoute,
  SolarDesignCableTray,
  SolarDesignConduit,
  IrradianceAnalysis,
  IrradianceCell,
  SurroundingsData,
  SiteBuilding,
} from '../types';
import { isGroundObstacle, isObstacleFixed, isSlopedRoof, isGroundRoof } from '../types';
import SurroundingBuildings3D, { heightSourceLabel } from './SurroundingBuildings3D';
import SiteBuildings3D from './SiteBuildings3D';
import SiteBuildingPanel from './SiteBuildingPanel';
import { closesShape, type Pt } from '../siteBuildingGeometry';

/** Lets a public (logged-out) page supply its own token-checked satellite fetch instead of the authenticated studio endpoint. */
export type SatelliteFetcher = (params: { lat: number; lng: number; zoom: number; size: number }) => Promise<Blob>;
export const SatelliteFetcherContext = React.createContext<SatelliteFetcher | null>(null);
import {
  BASE_PLATE,
  FLUSH_STANDOFF_M,
  FOUNDATION_DIMS,
  buildFrame,
  foundationSize,
  columnWidthM,
  isCanopyKind,
  isWallKind,
  wallStandoffOf,
  embedmentOf,
  GROUND_ONLY_SUPPORTS,
  subRigs,
  isPoleKind,
  resolvePole,
  LEG_SECTION_M,
  memberOf,
  railDropM,
  normalizeSupportType,
  effectiveRailsCount,
  isFlushSupport,
  railSlopeOffsets,
  supportPoints,
  tableDims,
  tablePanelPositions,
  type RigInput,
} from '../structureRig';
import { buildIrradianceCanvas } from '../irradianceCanvas';
import { planBuildingFacade } from '../buildingFacade';
import BuildingFacade3D from './BuildingFacade3D';
import { orderStringPanels, inStoredOrder } from '../stringChain';
import { panelTerminal, inverterEntry, chooseTerminalSide, terminalSlopeOffsetM, type TerminalSide } from '../cableTerminals';
import { outlineCenter, rotatePlanPoints, angleDelta } from '../planRotate';

/** Where a click-placed inverter goes when it is not on the roof deck. */
export interface InverterSpotInfo {
  kind: 'parapet' | 'facade' | 'ground';
  /** Height of the inverter's base above the ground (m). */
  baseElevationM: number;
  /** Yaw so the inverter's front faces away from the wall it is mounted on. */
  rotationDeg: number;
}

/** Live ghost while choosing a spot (roof-local metres; baseY is world y, roof surface = 0). */
interface InverterSpot {
  kind: 'parapet' | 'facade' | 'ground';
  x: number;
  y: number;
  baseY: number;
  rotationDeg: number;
}

/** The layer chip bar (Satellite, Grid, Walls, Obstacles, Buildings … Info) is hidden from the UI; set true to show it again. */
const SHOW_LAYER_BAR = false;

const INVERTER_GHOST_DIMS = { w: 0.6, h: 0.8, d: 0.3 };

interface Props {
  roof: SolarDesignRoof;
  /** Every roof in the design, not just the active one — used only to give each OTHER floor's stacked building level its own real footprint (see StackedBuildingMesh) instead of reusing the active roof's shape for every level. Optional: omitted/empty falls back to the active roof's footprint for every level, same as before this prop existed. */
  allRoofs?: SolarDesignRoof[];
  /** Other roof sections of the design, drawn read-only as blocks: each rises from the ground to its own `elevation`, positioned relative to this roof's height, so a raised section shows above the main roof (and the main roof below a raised one). */
  contextRoofs?: Array<{ id: string; polygon: { lat: number; lng: number }[]; elevation?: number | null }>;
  obstacles: SolarDesignObstacle[];
  panels: SolarDesignPanel[];
  panelWidthM: number;
  panelHeightM: number;
  latitude: number;
  structureHeightM: number;
  /** Compass bearing (0=N/90=E/180=S/270=W) for the current panel orientation preset — PDF §11's "Panel Azimuth" readout. */
  panelAzimuthDeg: number;
  /** Phase 2A: every selected panel, not just one — a plain click replaces this with a single id, ctrl/cmd/shift+click toggles membership. */
  selectedPanelIds: string[];
  /** `additive` is true when the click carried ctrl/cmd/shift — the page decides replace-vs-toggle so this component stays a dumb reporter of "what was clicked, with what modifier". */
  onSelectPanel?: (panelId: string | null, additive?: boolean) => void;
  /** Box/marquee select (Phase 2A): reports every panel whose on-screen position fell inside the dragged rectangle. */
  onMarqueeSelect?: (panelIds: string[], additive: boolean) => void;
  /** Free-hand multi-panel drag (Phase 2B): fires once, on drop, with every dragged panel's id and the uniform (dx,dy) roof-local-meter delta they all moved by — preserves relative positions trivially since every panel gets the same delta. The page applies snap/validation/persistence, same division of responsibility as onMoveObstacle. */
  onMovePanels?: (panelIds: string[], dx: number, dy: number) => void;
  /** While panels are dragged, answers where the group may actually be, given where it last was and where the pointer would put it (both as the (dx,dy) it has moved from its start). Without it a drag goes wherever the pointer does. */
  limitPanelMove?: (panelIds: string[], last: { dx: number; dy: number }, target: { dx: number; dy: number }) => { dx: number; dy: number };
  /** Lets panels be dragged (reported through onMovePanels) even when `readOnly` — for a view where moving panels is the one edit allowed. */
  panelsMovable?: boolean;
  /** Highlights every panel belonging to this structure (Sprint 3) — the page resolves clicks on a structure's own panels into a structure selection, not an individual one. */
  selectedStructureId?: string | null;
  /** Structures of the design — 'table' ones render their rails, support legs and foundations here (panel → rail → leg → foundation → roof). */
  structures?: SolarDesignStructure[];
  /** Click-to-place (Sprint 2): while true, clicking the roof surface reports the clicked roof-local (x,y) instead of selecting/deselecting a panel. */
  placementMode?: boolean;
  onPlaceCandidate?: (x: number, y: number) => void;
  /** Design Studio V2 Phase 2: click-to-select an obstacle (highlight + shows its clearance zone) and a wall segment (highlight + info). Both null when nothing of that kind is selected. */
  /** Phase 2A/§21: every selected obstacle, mirroring selectedPanelIds — a plain click replaces this with a single id, ctrl/cmd/shift+click toggles membership. */
  selectedObstacleIds: string[];
  onSelectObstacle?: (obstacleId: string | null, additive?: boolean) => void;
  /** Free-hand obstacle move: fires once, on drop, with the final roof-local (x,y) — not on every intermediate frame, which stays a local-only preview inside this component. */
  onMoveObstacle?: (obstacleId: string, x: number, y: number) => void;
  /** A palette obstacle was dropped on the 3D view; (x,y) is the roof-local position (metres from the roof centroid) where the drop ray meets the roof-top plane. The caller decides whether that point is actually on the roof. */
  /** `ground` = dropped on the ground beside the building instead of on the roof. */
  onDropObstacle?: (type: string, x: number, y: number, ground?: boolean) => void;
  /** Mouse resize of the selected obstacle via its 3D handles (side handles = width/length, top handle = height), reported once on release. */
  onResizeObstacle?: (obstacleId: string, patch: ObstacleResizePatch) => void;
  /** Mouse rotation of the selected obstacle: absolute angle in degrees (same convention as rotation_deg), reported once on release. */
  onRotateObstacle?: (obstacleId: string, rotationDeg: number) => void;
  /** Mouse rotation of the selected panel(s) via the yellow ring handle: each panel turns in place by `deltaDeg` (CCW from above, same convention as panel.rotation), reported once on release. */
  onRotatePanels?: (panelIds: string[], deltaDeg: number) => void;
  /** Surface a dropped obstacle type is forced onto by the Placement selector ('ground' / 'roof'), or null to decide by where it lands. */
  obstacleSurfaceFor?: (type: string) => 'ground' | 'roof' | null;
  /** Draw-obstacle-by-points mode: each click on the roof adds a corner (roof-local metres); clicking near the first corner (3+ points) closes the outline. */
  obstacleDrawMode?: boolean;
  /** Corners drawn so far (roof-local metres), shown as a live outline. */
  obstacleDraft?: Array<{ x: number; y: number }>;
  /** `ground` = the corner was clicked on the ground beside the building instead of on the roof. */
  onObstaclePoint?: (x: number, y: number, ground?: boolean) => void;
  onObstacleDraftClose?: () => void;
  /** The draft is an OPEN line of points (a walkway): it is never closed by clicking the first point and is drawn without a fill. */
  obstacleDraftOpen?: boolean;
  /** Orbit camera to restore on mount (e.g. coming back from the 2D tab). Ignored unless it was captured for this same roof. */
  cameraState?: CameraViewState | null;
  /** Reports the camera when an orbit/pan/zoom gesture ends, and once more on unmount. */
  onCameraChange?: (state: CameraViewState) => void;
  selectedWallId?: string | null;
  onSelectWall?: (wallId: string | null) => void;
  /** Design Studio V2 Phase 2 — real 3D inverter objects on this roof (filtered by roof_id, same as obstacles/panels). Supports click-to-select, free-hand drag-to-move (same mechanism as obstacles) and click-to-place for a brand-new inverter. */
  inverters?: SolarDesignInverter[];
  /** DCDB / ACDB / earthing pit / lightning arrester objects (shown with the other physical objects). */
  equipment?: SolarDesignEquipment[];
  selectedEquipmentId?: string | null;
  onSelectEquipment?: (equipmentId: string | null) => void;
  selectedInverterIds?: string[];
  onSelectInverter?: (inverterId: string | null, additive?: boolean) => void;
  /** Free-hand inverter move: fires once, on drop, with the final roof-local (x,y) — mirrors onMoveObstacle. */
  onMoveInverter?: (inverterId: string, x: number, y: number) => void;
  /** Click-to-place a brand-new inverter (mirrors placementMode/onPlaceCandidate for panels) — independent of panel placement mode so the two never fight over the same click. */
  inverterPlacementMode?: boolean;
  /** Click-to-draw a cable route: each click on the roof, a wall or the ground reports a point (design x, y, z = metres above ground). */
  routeDrawMode?: boolean;
  onRoutePoint?: (x: number, y: number, z: number) => void;
  /** Click-to-place an inverter. Without `spot` it's a roof-deck placement; with `spot` it's on a parapet wall, the building's side (baseElevationM = height above ground, i.e. between floors) or the ground. x/y are roof-local metres. */
  onPlaceInverterCandidate?: (x: number, y: number, spot?: InverterSpotInfo) => void;
  /** Customer Interactive 3D mode (Realistic 3D Obstacle System §19/roadmap P10) — disables drag-to-move on obstacles so a viewer can orbit/pan/zoom, click to inspect, and toggle layers/sun/render-mode, but can never actually change the design. Selection callbacks are already optional and simply aren't passed by a read-only caller; this only needs to additionally suppress the drag gesture, which is wired unconditionally regardless of whether a move callback is present. */
  readOnly?: boolean;
  /** Design setback (m): when > 0 the usable-area boundary (roof outline minus setback) is drawn on the roof as a red dashed line. */
  setbackM?: number;
  /** Open directly in first-person Walk mode (public customer page's Walk View tab). */
  startInWalk?: boolean;
  /** Canvas wrapper height — a CSS height value (number = px, or a string like '100%'/'calc(100vh - 64px)'). Defaults to 480px; the page passes a viewport-filling value when this view is toggled into fullscreen. react-three-fiber's Canvas auto-resizes to fill it either way. */
  heightPx?: number | string;
  /** Design Studio Floors Phase 1: the active floor's elevation above the design's ground datum — offsets the whole "xray-target" scene group vertically so the roof being designed renders at its real height when it's on a floor above ground (terrace, penthouse, ...). 0/undefined for a ground-floor roof renders exactly as before this prop existed. */
  floorElevationM?: number;
  /** Every floor in the design plus which one is active — used to render the building mass below the roof as real stacked levels (one box + label per floor) instead of a single undifferentiated block. Optional: with no floors, the mass renders as one block exactly as before floors existed. */
  floors?: SolarDesignFloor[];
  activeFloorId?: string | null;
  /**
   * Cable routes/trays/conduits to render in 3D (Design Studio V2 Phase 3-4
   * cable routing, first 3D rendering pass). Their route_points are
   * design-shared-local meters (origin = the design's own lat/lng, not this
   * roof's centroid — see cableRouting.service.ts's doc comment on the
   * backend for why), so designLat/designLng are needed to re-project them
   * into this roof's local frame. Only the portion of a route that falls on
   * the active floor renders as a real line; a cross-floor riser shows as a
   * small marker at the transition point rather than a true vertical 3D
   * segment, since this component only ever renders one floor's content at
   * a time (see floorElevationM's own doc comment) — a fuller
   * simultaneous-multi-floor render is a separate, larger follow-up.
   */
  cableRoutes?: SolarDesignCableRoute[];
  /** Strings of the design — used to draw the panel-to-panel series wiring. */
  strings?: SolarDesignString[];
  cableTrays?: SolarDesignCableTray[];
  conduits?: SolarDesignConduit[];
  designLat?: number;
  designLng?: number;
  /** Solar Irradiance & Roof Heat-Map — the last computed analysis for this roof/mode/date, or null/undefined if none has been run yet. The "show heat map" toggle itself is local UI state (see showHeatMap, same idiom as showObstacles) — this prop only supplies the data to render when it's on. */
  irradianceAnalysis?: IrradianceAnalysis | null;
  /** 3D Shadows playback: fetches the whole day's instantaneous shading for a month in ONE request (cached in this component), so animating needs no per-frame calls. */
  loadShadeTimeline?: (month: number) => Promise<ShadeTimeline | null>;
  /** Changes whenever the geometry the timeline depends on changes (roof / obstacles / neighbour buildings / toggles) — busts the timeline cache. */
  shadeTimelineKey?: string;
  /** Nearby building footprints/heights (OpenStreetMap) — drawn around the target roof and, when `buildingShadows` is on, ray-cast by the backend analysis. Null/undefined = none loaded (view is unchanged). */
  surroundings?: SurroundingsData | null;
  /** User-marked surrounding buildings: independent extruded 3D objects (see SiteBuildings3D). */
  siteBuildings?: SiteBuilding[];
  selectedSiteBuildingId?: string | null;
  onSelectSiteBuilding?: (id: string | null) => void;
  onUpdateSiteBuilding?: (id: string, patch: Partial<Omit<SiteBuilding, 'id' | 'design_id'>>) => void;
  onDeleteSiteBuilding?: (id: string) => void;
  /** Marking a new building's corners on the ground with the cross pointer (same click-to-add / click-first-corner-to-close idiom as obstacle drawing). */
  siteBuildingDrawMode?: boolean;
  siteBuildingDraft?: Array<{ x: number; y: number }>;
  onSiteBuildingPoint?: (x: number, y: number) => void;
  onSiteBuildingDraftClose?: () => void;
  siteBuildingsLocked?: boolean;
  /** Called when the user types a verified height for a surrounding building (heightM null clears it). Must persist it and refresh `surroundings`. */
  onEditBuildingHeight?: (buildingId: string, heightM: number | null) => Promise<void> | void;
  /** Present when 3D Tiles are configured: runs the Cesium height sampling for the nearby buildings. */
  onRefineBuildingHeights?: () => void;
  refiningBuildingHeights?: boolean;
  refineBuildingHeightsStatus?: string | null;
  /** Whether nearby buildings are included in the heat-map / simulation analysis (the "Nearby Buildings" shadow source). Controlled by the page because it changes the analysis request. */
  buildingShadows?: boolean;
  /** Rendered under the Shadows time bar (the page puts the Solar Analysis details here). */
  belowShadows?: React.ReactNode;
  onBuildingShadowsChange?: (on: boolean) => void;
  /** Studio only: when given, the bottom-left camera toolbar is replaced by a single "Switch to 2D" (site map) button. Omitted (customer/share views have no site map) = the full preset toolbar. */
  onSwitchTo2D?: () => void;
  /** Optional controlled heat-map visibility, so the Solar Analysis panel's "Solar Irradiance" switch and the 3D toolbar chip drive the same state. Omitted = the view keeps its own internal toggle. */
  heatMapVisible?: boolean;
  /** Heat-map colouring: the smooth irradiance map (default) or the per-cell solar-access grid. */
  heatMapPalette?: 'irradiance' | 'access';
  onHeatMapVisibleChange?: (visible: boolean) => void;
  /** 'updating' while a recalculation runs, 'outdated' when roof/obstacle geometry changed since the shown analysis. Either way the heat map is dimmed and labelled so stale colours are never presented as accurate — editing is never blocked. */
  irradianceStatus?: 'updating' | 'outdated' | null;
  onRecalculateIrradiance?: () => void;
}

export interface RoofDesigner3DHandle {
  captureSnapshot: () => string | null;
  /** Points the camera at a preset and/or sets the sun (month 0-11, solar hour), waits for the shadows to settle and returns the canvas as a PNG data URL — used to build the proposal's pictures. */
  captureView: (opts: { view?: 'top' | 'front' | 'side' | 'iso'; month?: number; hour?: number; settleMs?: number }) => Promise<string | null>;
  /** Pans the camera (target + position together, so the current zoom/angle is preserved) to center on a roof-local (x,y) point — used by the Validation list's "click an issue to focus the affected object" behavior. */
  focusOn: (x: number, y: number) => void;
  /** 3D Export (Aeka 360-inspired requirement #8) — exports the actual live "xray-target" scene graph (real geometry, not a re-derivation) via three.js's own built-in exporters. 'glb' is the recommended/most broadly compatible format (PVsyst explicitly supports DAE/3DS/PVC, not GLB, for its own near-shading import — GLB is offered as the general-purpose "open it in Blender/SketchUp-via-plugin/etc" option per the roadmap's "optionally .GLB/.GLTF"). DAE/Collada, 3DS and FBX exporters don't exist as free/open browser-side libraries, so those formats aren't available — only glb/gltf/obj are. */
  exportScene: (format: 'glb' | 'gltf' | 'obj') => Promise<Blob>;
}

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const COMPASS_DIRS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
function compassDirectionLabel(azimuthDeg: number): string {
  const idx = Math.round(((azimuthDeg % 360) + 360) % 360 / 45) % 8;
  return COMPASS_DIRS[idx];
}

const STATIC_MAP_SIZE_PX = 640;

/**
 * Google Static Maps zoom is an integer, so the actual real-world width the
 * returned image covers only lands on `desiredWidthM` approximately — this
 * returns the *actual* covered width (from the standard Web Mercator
 * meters-per-pixel formula at the rounded zoom) so the ground plane can be
 * sized to exactly match the imagery instead of guessing.
 */
function computeStaticMapZoom(lat: number, desiredWidthM: number): { zoom: number; actualWidthM: number } {
  const metersPerPixelAtZoom0 = 156543.03392 * Math.cos((lat * Math.PI) / 180);
  const desiredMetersPerPixel = desiredWidthM / STATIC_MAP_SIZE_PX;
  const zoom = Math.max(15, Math.min(21, Math.round(Math.log2(metersPerPixelAtZoom0 / desiredMetersPerPixel))));
  const actualMetersPerPixel = metersPerPixelAtZoom0 / Math.pow(2, zoom);
  return { zoom, actualWidthM: actualMetersPerPixel * STATIC_MAP_SIZE_PX };
}

/**
 * Real satellite imagery of the site as the 3D scene's ground plane, in
 * place of the synthetic grid — "surroundings" context (neighboring roofs,
 * trees, streets) around the roof being designed. Sized/aligned so the
 * roof mesh sits in its true position on the image: same north-up
 * convention as the rest of the scene (see the file header), no imagery
 * rotation/heading applied, and the plane's real-world width comes from the
 * same Web Mercator formula Google's Static Maps API itself uses.
 *
 * Fetched through the backend's /solar-designs/satellite-image proxy, NOT
 * directly from Google with VITE_GOOGLE_MAPS_API_KEY — that key is
 * restricted to the Maps JavaScript API only (confirmed via a direct 403
 * from Google: "This API key is not authorized to use this service").
 * GOOGLE_GEOCODING_API_KEY (server-side) does have Maps Static API enabled,
 * so the backend fetches the tile and streams it back rather than the
 * browser hitting Google directly — same "server-side only" pattern this
 * file's geocode/building-insights proxies already use, and it sidesteps
 * needing a second, more-permissive key exposed to the client. Falls back
 * silently (renders nothing, caller keeps the grid) if the request fails
 * for any reason — this is a visual nicety, never a hard dependency.
 *
 * This is as far as "surroundings" context goes (V2.1): flat imagery only,
 * no neighbor-building 3D massing. That was scoped as V2's Phase 6 and is
 * DEFERRED, not incomplete — Google's Photorealistic 3D Tiles ToS
 * explicitly prohibits using the mesh for spatial analysis/measurement
 * (shadow ray-casting is exactly that), so it's not viable for shading.
 * The fallback path, if this gets picked back up, is OSM building
 * footprints extruded by height and kept as a separate "Geographic
 * Context" layer from the customer's own editable roof/wall/obstacle/
 * panel model — see the V2 roadmap doc for the full architecture split.
 */
function SatelliteGround({
  center,
  zoom,
  widthM,
  groundY,
  opacity = 1,
}: {
  center: LatLng;
  zoom: number;
  widthM: number;
  groundY: number;
  /** Wireframe/X-Ray-mode dimming (spec: satellite should read as ~15-25% in Wireframe, ~20-40% in X-Ray, 100% in Realistic) — the ground plane is deliberately kept outside RenderModeEffect's "xray-target" traversal (so it's never wireframed), so opacity is driven directly by this prop instead. */
  opacity?: number;
}) {
  const [texture, setTexture] = useState<THREE.Texture | null>(null);
  const customFetcher = React.useContext(SatelliteFetcherContext);

  useEffect(() => {
    let cancelled = false;
    let objectUrl: string | null = null;
    setTexture(null);

    (customFetcher
      ? customFetcher({ lat: center.lat, lng: center.lng, zoom, size: STATIC_MAP_SIZE_PX })
      : Promise.reject<Blob>(new Error('No satellite image source is configured'))
    )
      .then((blob) => {
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        new THREE.TextureLoader().load(
          objectUrl,
          (tex) => {
            if (cancelled) return;
            tex.colorSpace = THREE.SRGBColorSpace;
            setTexture(tex);
          },
          undefined,
          (err) => {
            if (!cancelled) console.error('[SolarDesignStudio] Satellite ground texture failed to decode.', err);
          }
        );
      })
      .catch((err) => {
        if (cancelled) return;
        // Silent-by-design for the viewer (falls back to the grid), but not
        // for us — see backend's getSatelliteImage for what a failure here
        // usually means (GOOGLE_GEOCODING_API_KEY missing/misconfigured).
        console.error('[SolarDesignStudio] Satellite ground image request failed.', err?.response?.data || err);
      });

    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [center.lat, center.lng, zoom, customFetcher]);

  if (!texture) return null;
  return (
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, groundY, 0]} receiveShadow>
      <planeGeometry args={[widthM, widthM]} />
      <meshStandardMaterial map={texture} transparent={opacity < 1} opacity={opacity} />
    </mesh>
  );
}

/** A sloping roof plane: `rise(x, y)` = height of the roof surface above its eave line at a plan point. */
interface SlopedRoof {
  baseY: number;
  rise: (x: number, y: number) => number;
  roofType: RoofType;
  slopeDeg: number;
  /** Bearing the plane slopes DOWN toward (deg, 0 = north, 90 = east). */
  downAzimuthDeg: number;
}

/** Roof-surface texture: terracotta Mangalore tiles (courses of overlapping tiles) or ribbed sheet for shed roofs. */
function makeRoofTexture(kind: 'tile' | 'sheet'): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  if (!g) return null;
  if (kind === 'tile') {
    g.fillStyle = '#b4532d';
    g.fillRect(0, 0, 128, 128);
    for (let row = 0; row < 4; row++) {
      const y = row * 32;
      g.fillStyle = row % 2 ? '#a64a28' : '#bf5c33';
      g.fillRect(0, y, 128, 30);
      g.fillStyle = '#7d3519';
      g.fillRect(0, y + 30, 128, 2);
      for (let col = 0; col < 4; col++) {
        const x = col * 32 + (row % 2 ? 16 : 0);
        g.fillStyle = '#8e3d1d';
        g.fillRect(x, y, 2, 30);
      }
    }
  } else {
    g.fillStyle = '#8da1b3';
    g.fillRect(0, 0, 128, 128);
    for (let x = 0; x < 128; x += 32) {
      g.fillStyle = '#74899c';
      g.fillRect(x, 0, 6, 128);
      g.fillStyle = '#a9bccb';
      g.fillRect(x + 6, 0, 2, 128);
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Closed solid for a sloping roof plane: the sloping top (triangulated, with texture coordinates running along / across the slope) plus the side walls down to the slab base. World coordinates: x = east, y = up, z = -north. */
function buildSlopedRoofGeometry(points: { x: number; y: number }[], roof: SlopedRoof, tileSizeM: [number, number]): THREE.BufferGeometry {
  const d = { x: Math.sin((roof.downAzimuthDeg * Math.PI) / 180), y: Math.cos((roof.downAzimuthDeg * Math.PI) / 180) };
  const maxProj = Math.max(...points.map((p) => p.x * d.x + p.y * d.y));
  const cosS = Math.max(0.2, Math.cos((roof.slopeDeg * Math.PI) / 180));
  const top = (p: { x: number; y: number }) => roof.baseY + roof.rise(p.x, p.y);
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const addV = (x: number, y: number, z: number, u: number, v: number) => {
    pos.push(x, y, z);
    uv.push(u, v);
    return pos.length / 3 - 1;
  };
  // Top surface
  const tri = THREE.ShapeUtils.triangulateShape(points.map((p) => new THREE.Vector2(p.x, p.y)), []);
  const topIdx = points.map((p) => addV(p.x, top(p), -p.y, (-d.y * p.x + d.x * p.y) / tileSizeM[0], ((maxProj - (p.x * d.x + p.y * d.y)) / cosS) / tileSizeM[1]));
  for (const t of tri) idx.push(topIdx[t[0]], topIdx[t[1]], topIdx[t[2]]);
  // Side walls: slab base (y = 0) up to the sloping top along each edge
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[(i + 1) % points.length];
    const a0 = addV(a.x, 0, -a.y, 0, 0), b0 = addV(b.x, 0, -b.y, 1, 0);
    const a1 = addV(a.x, top(a), -a.y, 0, 1), b1 = addV(b.x, top(b), -b.y, 1, 1);
    idx.push(a0, b0, b1, a0, b1, a1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** The sloping-plane description of any roof (shed / Mangalore faces), or undefined for a flat one. `local` is its outline in plan metres. */
function slopedRoofOf(r: { roof_type?: string | null; tilt?: number | string | null; azimuth?: number | string | null }, local: { x: number; y: number }[], baseY: number): SlopedRoof | undefined {
  const rt = (r.roof_type || 'flat_rcc') as RoofType;
  const slopeDeg = Number(r.tilt) || 0;
  if (rt === 'flat_rcc' || slopeDeg <= 2 || local.length < 3) return undefined;
  const az = Number(r.azimuth) || 0;
  const d = { x: Math.sin((az * Math.PI) / 180), y: Math.cos((az * Math.PI) / 180) };
  const maxProj = Math.max(...local.map((q) => q.x * d.x + q.y * d.y));
  const tanS = Math.tan((slopeDeg * Math.PI) / 180);
  return { baseY, rise: (x, y) => Math.max(0, tanS * (maxProj - (x * d.x + y * d.y))), roofType: rt, slopeDeg, downAzimuthDeg: az };
}

function RoofMesh({
  points,
  thicknessM,
  placementMode,
  onHoverCandidate,
  onPlaceCandidate,
  measuring,
  onMeasurePoint,
  onRoofPointerMove,
  onRoofPointerLeave,
  sloped,
}: {
  points: { x: number; y: number }[];
  thicknessM: number;
  /** Set for a sloping roof (shed / Mangalore tile): drawn as the sloping plane instead of a flat slab. */
  sloped?: SlopedRoof;
  placementMode?: boolean;
  onHoverCandidate?: (pos: { x: number; y: number } | null) => void;
  onPlaceCandidate?: (x: number, y: number) => void;
  measuring?: boolean;
  onMeasurePoint?: (point: [number, number, number]) => void;
  /** Fires on every pointer move over the roof surface regardless of mode — used for free-hand obstacle dragging, which isn't gated by placementMode the way panel-ghost hovering is. */
  onRoofPointerMove?: (pos: { x: number; y: number }) => void;
  /** Fires when the pointer leaves the roof surface, regardless of mode (unlike onHoverCandidate's onPointerOut, which only fires in placementMode) — used to clear the irradiance heat-map hover tooltip. */
  onRoofPointerLeave?: () => void;
}) {
  const geometry = useMemo(() => {
    if (sloped) return buildSlopedRoofGeometry(points, sloped, sloped.roofType === 'mangalore_tile' ? [0.9, 0.9] : [1.2, 1.2]);
    const shape = new THREE.Shape(points.map((p) => new THREE.Vector2(p.x, p.y)));
    return new THREE.ExtrudeGeometry(shape, { depth: Math.max(0.12, thicknessM), bevelEnabled: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [points, thicknessM, sloped?.roofType, sloped?.slopeDeg, sloped?.downAzimuthDeg, sloped?.baseY]);
  const texture = useMemo(() => (sloped ? makeRoofTexture(sloped.roofType === 'mangalore_tile' ? 'tile' : 'sheet') : null), [sloped?.roofType]);

  return (
    <mesh
      geometry={geometry}
      rotation={sloped ? [0, 0, 0] : [-Math.PI / 2, 0, 0]}
      receiveShadow
      castShadow
      userData={{ objectKind: 'roof' }}
      onPointerMove={(e) => {
        // worldX=east(x), worldZ=-north(y) — see file header convention.
        onRoofPointerMove?.({ x: e.point.x, y: -e.point.z });
        if (!placementMode) return;
        e.stopPropagation();
        onHoverCandidate?.({ x: e.point.x, y: -e.point.z });
      }}
      onPointerOut={() => {
        if (placementMode) onHoverCandidate?.(null);
        onRoofPointerLeave?.();
      }}
      onClick={(e) => {
        if (measuring) {
          e.stopPropagation();
          onMeasurePoint?.([e.point.x, e.point.y, e.point.z]);
          return;
        }
        if (!placementMode) return;
        e.stopPropagation();
        onPlaceCandidate?.(e.point.x, -e.point.z);
      }}
    >
      {sloped ? (
        <meshStandardMaterial map={texture ?? undefined} color={texture ? '#ffffff' : sloped.roofType === 'mangalore_tile' ? '#b4532d' : '#8da1b3'} roughness={0.85} side={THREE.DoubleSide} />
      ) : (
        <meshStandardMaterial color="#9e9484" roughness={0.9} />
      )}
    </mesh>
  );
}

/**
 * Semi-transparent panel-sized box following the cursor in placement mode —
 * a thin flat box positioned directly by world (x,z), same convention as
 * PanelMesh's own boxGeometry (no extra rotation needed, unlike RoofMesh's
 * extruded shape). Purely a visual aid: actual validity (setback/obstacle)
 * is only confirmed on click, this never claims to be the authority.
 */
function PanelGhost({ x, y, widthM, heightM }: { x: number; y: number; widthM: number; heightM: number }) {
  return (
    <mesh position={[x, 0.05, -y]}>
      <boxGeometry args={[widthM, 0.02, heightM]} />
      <meshBasicMaterial color="#ffeb3b" transparent opacity={0.45} depthWrite={false} />
    </mesh>
  );
}

/** Follows the cursor during click-to-place Inverter mode — same flat-footprint-preview idiom as PanelGhost. */
/** Ghost of an inverter on a wall / the ground while the user is choosing where to put it, with a label saying where (and how high) that is. */
function InverterSpotGhost({ spot, buildingHeightM }: { spot: InverterSpot; buildingHeightM: number }) {
  const { w, h, d } = INVERTER_GHOST_DIMS;
  const heightAboveGround = spot.baseY + buildingHeightM;
  const label =
    spot.kind === 'ground' ? 'On the ground' : spot.kind === 'parapet' ? 'On the parapet wall' : `On the building side · ${heightAboveGround.toFixed(1)} m above ground`;
  return (
    <group position={[spot.x, spot.baseY + h / 2, -spot.y]} rotation={[0, (spot.rotationDeg * Math.PI) / 180, 0]}>
      <mesh>
        <boxGeometry args={[w, h, d]} />
        <meshBasicMaterial color="#00e5ff" transparent opacity={0.55} depthWrite={false} />
      </mesh>
      <Html center distanceFactor={14} position={[0, h / 2 + 0.5, 0]} pointerEvents="none">
        <div style={{ background: 'rgba(25,30,38,0.9)', color: '#fff', padding: '2px 8px', borderRadius: 4, fontSize: 11, whiteSpace: 'nowrap', pointerEvents: 'none' }}>{label}</div>
      </Html>
    </group>
  );
}

function InverterGhost({ x, y, widthM, depthM }: { x: number; y: number; widthM: number; depthM: number }) {
  return (
    <mesh position={[x, 0.05, -y]}>
      <boxGeometry args={[widthM, 0.02, depthM]} />
      <meshBasicMaterial color="#00e5ff" transparent opacity={0.45} depthWrite={false} />
    </mesh>
  );
}

/**
 * One cable run's on-this-floor segment — a straight-segment polyline
 * (never smoothed into a curve), since route_points already comes from the
 * router/manual entry as real bend vertices: rendering them as-is is what
 * makes the actual 90° turns visible instead of hiding them in a spline.
 * Lifted slightly above the roof surface so it doesn't z-fight it, tagged
 * `objectKind: 'default'` so it stays fully visible (not dimmed) in X-Ray
 * mode the way every obstacle/panel is — the whole point of this view is
 * to verify the routing, so it must read clearly through a transparent
 * building, exactly as the spec's X-Ray section asks for.
 */
/** A cable drawn as a real round conductor (a tube along the route), not a thin dashed line. Corners stay sharp (the router only makes right-angle bends). */
function WireTube({ pts, color, radius }: { pts: THREE.Vector3[]; color: string; radius: number }) {
  const geometry = useMemo(() => {
    const path = new THREE.CurvePath<THREE.Vector3>();
    for (let i = 1; i < pts.length; i++) {
      if (pts[i].distanceTo(pts[i - 1]) > 1e-4) path.add(new THREE.LineCurve3(pts[i - 1], pts[i]));
    }
    if (path.curves.length === 0) return null;
    return new THREE.TubeGeometry(path, Math.max(8, path.curves.length * 6), radius, 8, false);
  }, [pts, radius]);
  if (!geometry) return null;
  return (
    <mesh geometry={geometry} castShadow>
      <meshStandardMaterial color={color} roughness={0.45} metalness={0.1} />
    </mesh>
  );
}

/** Ray-cast point-in-polygon on plain {x, y} rings (roof-local metres). */
function pointInRing(p: { x: number; y: number }, ring: Array<{ x: number; y: number }>): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

const WIRE_POSITIVE = '#d32f2f';
const WIRE_NEGATIVE = '#212121';

/**
 * One saved cable route. DC string home-runs are real conductors: the + cable
 * (from the string's first panel) in red and the - cable (from its last panel)
 * in black, nudged to either side so the pair reads as two wires where they run
 * together. AC is blue. Only a route the router could NOT solve (isValid:false)
 * keeps the dashed red "needs attention" line.
 */
function CableRouteLine({ points, voltageType, isValid, port, startRiserY, endRiserY }: { points: { x: number; y: number }[]; voltageType: string; isValid: boolean; port?: string | null; startRiserY?: number | null; endRiserY?: number | null }) {
  const pts3 = useMemo(() => {
    if (points.length < 2) return [] as THREE.Vector3[];
    // Side-nudge perpendicular to the overall run direction so + and - don't coincide.
    const first = points[0], last = points[points.length - 1];
    const dx = last.x - first.x, dy = last.y - first.y;
    const len = Math.hypot(dx, dy) || 1;
    const side = port === 'positive' ? 0.04 : port === 'negative' ? -0.04 : 0;
    const ox = (-dy / len) * side, oy = (dx / len) * side;
    const line = points.map((p) => new THREE.Vector3(p.x + ox, 0.2, -(p.y + oy)));
    // Vertical risers: up from the roof run to the string's terminal panel at the start, and down the outside of the
    // building to a ground / building-side inverter at the end — the route data is flat plan geometry, so the heights
    // are added here from the panel and inverter positions.
    if (startRiserY != null) line.unshift(new THREE.Vector3(line[0].x, startRiserY, line[0].z));
    if (endRiserY != null) line.push(new THREE.Vector3(line[line.length - 1].x, endRiserY, line[line.length - 1].z));
    return line;
  }, [points, port, startRiserY, endRiserY]);
  if (pts3.length < 2) return null;

  if (!isValid) {
    return (
      <group userData={{ objectKind: 'default' }}>
        <Line points={pts3.map((v) => [v.x, 0.18, v.z] as [number, number, number])} color="#e53935" lineWidth={2.5} dashed dashSize={0.15} gapSize={0.1} />
      </group>
    );
  }
  const color = voltageType === 'earth' ? '#2e9e4a' : voltageType === 'ac' ? '#1e88e5' : port === 'positive' ? WIRE_POSITIVE : port === 'negative' ? WIRE_NEGATIVE : '#fb8c00';
  return (
    <group userData={{ objectKind: 'default' }}>
      <WireTube pts={pts3} color={color} radius={0.03} />
    </group>
  );
}

/** The panel-to-panel jumper of a string: bright amber and unlit, so it reads on the dark glass in every view mode (the old dark-grey 2 cm tube disappeared against the panels). */
function StringJumper({ pts }: { pts: THREE.Vector3[] }) {
  const geometry = useMemo(() => {
    const path = new THREE.CurvePath<THREE.Vector3>();
    for (let i = 1; i < pts.length; i++) {
      if (pts[i].distanceTo(pts[i - 1]) > 1e-4) path.add(new THREE.LineCurve3(pts[i - 1], pts[i]));
    }
    if (path.curves.length === 0) return null;
    return new THREE.TubeGeometry(path, Math.max(8, path.curves.length * 6), 0.045, 8, false);
  }, [pts]);
  if (!geometry) return null;
  return (
    <mesh geometry={geometry} renderOrder={5}>
      <meshBasicMaterial color="#ffc107" />
    </mesh>
  );
}

/**
 * The series wiring INSIDE each string: a jumper from every panel to the next
 * in the chain (+ to -), with a red dot on the string's first panel (+ terminal)
 * and a black dot on its last (- terminal) — the two points the home-run cables
 * to the inverter start from. Uses the same panel order the router uses.
 */
function StringChainLines({ strings, panels, roofId, wireY, sideOf, panelHeightM, panelWidthM }: { strings: SolarDesignString[]; panels: SolarDesignPanel[]; roofId: string; /** World y of a point on a panel's frame edge (just under the frame). */ wireY: (p: SolarDesignPanel, side: TerminalSide) => number; /** Edge each string end leaves from. */ sideOf: (p: SolarDesignPanel) => TerminalSide; panelHeightM: number; panelWidthM: number }) {
  return (
    <group userData={{ objectKind: 'default' }}>
      {strings.map((st) => {
        const inString = panels.filter((p) => st.panel_ids.includes(p.id) && p.roof_id === roofId);
        if (inString.length === 0) return null;
        const ordered = orderStringPanels(inStoredOrder(inString, st.panel_ids).map((p) => ({ id: p.id, x: Number(p.x), y: Number(p.y), row_index: p.row_index ?? null, col_index: p.col_index ?? null, structure_id: p.structure_id ?? null, panel: p })), { respectStoredOrder: true });
        // The modules are joined at the middle of their LOW edges, so the jumpers run along the module edges and never over the glass.
        const pose = (o: (typeof ordered)[number]) => ({ x: o.x, y: o.y, rotation: o.panel.rotation, tilt: o.panel.tilt });
        const at = (o: (typeof ordered)[number], side: TerminalSide, lateral = 0) => {
          const t = panelTerminal(pose(o), panelHeightM, side, panelWidthM);
          const th = ((Number(o.panel.rotation) || 0) * Math.PI) / 180;
          const x = t.x + Math.cos(th) * lateral, y = t.y + Math.sin(th) * lateral;
          return new THREE.Vector3(x, wireY(o.panel, side), -y);
        };
        // From the low-edge junction round the frame to the terminal on `side` (a lead that leaves by the back / an end edge).
        const toTerminal = (o: (typeof ordered)[number], side: TerminalSide): THREE.Vector3[] => {
          const lat = side === 'left' ? -1 : 1, half = lat * (panelWidthM / 2);
          if (side === 'low') return [at(o, 'low')];
          if (side === 'high') return [at(o, 'low'), at(o, 'low', half), at(o, 'high', half), at(o, 'high')];
          return [at(o, 'low'), at(o, 'low', half), at(o, side)];
        };
        const rowMeanU = new Map<number | null, { s: number; n: number }>();
        ordered.forEach((o) => {
          const th = ((Number(o.panel.rotation) || 0) * Math.PI) / 180;
          const k = rowMeanU.get(o.row_index ?? null) ?? { s: 0, n: 0 };
          rowMeanU.set(o.row_index ?? null, { s: k.s + o.x * Math.cos(th) + o.y * Math.sin(th), n: k.n + 1 });
        });
        const pts: THREE.Vector3[] = [];
        ordered.forEach((o, i) => {
          if (i === 0) {
            pts.push(...toTerminal(o, sideOf(o.panel)).reverse());
            return;
          }
          const prev = ordered[i - 1];
          if ((prev.panel.structure_id ?? null) !== (o.panel.structure_id ?? null)) {
            // Another mounting group: step out in front of the module's low edge, cross the gap between the groups, and step back in.
            const front = (q: (typeof ordered)[number]) => {
              const t = panelTerminal(pose(q), panelHeightM, 'low', panelWidthM);
              return new THREE.Vector3(t.x + t.outward.x * 0.35, wireY(q.panel, 'low'), -(t.y + t.outward.y * 0.35));
            };
            pts.push(front(prev), front(o));
          } else if (prev.row_index !== o.row_index && prev.row_index != null && o.row_index != null) {
            // A new row: leave the module sideways past the end of its row, step to the next row's edge line there, and come back in.
            const th = ((Number(prev.panel.rotation) || 0) * Math.PI) / 180;
            const k = rowMeanU.get(prev.row_index)!;
            const side = prev.x * Math.cos(th) + prev.y * Math.sin(th) >= k.s / k.n ? 1 : -1;
            const off = side * (panelWidthM / 2 + 0.15);
            pts.push(at(prev, 'low', off), at(o, 'low', off));
          }
          pts.push(at(o, 'low'));
        });
        if (ordered.length > 1) {
          const lastO = ordered[ordered.length - 1];
          pts.push(...toTerminal(lastO, sideOf(lastO.panel)).slice(1));
        }
        const first = pts[0], last = pts[pts.length - 1];
        return (
          <group key={st.id}>
            {pts.length > 1 && <StringJumper pts={pts} />}
            {/* + terminal: red; - terminal: black with a white ring so it still reads on the dark glass. */}
            <mesh position={first}><sphereGeometry args={[0.16, 14, 14]} /><meshBasicMaterial color="#ffffff" /></mesh>
            <mesh position={first}><sphereGeometry args={[0.12, 14, 14]} /><meshBasicMaterial color={WIRE_POSITIVE} /></mesh>
            <mesh position={last}><sphereGeometry args={[0.16, 14, 14]} /><meshBasicMaterial color="#ffffff" /></mesh>
            <mesh position={last}><sphereGeometry args={[0.12, 14, 14]} /><meshBasicMaterial color={WIRE_NEGATIVE} /></mesh>
          </group>
        );
      })}
    </group>
  );
}

/** Physical tray/conduit run — same straight-segment-polyline treatment as CableRouteLine but thicker and in a distinct neutral metal tone, so it reads as infrastructure a cable runs *through* rather than another cable itself. */
function TrayConduitLine({ points, isConduit }: { points: { x: number; y: number; y3?: number }[]; isConduit: boolean }) {
  if (points.length < 2) return null;
  const pts: [number, number, number][] = points.map((p) => [p.x, p.y3 ?? 0.14, -p.y]);
  return (
    <group userData={{ objectKind: 'default' }}>
      <Line points={pts} color={isConduit ? '#78909c' : '#546e7a'} lineWidth={isConduit ? 3 : 4} />
    </group>
  );
}

/** Heights (absolute metres above ground) -> scene Y. Ground (z=0) sits on the ground plane, the roof deck on top of the roof slab, interior floors in between. */
type RouteYMap = (z: number) => number;

interface Route3DPoint {
  x: number;
  y: number;
  z: number;
}

/**
 * A multi-floor cable drawn at its REAL heights: horizontal runs along the roof / floor, bends marked with a small joint,
 * every floor slab it passes through marked with a ring, and each vertical drop labelled with its length. Interior parts
 * (inside the building shell) stay fully visible in X-ray / wireframe — the shell fades, the riser does not.
 */
function CableRoute3D({
  points,
  yOf,
  voltageType,
  isValid,
  port,
  startRiserY,
  endRiserY,
  deckZ,
  routeLabel,
}: {
  points: Route3DPoint[];
  yOf: RouteYMap;
  voltageType: string;
  isValid: boolean;
  port?: string | null;
  startRiserY?: number | null;
  endRiserY?: number | null;
  deckZ: number;
  routeLabel?: string;
}) {
  const { pts3, bends, crossings, drops, trays } = useMemo(() => {
    const first = points[0], last = points[points.length - 1];
    const dx = last.x - first.x, dy = last.y - first.y;
    const len = Math.hypot(dx, dy) || 1;
    // Side-nudge so the + and - home runs read as two wires where they run together.
    const side = port === 'positive' ? 0.04 : port === 'negative' ? -0.04 : 0;
    const ox = (-dy / len) * side, oy = (dx / len) * side;
    const v = points.map((p) => new THREE.Vector3(p.x + ox, yOf(p.z), -(p.y + oy)));
    if (startRiserY != null) v.unshift(new THREE.Vector3(v[0].x, startRiserY, v[0].z));
    if (endRiserY != null) v.push(new THREE.Vector3(v[v.length - 1].x, endRiserY, v[v.length - 1].z));

    const bends: THREE.Vector3[] = [];
    const crossings: THREE.Vector3[] = [];
    const drops: Array<{ pos: THREE.Vector3; lengthM: number }> = [];
    for (let i = 1; i < v.length - 1; i++) {
      const a = new THREE.Vector3().subVectors(v[i], v[i - 1]);
      const b = new THREE.Vector3().subVectors(v[i + 1], v[i]);
      if (a.length() < 1e-4 || b.length() < 1e-4) continue;
      const angle = a.angleTo(b);
      if (angle > 0.17) bends.push(v[i]);
      // A point strictly inside a vertical run (same x,z both sides) is a floor-slab crossing.
      if (Math.abs(a.x) < 1e-4 && Math.abs(a.z) < 1e-4 && Math.abs(b.x) < 1e-4 && Math.abs(b.z) < 1e-4) crossings.push(v[i]);
    }
    // One label per vertical run (consecutive vertical segments merged). The length is the cable's real drop (from the route's own
    // heights), not the scene geometry, so the label always agrees with the route's recorded vertical length.
    const off = startRiserY != null ? 1 : 0;
    let runFrom = -1;
    let runZ = 0;
    const flush = (endIdx: number) => {
      if (runFrom >= 0 && runZ >= 0.5) {
        const a2 = v[runFrom + off], b2 = v[endIdx + off];
        drops.push({ pos: new THREE.Vector3((a2.x + b2.x) / 2, (a2.y + b2.y) / 2, (a2.z + b2.z) / 2), lengthM: runZ });
      }
      runFrom = -1;
      runZ = 0;
    };
    for (let i = 1; i < points.length; i++) {
      const vertical = Math.abs(points[i].x - points[i - 1].x) < 1e-3 && Math.abs(points[i].y - points[i - 1].y) < 1e-3 && Math.abs(points[i].z - points[i - 1].z) > 1e-3;
      if (vertical) {
        if (runFrom < 0) runFrom = i - 1;
        runZ += Math.abs(points[i].z - points[i - 1].z);
      } else flush(i - 1);
    }
    flush(points.length - 1);
    // Roof cable tray: the level run across the roof (from the structure to the riser) lies in a grey tray, so the cable visibly
    // goes structure -> tray -> riser instead of lying loose on the deck.
    const trays: Array<{ pos: [number, number, number]; len: number; angle: number }> = [];
    const roofY = v.length > (startRiserY != null ? 1 : 0) ? v[startRiserY != null ? 1 : 0].y : 0;
    for (let i = (startRiserY != null ? 1 : 0); i + 1 < v.length; i++) {
      const p = v[i], q = v[i + 1];
      if (Math.abs(p.y - roofY) > 1e-3 || Math.abs(q.y - roofY) > 1e-3) break;
      const len = Math.hypot(q.x - p.x, q.z - p.z);
      if (len < 0.05) continue;
      trays.push({ pos: [(p.x + q.x) / 2, roofY - 0.04, (p.z + q.z) / 2], len, angle: -Math.atan2(q.z - p.z, q.x - p.x) });
    }
    return { pts3: v, bends, crossings, drops, trays };
  }, [points, yOf, port, startRiserY, endRiserY]);
  if (pts3.length < 2) return null;

  if (!isValid) {
    return (
      <group userData={{ objectKind: 'default' }}>
        <Line points={pts3.map((v) => [v.x, v.y, v.z] as [number, number, number])} color="#e53935" lineWidth={2.5} dashed dashSize={0.15} gapSize={0.1} />
        {routeLabel && (
          <Html center distanceFactor={12} position={[pts3[0].x, pts3[0].y + 0.3, pts3[0].z]}>
            <div style={{ background: 'rgba(183,28,28,0.9)', color: '#fff', padding: '1px 6px', borderRadius: 3, fontSize: 10, whiteSpace: 'nowrap' }}>{routeLabel}</div>
          </Html>
        )}
      </group>
    );
  }
  const color = voltageType === 'earth' ? '#2e9e4a' : voltageType === 'ac' ? '#1e88e5' : port === 'positive' ? WIRE_POSITIVE : port === 'negative' ? WIRE_NEGATIVE : '#fb8c00';
  return (
    <group userData={{ objectKind: 'default' }}>
      <WireTube pts={pts3} color={color} radius={0.03} />
      {trays.map((t, i) => (
        <mesh key={`t${i}`} position={t.pos} rotation={[0, t.angle, 0]}>
          <boxGeometry args={[t.len, 0.05, 0.2]} />
          <meshStandardMaterial color="#9aa0a6" roughness={0.7} metalness={0.3} />
        </mesh>
      ))}
      {bends.map((b, i) => (
        <mesh key={`b${i}`} position={b}>
          <sphereGeometry args={[0.055, 10, 10]} />
          <meshStandardMaterial color="#ffd54f" roughness={0.4} />
        </mesh>
      ))}
      {crossings.map((c, i) => (
        <mesh key={`c${i}`} position={c} rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[0.14, 0.014, 8, 20]} />
          <meshStandardMaterial color="#8e24aa" roughness={0.5} />
        </mesh>
      ))}
      {drops.map((d, i) => (
        <Html key={`d${i}`} center distanceFactor={12} position={[d.pos.x + 0.25, d.pos.y, d.pos.z]}>
          <div style={{ background: 'rgba(25,30,38,0.88)', color: '#fff', padding: '1px 6px', borderRadius: 3, fontSize: 10, whiteSpace: 'nowrap' }}>↓ {d.lengthM.toFixed(1)} m</div>
        </Html>
      ))}
    </group>
  );
}

/** A vertical shaft: a see-through column from its lowest to its highest floor (kind 'shaft' keeps it visible through the faded building in X-ray). */
function ShaftMesh({ x, y, bottomY, topY, label }: { x: number; y: number; bottomY: number; topY: number; label: string }) {
  const h = Math.max(0.1, topY - bottomY);
  return (
    <group userData={{ objectKind: 'shaft' }} position={[x, bottomY + h / 2, -y]}>
      <mesh>
        <cylinderGeometry args={[0.2, 0.2, h, 16, 1, true]} />
        <meshStandardMaterial color="#8e24aa" transparent opacity={0.28} side={THREE.DoubleSide} depthWrite={false} />
      </mesh>
      <Html center distanceFactor={14} position={[0, h / 2 + 0.2, 0]}>
        <div style={{ background: 'rgba(142,36,170,0.85)', color: '#fff', padding: '0 5px', borderRadius: 3, fontSize: 9, whiteSpace: 'nowrap' }}>{label}</div>
      </Html>
    </group>
  );
}

/** Marks where a cable route crosses to another floor (a vertical riser) — this component only ever renders one floor at a time, so the actual vertical 3D segment isn't drawn; this small marker + label is the stand-in until a simultaneous multi-floor view exists. */
function FloorTransitionMarker({ x, y, direction }: { x: number; y: number; direction: 'up' | 'down' }) {
  return (
    <group position={[x, 0.2, -y]}>
      <mesh rotation={[-Math.PI / 2, 0, 0]}>
        <circleGeometry args={[0.09, 12]} />
        <meshBasicMaterial color="#8e24aa" />
      </mesh>
      <Html center distanceFactor={12} position={[0, 0.15, 0]}>
        <div style={{ background: 'rgba(25,30,38,0.85)', color: '#fff', padding: '1px 6px', borderRadius: 3, fontSize: 10, whiteSpace: 'nowrap' }}>
          {direction === 'up' ? '↑ continues up' : '↓ continues down'}
        </div>
      </Html>
    </group>
  );
}

/** Measurement tool (Sprint 4): a line between two clicked points plus a distance label — both points are raw world coordinates, so straight-line Euclidean distance is correct regardless of the roof-local axis convention. */
/** Point-to-point measurement (Final Roadmap §15 "Engineering View + Measurements") — shows the direct 3D distance plus its horizontal and vertical components, since a roof/panel/obstacle measurement is rarely purely one or the other (e.g. tank-to-panel clearance is horizontal, tank-to-panel-tip is a genuine 3D distance). Horizontal = world XZ-plane distance, vertical = world Y (height) difference — matches this file's own worldY=up/worldZ=-y convention. */
function MeasurementLine({ a, b }: { a: [number, number, number]; b: [number, number, number] }) {
  const distanceM = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  const horizontalM = Math.hypot(b[0] - a[0], b[2] - a[2]);
  const verticalM = Math.abs(b[1] - a[1]);
  const mid: [number, number, number] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2 + 0.15, (a[2] + b[2]) / 2];
  return (
    <>
      <Line points={[a, b]} color="#00e5ff" lineWidth={2} dashed dashSize={0.15} gapSize={0.08} />
      <mesh position={a}>
        <sphereGeometry args={[0.06, 12, 12]} />
        <meshBasicMaterial color="#00e5ff" />
      </mesh>
      <mesh position={b}>
        <sphereGeometry args={[0.06, 12, 12]} />
        <meshBasicMaterial color="#00e5ff" />
      </mesh>
      <Html position={mid} center>
        <div style={{ color: '#fff', background: 'rgba(0,0,0,0.7)', borderRadius: 4, padding: '4px 8px', fontSize: 12, fontWeight: 700, whiteSpace: 'nowrap', lineHeight: 1.5 }}>
          <div>3D: {distanceM.toFixed(2)} m</div>
          <div style={{ fontWeight: 400, opacity: 0.9 }}>
            H: {horizontalM.toFixed(2)} m · V: {verticalM.toFixed(2)} m
          </div>
        </div>
      </Html>
    </>
  );
}

/** Read-only block for another roof section: footprint extruded from `groundY` up by `depth` (that section's building height). */
function ContextRoofMesh({ points, depth, groundY }: { points: { x: number; y: number }[]; depth: number; groundY: number }) {
  const geometry = useMemo(() => {
    const shape = new THREE.Shape(points.map((p) => new THREE.Vector2(p.x, p.y)));
    return new THREE.ExtrudeGeometry(shape, { depth: Math.max(0.05, depth), bevelEnabled: false });
  }, [points, depth]);
  return (
    <mesh geometry={geometry} rotation={[-Math.PI / 2, 0, 0]} position={[0, groundY, 0]} receiveShadow castShadow>
      <meshStandardMaterial color="#c7c0ae" roughness={0.95} />
    </mesh>
  );
}

/**
 * One floor level's own box (the building body the roof sits on, now split
 * per-floor instead of one plain extrusion to ground level) — `heightM`
 * tall, bottom-anchored at local y=0 so the parent group in
 * StackedBuildingMesh can position it at that level's real world y just by
 * setting its own group position. With this `rotation`, ExtrudeGeometry
 * depth H puts the extrude's start (not end) at the mesh's own position.y,
 * which is why this stays at the local origin rather than offsetting by H.
 */
type SpotHandlers = { onPointerMove: (e: ThreeEvent<PointerEvent>) => void; onClick: (e: ThreeEvent<MouseEvent>) => void; onPointerOut: () => void };

function BuildingLevelMesh({ points, heightM, color, spotHandlers, ghost }: { points: { x: number; y: number }[]; heightM: number; color: string; spotHandlers?: SpotHandlers; ghost?: boolean }) {
  const geometry = useMemo(() => {
    const shape = new THREE.Shape(points.map((p) => new THREE.Vector2(p.x, p.y)));
    return new THREE.ExtrudeGeometry(shape, { depth: Math.max(0.05, heightM), bevelEnabled: false });
  }, [points, heightM]);
  const edges = useMemo(() => (ghost ? new THREE.EdgesGeometry(geometry) : null), [ghost, geometry]);

  // A floor ABOVE the one being designed is drawn as an outline only: always visible, never a solid or translucent sheet in front of the roof.
  if (ghost && edges) {
    return (
      <lineSegments geometry={edges} rotation={[-Math.PI / 2, 0, 0]} userData={{ objectKind: 'roof' }} raycast={() => null}>
        <lineBasicMaterial color="#6d5f3b" transparent opacity={0.8} />
      </lineSegments>
    );
  }
  return (
    <mesh geometry={geometry} rotation={[-Math.PI / 2, 0, 0]} receiveShadow castShadow userData={{ objectKind: 'roof' }} {...(spotHandlers || {})}>
      <meshStandardMaterial color={color} roughness={0.92} />
    </mesh>
  );
}

/**
 * Design Studio Floors — renders the building mass below the active roof as
 * real stacked levels (one box per SolarDesignFloor between ground and the
 * floor the active roof sits on) instead of one undifferentiated block that
 * only ever changed height. Each level is sized from that floor's own
 * elevation_m (actual recorded boundaries, robust to a floor's height_m
 * having been hand-edited after the fact — see FloorTreePanel) rather than
 * assumed to equal height_m. The topmost segment (from the active floor's
 * slab up to the roof itself) uses whatever's left of buildingHeightM, same
 * as the single-block version always did for a roof's own parapet/riser.
 * A thin dark slab line marks every real floor boundary, the active level
 * gets a distinct warm tint plus a floor-name label, and with zero/one
 * floor this renders exactly as the old single BuildingMesh did.
 */
function StackedBuildingMesh({
  fallbackPoints,
  pointsByFloorId,
  buildingHeightM,
  floors,
  activeFloorId,
  spotHandlers,
}: {
  /** While placing an inverter: lets a click on the building's side wall pick a spot at that height (between floors). */
  spotHandlers?: SpotHandlers;
  /** Used for any level whose own floor has no roof yet (and for the "no floors at all" single-block fallback). */
  fallbackPoints: { x: number; y: number }[];
  pointsByFloorId: Map<string, { x: number; y: number }[]>;
  buildingHeightM: number;
  floors: SolarDesignFloor[];
  activeFloorId: string | null;
}) {
  const levels = useMemo(() => {
    const activeFloor = floors.find((f) => f.id === activeFloorId);
    const upToActiveIndex = activeFloor ? activeFloor.floor_index : 0;
    // Viewing a floor shows the building AS IT IS UP TO that floor: floors above the active one are not drawn (Ground/Roof shows the original
    // building with its panels; Floor 2 shows the same building with its extra floor). With no active floor the whole stack is shown.
    const sorted = [...floors].sort((a, b) => a.floor_index - b.floor_index);
    if (sorted.length === 0) {
      return [{ key: 'ground', name: 'Ground', bottomM: 0, topM: buildingHeightM, isActive: true, above: false }];
    }
    return sorted.map((f, i) => {
      const above = f.floor_index > upToActiveIndex;
      const isActive = f.id === activeFloorId || (!activeFloorId && i === sorted.length - 1);
      const next = sorted[i + 1];
      const topM = isActive || (!above && !next)
        ? buildingHeightM
        : next
          ? Number(next.elevation_m)
          : Number(f.elevation_m) + Math.max(0.1, Number(f.height_m) || 3);
      return { key: f.id, name: f.name, bottomM: Number(f.elevation_m), topM, isActive, above };
    }).filter((l) => !(activeFloor && l.above));
  }, [floors, activeFloorId, buildingHeightM]);

  // Windows + balconies for every level, derived from the same footprints/elevations the level boxes use.
  const facades = useMemo(
    () => planBuildingFacade(levels.map((l) => ({ key: l.key, bottomM: l.bottomM, topM: l.topM, points: pointsByFloorId.get(l.key) || fallbackPoints }))),
    [levels, pointsByFloorId, fallbackPoints]
  );

  return (
    <group>
      {levels.map((lvl, i) => {
        const levelHeightM = Math.max(0.05, lvl.topM - lvl.bottomM);
        // Roof-relative y: 0 = roof surface, negative = below it. The top of the stack (last level) always reaches 0.
        const yTopRelative = lvl.topM - buildingHeightM;
        const yBottomRelative = yTopRelative - levelHeightM;
        const levelPoints = pointsByFloorId.get(lvl.key) || fallbackPoints;
        return (
          <group key={lvl.key} position={[0, yBottomRelative, 0]}>
            <BuildingLevelMesh points={levelPoints} heightM={levelHeightM} color={lvl.isActive ? '#e2d4ab' : i % 2 === 0 ? '#d8d2c4' : '#cdc7b8'} spotHandlers={lvl.above ? undefined : spotHandlers} />
            {facades.get(lvl.key) && <BuildingFacade3D plan={facades.get(lvl.key)!} />}
            {i > 0 && (
              // Tagged 'roof' so X-ray fades it with the building (untagged = 'default' = forced fully opaque, which hid everything inside).
              <mesh position={[0, 0.01, 0]} rotation={[-Math.PI / 2, 0, 0]} userData={{ objectKind: 'roof' }}>
                <shapeGeometry args={[new THREE.Shape(levelPoints.map((p) => new THREE.Vector2(p.x, p.y)))]} />
                <meshBasicMaterial color="#5d5648" transparent opacity={0.35} />
              </mesh>
            )}
            {lvl.isActive && floors.length > 1 && (
              <Html position={[(Math.max(...levelPoints.map((p) => p.x)) || 1) + 0.6, levelHeightM / 2, 0]} center distanceFactor={14}>
                <div
                  style={{
                    background: 'rgba(25,30,38,0.85)',
                    color: '#fff',
                    padding: '2px 7px',
                    borderRadius: 4,
                    fontSize: 11,
                    whiteSpace: 'nowrap',
                    border: '1px solid #1976d2',
                  }}
                >
                  {lvl.name} · {lvl.bottomM.toFixed(1)}m
                </div>
              </Html>
            )}
          </group>
        );
      })}
    </group>
  );
}

/**
 * Design Studio V2 Phase 2: one wall per polygon edge, each independently
 * selectable/height/thickness/type — replaces the old single-heightM
 * ParapetMesh (every edge sharing one scalar). Falls back to a uniform
 * decorative-minimum wall from `fallbackPoints`/`fallbackHeightM` when the
 * roof has no persisted `walls` yet (pre-Phase-1 data mid-load, or a brand
 * new unsaved roof) so the 3D view never regresses to "no edge at all".
 * `showDimensions` toggles a length label at each segment's midpoint.
 */
/** Parapet wall click-to-select is switched off; the per-wall editing code stays so it can be re-enabled by flipping this. */
const WALL_SELECTION_ENABLED = false;

function WallSegmentsMesh({
  walls,
  fallbackPoints,
  fallbackHeightM,
  topY,
  selectedWallId,
  onSelectWall,
  showDimensions,
  spotHandlers,
}: {
  /** While placing an inverter: a click on a parapet wall mounts it there instead of selecting the wall. */
  spotHandlers?: SpotHandlers;
  walls: SolarDesignRoofWall[] | undefined;
  fallbackPoints: { x: number; y: number }[];
  fallbackHeightM: number;
  topY: number;
  selectedWallId?: string | null;
  onSelectWall?: (wallId: string | null) => void;
  showDimensions?: boolean;
}) {
  // Wall geometry is stored in lat/lng; the 3D scene only ever gets fed
  // roof-local meters (roofLocal, via toLocalMeters upstream), so segments
  // are rebuilt here from fallbackPoints' index order 1:1 with edge_index
  // instead of re-projecting start/end lat/lng independently — cheaper and
  // guaranteed to agree exactly with the roof mesh's own vertices.
  const localSegments = useMemo(() => {
    const wallThickness = 0.12;
    const byEdge = new Map((walls || []).map((w) => [w.edge_index, w]));
    return fallbackPoints.map((p1, i) => {
      const p2 = fallbackPoints[(i + 1) % fallbackPoints.length];
      const dx = p2.x - p1.x;
      const dy = p2.y - p1.y;
      const length = Math.hypot(dx, dy);
      const angle = Math.atan2(dy, dx);
      const midX = (p1.x + p2.x) / 2;
      const midY = (p1.y + p2.y) / 2;
      const wall = byEdge.get(i);
      const heightM = wall ? Number(wall.height_m) : fallbackHeightM;
      const thicknessM = wall ? Number(wall.thickness_m) : wallThickness;
      const wallType = wall?.wall_type ?? (fallbackHeightM > 0 ? 'parapet' : 'none');
      return { id: wall?.id, edgeIndex: i, length, angle, midX, midY, heightM, thicknessM, wallType };
    });
  }, [walls, fallbackPoints, fallbackHeightM]);

  return (
    <>
      {localSegments.map((s) => {
        const isSelected = !!s.id && s.id === selectedWallId;
        const renderHeight = Math.max(0.08, s.heightM);
        return (
          <group key={s.edgeIndex}>
            {s.wallType !== 'none' && (
              <mesh
                position={[s.midX, topY + renderHeight / 2, -s.midY]}
                rotation={[0, s.angle, 0]}
                castShadow
                receiveShadow
                // Parapet walls are not selectable (WALL_SELECTION_ENABLED) but stay solid: a click on one is swallowed, not passed to what is behind it.
                onClick={(e) => {
                  if (spotHandlers) return spotHandlers.onClick(e);
                  if (!WALL_SELECTION_ENABLED) {
                    e.stopPropagation();
                    return;
                  }
                  if (!s.id || !onSelectWall) return;
                  e.stopPropagation();
                  onSelectWall(isSelected ? null : s.id);
                }}
                onPointerMove={spotHandlers?.onPointerMove}
                onPointerOut={spotHandlers?.onPointerOut}
              >
                <boxGeometry args={[s.length + s.thicknessM, renderHeight, s.thicknessM]} />
                <meshStandardMaterial
                  color={isSelected ? '#4dd0e1' : '#efece4'}
                  emissive={isSelected ? '#00acc1' : '#000000'}
                  emissiveIntensity={isSelected ? 0.4 : 0}
                  roughness={0.7}
                />
              </mesh>
            )}
            {showDimensions && (
              <Html position={[s.midX, topY + 0.05, -s.midY]} center>
                <div style={{ color: '#fff', background: 'rgba(0,0,0,0.6)', borderRadius: 3, padding: '1px 5px', fontSize: 11, fontWeight: 600, whiteSpace: 'nowrap', pointerEvents: 'none' }}>
                  {s.length.toFixed(2)} m
                </div>
              </Html>
            )}
          </group>
        );
      })}
    </>
  );
}

/** Runtime-generated solar-cell grid texture (dark cells on a navy panel with a light frame) — no image asset needed. */
let panelTextureCache: THREE.CanvasTexture | null = null;
function getPanelTexture(): THREE.CanvasTexture {
  if (panelTextureCache) return panelTextureCache;
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#0f2a52';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.strokeStyle = '#dfe6f0';
  ctx.lineWidth = 8;
  ctx.strokeRect(4, 4, canvas.width - 8, canvas.height - 8);
  ctx.strokeStyle = 'rgba(180, 200, 230, 0.55)';
  ctx.lineWidth = 2;
  const cols = 6, rows = 10;
  for (let c = 1; c < cols; c++) {
    const x = (canvas.width / cols) * c;
    ctx.beginPath();
    ctx.moveTo(x, 6);
    ctx.lineTo(x, canvas.height - 6);
    ctx.stroke();
  }
  for (let r = 1; r < rows; r++) {
    const y = (canvas.height / rows) * r;
    ctx.beginPath();
    ctx.moveTo(6, y);
    ctx.lineTo(canvas.width - 6, y);
    ctx.stroke();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.anisotropy = 4;
  panelTextureCache = texture;
  return texture;
}

/** Trunk + an irregular canopy (three overlapping low-poly blobs, not one perfect cone/sphere) so a tree obstacle reads as an actual tree. Trunk radius comes from `config.trunkDiameterM` when present, otherwise falls back to a fraction of the canopy radius. Local-origin geometry only — position/rotation/selection are the enclosing ObstacleGroup's job. */
function TreeMesh({ width, length, height, config }: { width: number; length: number; height: number; config?: TreeConfig | null }) {
  const canopyRadius = Math.max(0.4, (width + length) / 4);
  const trunkHeight = Math.max(0.3, height * 0.4);
  const canopyHeight = Math.max(0.5, height - trunkHeight);
  const canopyY = trunkHeight + canopyHeight * 0.5;
  const trunkRadius = config?.trunkDiameterM ? config.trunkDiameterM / 2 : canopyRadius * 0.13;
  // The canopy is stretched upward with the tree's height (an ellipsoid spanning exactly trunk-top -> tree-top), so a tall tree
  // never leaves a gap between its trunk and its crown; the trunk runs up to the canopy's centre, hidden inside it.
  const sy = Math.max(0.2, (canopyHeight / (2 * canopyRadius)) * 1.08);
  const trunkTop = canopyY;
  const blobs = [
    { dx: 0, dz: 0, r: canopyRadius, dy: 0 },
    { dx: canopyRadius * 0.45, dz: canopyRadius * 0.2, r: canopyRadius * 0.65, dy: canopyHeight * 0.12 },
    { dx: -canopyRadius * 0.4, dz: -canopyRadius * 0.3, r: canopyRadius * 0.6, dy: -canopyHeight * 0.08 },
  ];
  return (
    <>
      <mesh position={[0, trunkTop / 2, 0]} castShadow receiveShadow>
        <cylinderGeometry args={[trunkRadius * 0.8, trunkRadius, trunkTop, 8]} />
        <meshStandardMaterial color="#6b4a2f" roughness={0.9} />
      </mesh>
      {blobs.map((b, i) => (
        <mesh key={i} position={[b.dx, canopyY + b.dy, b.dz]} scale={[1, sy, 1]} castShadow receiveShadow>
          <icosahedronGeometry args={[b.r, 1]} />
          <meshStandardMaterial color="#3f7a3a" roughness={0.9} flatShading />
        </mesh>
      ))}
    </>
  );
}

/** Visual material look per water-tank material (spec §4: plastic dark/matte, steel metallic, fiberglass light satin, concrete rough grey). */
const TANK_MATERIAL_LOOK: Record<WaterTankConfig['material'], { color: string; roughness: number; metalness: number }> = {
  plastic_hdpe: { color: '#2b2f33', roughness: 0.55, metalness: 0.05 },
  stainless_steel: { color: '#c7ccd1', roughness: 0.25, metalness: 0.85 },
  fiberglass: { color: '#e8e2d0', roughness: 0.4, metalness: 0.05 },
  concrete_rcc: { color: '#9c9690', roughness: 0.95, metalness: 0 },
};

/**
 * Realistic Water Tank (Realistic 3D Obstacle System Phase 1 — reference
 * implementation for every later obstacle type). Branches on
 * `config.material`: plastic/steel/fiberglass render as a ribbed cylindrical
 * tank with a domed top and a lid/manhole; concrete/RCC renders as an actual
 * rectangular tank (walls + optional top slab + access opening) per spec
 * §4.4, since a real RCC tank is never cylindrical. Falls back to the
 * previous plain-cylinder look when no config is present (AI-detected or
 * pre-Phase-1 obstacles), so old data still renders.
 */
function WaterTankMesh({
  width,
  length,
  height,
  config,
}: {
  width: number;
  length: number;
  height: number;
  config?: WaterTankConfig | null;
}) {
  const material = config?.material ?? 'plastic_hdpe';
  const look = TANK_MATERIAL_LOOK[material];

  if (material === 'concrete_rcc') {
    const wallM = Math.max(0.05, (config?.wallThicknessMm ?? 150) / 1000);
    const roofType = config?.roofType ?? 'closed_slab';
    const slabM = Math.max(0.03, (config?.slabThicknessMm ?? 100) / 1000);
    const openingM = Math.max(0, (config?.accessOpeningMm ?? 0) / 1000);
    return (
      <>
        {/* Walls: an outer box + a slightly inset, darker "cavity" box let the wall thickness actually read visually instead of just being a solid block. */}
        <mesh position={[0, height / 2, 0]} castShadow receiveShadow>
          <boxGeometry args={[width, height, length]} />
          <meshStandardMaterial color={look.color} roughness={look.roughness} metalness={look.metalness} />
        </mesh>
        {roofType === 'open_top' && width > wallM * 2 && length > wallM * 2 && (
          <mesh position={[0, height - 0.01, 0]} castShadow={false} receiveShadow>
            <boxGeometry args={[Math.max(0.05, width - wallM * 2), 0.02, Math.max(0.05, length - wallM * 2)]} />
            <meshStandardMaterial color="#4a5a63" roughness={0.3} metalness={0} />
          </mesh>
        )}
        {roofType !== 'open_top' && (
          <mesh position={[0, height + slabM / 2, 0]} castShadow receiveShadow>
            <boxGeometry args={[width + wallM * 0.6, slabM, length + wallM * 0.6]} />
            <meshStandardMaterial color={look.color} roughness={look.roughness} metalness={0} />
          </mesh>
        )}
        {roofType === 'slab_with_opening' && openingM > 0 && (
          <mesh position={[0, height + slabM - 0.015, Math.max(0, length / 2 - openingM)]} castShadow={false} receiveShadow>
            <boxGeometry args={[openingM, 0.03, openingM]} />
            <meshStandardMaterial color="#1a1a1a" roughness={0.8} />
          </mesh>
        )}
      </>
    );
  }

  const radius = Math.max(0.2, Math.max(width, length) / 2);
  const lidRadius = Math.max(0.08, ((config?.lidDiameterMm ?? 400) / 1000 / 2));
  const ribCount = height > 0.6 ? 3 : 2;
  return (
    <>
      {/* Body */}
      <mesh position={[0, height / 2, 0]} castShadow receiveShadow>
        <cylinderGeometry args={[radius, radius * 0.985, height, 20]} />
        <meshStandardMaterial color={look.color} roughness={look.roughness} metalness={look.metalness} />
      </mesh>
      {/* Ribs — thin stiffening rings, common on rooftop plastic/fiberglass tanks. */}
      {material !== 'stainless_steel' &&
        Array.from({ length: ribCount }, (_, i) => {
          const y = (height * (i + 1)) / (ribCount + 1);
          return (
            <mesh key={i} position={[0, y, 0]} castShadow receiveShadow>
              <cylinderGeometry args={[radius * 1.015, radius * 1.015, Math.max(0.02, height * 0.03), 20]} />
              <meshStandardMaterial color={look.color} roughness={Math.min(1, look.roughness + 0.1)} metalness={look.metalness} />
            </mesh>
          );
        })}
      {/* Domed top — a scaled sphere segment gives a soft rounded crown instead of a flat disc. */}
      <mesh position={[0, height, 0]} scale={[1, 0.28, 1]} castShadow receiveShadow>
        <sphereGeometry args={[radius, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2]} />
        <meshStandardMaterial color={look.color} roughness={look.roughness} metalness={look.metalness} />
      </mesh>
      {/* Lid / manhole */}
      <mesh position={[0, height + radius * 0.28 + 0.03, 0]} castShadow receiveShadow>
        <cylinderGeometry args={[lidRadius, lidRadius, 0.06, 16]} />
        <meshStandardMaterial color={material === 'stainless_steel' ? '#9aa0a6' : '#1f2226'} roughness={0.5} metalness={material === 'stainless_steel' ? 0.7 : 0.1} />
      </mesh>
      {/* Base ring */}
      <mesh position={[0, 0.03, 0]} castShadow receiveShadow>
        <cylinderGeometry args={[radius * 1.03, radius * 1.03, 0.06, 20]} />
        <meshStandardMaterial color={material === 'stainless_steel' ? '#8a9096' : '#1f2226'} roughness={0.6} metalness={material === 'stainless_steel' ? 0.6 : 0.05} />
      </mesh>
    </>
  );
}

/** Tapered cylinder + a cap ring — Chimney / Vent. */
const CHIMNEY_MATERIAL_COLOR: Record<NonNullable<ChimneyConfig['material']>, string> = {
  rcc: '#8a8578',
  gi_metal: '#6b6b6b',
  stainless_steel: '#9aa0a6',
};

function ChimneyMesh({ width, length, height, config }: { width: number; length: number; height: number; config?: ChimneyConfig | null }) {
  const radius = Math.max(0.12, Math.min(width, length) / 2);
  const material = config?.material ?? 'gi_metal';
  const color = CHIMNEY_MATERIAL_COLOR[material];
  const metalness = material === 'stainless_steel' ? 0.7 : material === 'gi_metal' ? 0.3 : 0;
  return (
    <>
      <mesh position={[0, height / 2, 0]} castShadow receiveShadow>
        <cylinderGeometry args={[radius, radius * 1.15, height, 12]} />
        <meshStandardMaterial color={color} roughness={0.85} metalness={metalness} />
      </mesh>
      <mesh position={[0, height + 0.03, 0]} castShadow receiveShadow>
        <cylinderGeometry args={[radius * 1.2, radius * 1.2, 0.06, 12]} />
        <meshStandardMaterial color="#4a4a4a" roughness={0.7} />
      </mesh>
    </>
  );
}

/** Tank + tilted frame — Solar Water Heater. Evacuated Tube renders a row of glass tubes (spec §7); Flat Plate renders a single flat collector box instead, per spec's "Support: Flat Plate Collector / Evacuated Tube Collector". Tilt follows the configured `tiltDeg`, not a fixed constant. */
function SolarHeaterMesh({
  width,
  length,
  height,
  config,
}: {
  width: number;
  length: number;
  height: number;
  config?: SolarHeaterConfig | null;
}) {
  const tankRadius = Math.max(0.1, Math.min(length, 0.3) / 2);
  const tiltRad = ((config?.tiltDeg ?? 36) * Math.PI) / 180;
  const isFlatPlate = config?.collectorType === 'flat_plate';
  const tubeCount = 8;
  const tubeRadius = Math.max(0.018, width * 0.85 / tubeCount / 2.6);
  return (
    <>
      <mesh position={[0, height * 0.6, -length * 0.22]} rotation={[0, 0, Math.PI / 2]} castShadow receiveShadow>
        <cylinderGeometry args={[tankRadius, tankRadius, width * 0.8, 12]} />
        <meshStandardMaterial color="#b0bec5" metalness={0.4} roughness={0.4} />
      </mesh>
      <mesh position={[0, height * 0.18, length * 0.05]} rotation={[-tiltRad, 0, 0]} castShadow receiveShadow>
        <boxGeometry args={[width * 0.85, 0.04, length * 0.5]} />
        <meshStandardMaterial color="#37424d" roughness={0.6} metalness={0.2} />
      </mesh>
      {isFlatPlate ? (
        <mesh position={[0, height * 0.32, length * 0.15]} rotation={[Math.PI / 2 - tiltRad, 0, 0]} castShadow receiveShadow>
          <boxGeometry args={[width * 0.85, length * 0.55, 0.04]} />
          <meshStandardMaterial color="#17232e" metalness={0.4} roughness={0.3} />
        </mesh>
      ) : (
        Array.from({ length: tubeCount }, (_, i) => {
          const x = -width * 0.4 + (width * 0.8 * i) / (tubeCount - 1);
          return (
            <mesh key={i} position={[x, height * 0.32, length * 0.15]} rotation={[Math.PI / 2 - tiltRad, 0, 0]} castShadow receiveShadow>
              <cylinderGeometry args={[tubeRadius, tubeRadius, length * 0.55, 8]} />
              <meshStandardMaterial color="#17232e" metalness={0.5} roughness={0.2} />
            </mesh>
          );
        })
      )}
    </>
  );
}

const HVAC_EQUIPMENT_COLOR: Record<NonNullable<HvacConfig['equipmentType']>, string> = {
  split_ac_outdoor: '#7d8ca0',
  vrf: '#5c6b7a',
  package_unit: '#6b7d8f',
  custom: '#7d8ca0',
};

/** Two-tier box (condenser body + fan grille cap) with a fan ring and feet — HVAC / AC Outdoor Unit. VRF renders two fan rings (multi-fan module); Package Unit is proportioned taller/wider to read as a larger rooftop package unit. */
function HvacMesh({ width, length, height, config }: { width: number; length: number; height: number; config?: HvacConfig | null }) {
  const equipmentType = config?.equipmentType ?? 'split_ac_outdoor';
  const color = HVAC_EQUIPMENT_COLOR[equipmentType];
  const fanRadius = Math.min(width, height) * 0.28;
  const fanPositions: Array<[number, number]> = equipmentType === 'vrf' ? [[-width * 0.22, 0], [width * 0.22, 0]] : [[0, 0]];
  return (
    <>
      <mesh position={[0, height * 0.35, 0]} castShadow receiveShadow>
        <boxGeometry args={[width, height * 0.7, length]} />
        <meshStandardMaterial color={color} roughness={0.6} metalness={0.3} />
      </mesh>
      <mesh position={[0, height * 0.85, 0]} castShadow receiveShadow>
        <boxGeometry args={[width * 0.92, height * 0.3, length * 0.92]} />
        <meshStandardMaterial color="#5c6b7a" roughness={0.5} metalness={0.4} />
      </mesh>
      {fanPositions.map(([fx], i) => (
        <mesh key={i} position={[fx, height * 0.35, length / 2 + 0.005]} castShadow={false}>
          <torusGeometry args={[fanRadius * (equipmentType === 'vrf' ? 0.5 : 1), 0.015, 8, 20]} />
          <meshStandardMaterial color="#2e3742" metalness={0.3} roughness={0.5} />
        </mesh>
      ))}
      {[-1, 1].map((sx) =>
        [-1, 1].map((sz) => (
          <mesh key={`${sx}-${sz}`} position={[sx * width * 0.42, 0.03, sz * length * 0.42]} castShadow receiveShadow>
            <boxGeometry args={[0.06, 0.06, 0.06]} />
            <meshStandardMaterial color="#2e3742" roughness={0.6} />
          </mesh>
        ))
      )}
    </>
  );
}

const PARAPET_MATERIAL_COLOR: Record<NonNullable<ParapetConfig['material']>, { wall: string; cap: string }> = {
  rcc: { wall: '#a89f8f', cap: '#8f8676' },
  brick: { wall: '#9c5b45', cap: '#7d4736' },
  concrete: { wall: '#9c968c', cap: '#847e74' },
  custom: { wall: '#a89f8f', cap: '#8f8676' },
};

/** Straight wall block with a coping cap on top — Parapet Structure. Material-tinted per spec §8 ("affects clearance and shadow" — geometry itself is unaffected by material, only appearance). */
function ParapetStructureMesh({ width, length, height, config }: { width: number; length: number; height: number; config?: ParapetConfig | null }) {
  const look = PARAPET_MATERIAL_COLOR[config?.material ?? 'rcc'];
  return (
    <>
      <mesh position={[0, height / 2, 0]} castShadow receiveShadow>
        <boxGeometry args={[width, height, length]} />
        <meshStandardMaterial color={look.wall} roughness={0.9} />
      </mesh>
      <mesh position={[0, height + 0.02, 0]} castShadow receiveShadow>
        <boxGeometry args={[width * 1.06, 0.04, length * 1.15]} />
        <meshStandardMaterial color={look.cap} roughness={0.85} />
      </mesh>
    </>
  );
}

/** Metal cabinet with a visible door seam and a warning plaque — Electrical Equipment (ACDB/DCDB/inverter enclosure/meter box). `config` is accepted for future per-type visual variation; all equipment types currently share this enclosure look, matching spec §8's single "enclosure, mounting and service clearance" representation. */
function ElectricalEquipmentMesh({
  width,
  length,
  height,
}: {
  width: number;
  length: number;
  height: number;
  config?: ElectricalEquipmentConfig | null;
}) {
  return (
    <>
      <mesh position={[0, height / 2, 0]} castShadow receiveShadow>
        <boxGeometry args={[width, height, length]} />
        <meshStandardMaterial color="#dfa63c" roughness={0.5} metalness={0.4} />
      </mesh>
      <mesh position={[0, height / 2, length / 2 + 0.006]} castShadow={false}>
        <boxGeometry args={[width * 0.9, height * 0.85, 0.01]} />
        <meshStandardMaterial color="#c99329" roughness={0.4} metalness={0.5} />
      </mesh>
      <mesh position={[0, height * 0.65, length / 2 + 0.015]} rotation={[-Math.PI / 2, 0, 0]} castShadow={false}>
        <coneGeometry args={[Math.min(width, height) * 0.12, 0.01, 3]} />
        <meshStandardMaterial color="#f5c518" />
      </mesh>
    </>
  );
}

/** A grid of individual tilted panel tiles on simple legs (rows × columns from config), using the same procedural cell texture as new panels — Existing Solar Panels (already-installed, must behave as an obstacle to new auto-placement, per spec §8/§15 "individual panels, frames, mounting structure, spacing"). Falls back to a single 1×1 tile when no config is present. */
function ExistingSolarPanelsMesh({
  width,
  length,
  height,
  config,
}: {
  width: number;
  length: number;
  height: number;
  config?: ExistingPanelsConfig | null;
}) {
  const tiltRad = ((config?.tiltDeg ?? 15) * Math.PI) / 180;
  const legHeight = Math.max(0.15, height * 0.4);
  const rows = Math.max(1, config?.rows ?? 1);
  const columns = Math.max(1, config?.columns ?? 1);
  const gap = 0.03;
  const tileWidth = (width - gap * (columns - 1)) / columns;
  const tileLength = (length - gap * (rows - 1)) / rows;
  return (
    <>
      {[-1, 1].map((side) => (
        <mesh key={side} position={[side * width * 0.4, legHeight / 2, -length * 0.3]} castShadow receiveShadow>
          <boxGeometry args={[0.04, legHeight, 0.04]} />
          <meshStandardMaterial color="#6b7280" roughness={0.6} />
        </mesh>
      ))}
      <group position={[0, legHeight + (length * 0.4 * Math.sin(tiltRad)) / 2, length * 0.05]} rotation={[-tiltRad, 0, 0]}>
        {Array.from({ length: rows * columns }, (_, i) => {
          const r = Math.floor(i / columns);
          const c = i % columns;
          const x = -width / 2 + tileWidth / 2 + c * (tileWidth + gap);
          const z = -length / 2 + tileLength / 2 + r * (tileLength + gap);
          return (
            <mesh key={i} position={[x, 0, z]} castShadow receiveShadow>
              <boxGeometry args={[tileWidth, 0.03, tileLength]} />
              <meshStandardMaterial map={getPanelTexture()} roughness={0.5} metalness={0.15} />
            </mesh>
          );
        })}
      </group>
    </>
  );
}

const OTHER_MATERIAL_LOOK: Record<NonNullable<OtherObstacleConfig['material']>, { color: string; roughness: number; metalness: number }> = {
  concrete: { color: '#9c968c', roughness: 0.9, metalness: 0 },
  metal: { color: '#8a929c', roughness: 0.4, metalness: 0.6 },
  plastic: { color: '#3a5a78', roughness: 0.5, metalness: 0.05 },
  glass: { color: '#a8c4d4', roughness: 0.1, metalness: 0.1 },
  other: { color: '#9c8f7a', roughness: 0.7, metalness: 0.1 },
};

/** Parametric/custom obstacle — Box or Cylinder per configured shape (spec §15's "Other" support), material-tinted. Polygon/Custom shapes fall back to the box (their true footprint is handled at the geometry/placement level via a traced polygon, not by this mesh — see ObstaclePolygonMesh). */
function GenericObstacleBox({
  width,
  length,
  height,
  color,
  config,
}: {
  width: number;
  length: number;
  height: number;
  color: string;
  config?: OtherObstacleConfig | null;
}) {
  const look = config?.material ? OTHER_MATERIAL_LOOK[config.material] : null;
  const finalColor = look?.color ?? color;
  if (config?.shape === 'cylinder') {
    const radius = Math.max(0.1, Math.min(width, length) / 2);
    return (
      <mesh position={[0, height / 2, 0]} castShadow receiveShadow>
        <cylinderGeometry args={[radius, radius, height, 16]} />
        <meshStandardMaterial color={finalColor} roughness={look?.roughness ?? 0.7} metalness={look?.metalness ?? 0.1} />
      </mesh>
    );
  }
  return (
    <mesh position={[0, height / 2, 0]} castShadow receiveShadow>
      <boxGeometry args={[width, height, length]} />
      <meshStandardMaterial color={finalColor} roughness={look?.roughness} metalness={look?.metalness} />
    </mesh>
  );
}

/** Translucent red footprint, inflated by clearance_m on every side — the exclusion zone panels can't be placed inside, made visible instead of only enforced invisibly by the auto-place solver. */
function ClearanceZoneOutline({ width, length, clearanceM }: { width: number; length: number; clearanceM: number }) {
  if (clearanceM <= 0) return null;
  return (
    <mesh position={[0, 0.03, 0]} rotation={[-Math.PI / 2, 0, 0]}>
      <planeGeometry args={[width + clearanceM * 2, length + clearanceM * 2]} />
      <meshBasicMaterial color="#ff5252" transparent opacity={0.2} depthWrite={false} side={THREE.DoubleSide} />
    </mesh>
  );
}

/** Whichever metric this analysis mode actually populated — instant/day/annual cells only fill one of these. */
function irradianceCellValue(cell: IrradianceCell): number {
  return cell.irradianceWm2 ?? cell.dayIrradiationKwhM2 ?? cell.annualIrradiationKwhM2 ?? 0;
}

/**
 * Solar Irradiance & Roof Heat-Map: paints a continuous gradient from the
 * sparse grid of IrradianceAnalysis cells via inverse-distance-weighted
 * interpolation onto a canvas, then floats that canvas as a texture just
 * above the roof surface — the same "translucent plane above the roof"
 * idiom as ClearanceZoneOutline and the same canvas-texture mechanism as
 * getPanelTexture, but built fresh per analysis (not a module-level
 * singleton, since the painted values change with every new analysis).
 *
 * The mesh's own geometry (not PlaneGeometry's default centered-at-origin
 * quad) is built directly from the roof's bounding-box corners in absolute
 * roof-local meters — same trick RoofMesh's Shape uses — so this mesh needs
 * no position offset beyond the vertical yOffset, and lines up with the
 * roof polygon exactly without any extra coordinate bookkeeping.
 */
function IrradianceHeatMapMesh({
  opacity = 0.72,
  points,
  cells,
  gridSizeM,
  min,
  max,
  yOffset,
  palette = 'irradiance',
}: {
  opacity?: number;
  /** 'irradiance' = smooth heat map; 'access' = per-grid-cell solar-access map (proposal PDF). */
  palette?: 'irradiance' | 'access';
  points: Point2D[];
  cells: IrradianceCell[];
  gridSizeM: number;
  min: number;
  max: number;
  yOffset: number;
}) {
  const bbox = useMemo(() => {
    const xs = points.map((p) => p.x), ys = points.map((p) => p.y);
    return { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
  }, [points]);

  const geometry = useMemo(() => {
    const { minX, maxX, minY, maxY } = bbox;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array([minX, minY, 0, maxX, minY, 0, maxX, maxY, 0, minX, maxY, 0]), 3)
    );
    geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2));
    geo.setIndex([0, 1, 2, 0, 2, 3]);
    geo.computeVertexNormals();
    return geo;
  }, [bbox]);

  const texture = useMemo(() => {
    // Pixel painting + polygon clipping live in the shared helper so the 2D
    // map overlay and this 3D CanvasTexture paint identical pixels for the
    // same cells (and the Current Time arc / shadow-loss colouring is in one place).
    const result = buildIrradianceCanvas({ polygonLocal: points, cells, gridSizeM, min, max, palette });
    if (!result) return null;
    const tex = new THREE.CanvasTexture(result.canvas);
    tex.needsUpdate = true;
    return tex;
  }, [cells, gridSizeM, min, max, points, palette]);

  if (cells.length === 0 || !texture) return null;

  return (
    // raycast={() => null}: the heat map is a visual layer only — it must never be a pointer/selection target, so obstacles, panels and the roof stay fully editable underneath it.
    <mesh geometry={geometry} position={[0, yOffset, 0]} rotation={[-Math.PI / 2, 0, 0]} userData={{ objectKind: 'heatmap' }} raycast={() => null} renderOrder={1}>
      <meshBasicMaterial map={texture} transparent opacity={opacity} depthWrite={false} side={THREE.DoubleSide} />
    </mesh>
  );
}

// OBSTACLE_COLORS moved to ../obstacleColors.ts (react-refresh/only-export-components — a component file may only export components) — imported at the top of this file.

/** One flight of solid, stacked-block "steps" (a chunky low-poly approximation of real treads, not individual thin slabs — same lightweight style the original single-flight staircase used) climbing from `baseHeight` (farthest step) up to `climbHeight` (nearest step). `axis`/`sign` pick which building wall the flight runs away from; `perpOffset` shifts the whole flight sideways, used to keep an L/U-type's second flight clear of the first. */
function renderStairFlight({
  numSteps,
  treadDepth,
  stairWidth,
  baseHeight,
  climbHeight,
  axis,
  sign,
  alongStart,
  perpOffset,
  keyPrefix,
  nearIsTall = true,
}: {
  numSteps: number;
  treadDepth: number;
  stairWidth: number;
  baseHeight: number;
  climbHeight: number;
  axis: 'x' | 'z';
  sign: 1 | -1;
  alongStart: number;
  perpOffset: number;
  keyPrefix: string;
  /** true (default, matches the original single-flight look): the block nearest `alongStart` is tallest (climbHeight), shrinking toward baseHeight away from it. false: the near end is shortest (baseHeight), growing toward climbHeight away from it — used for a landing-bound flight so its far end visually meets the landing platform's height instead of dropping back to the ground right next to it. */
  nearIsTall?: boolean;
}) {
  return Array.from({ length: numSteps }, (_, i) => {
    const t = nearIsTall ? (numSteps - i) / numSteps : (i + 1) / numSteps;
    const stepH = baseHeight + (climbHeight - baseHeight) * t;
    const along = alongStart + sign * treadDepth * (i + 0.5);
    const pos: [number, number, number] = axis === 'z' ? [perpOffset, stepH / 2, along] : [along, stepH / 2, perpOffset];
    const size: [number, number, number] = axis === 'z' ? [stairWidth, stepH, treadDepth] : [treadDepth, stepH, stairWidth];
    return (
      <mesh key={`${keyPrefix}-${i}`} position={pos} castShadow receiveShadow>
        <boxGeometry args={size} />
        <meshStandardMaterial color="#9c9284" roughness={0.9} />
      </mesh>
    );
  });
}

/** Two tilted slabs meeting at a center ridge — a simple gable/sloped roof, used instead of the flat slab when the staircase/mumty roof is configured as "Sloped". Ridge always runs along the building's `length` axis; low-poly, no attempt at hip/valley detail. */
function SlopedStaircaseRoof({ width, length, baseY, color }: { width: number; length: number; baseY: number; color: string }) {
  const slopeAngle = Math.PI / 7;
  const halfSpan = width / 2;
  const slopeLen = halfSpan / Math.cos(slopeAngle) + 0.05;
  const thickness = 0.06;
  return (
    <group position={[0, baseY, 0]}>
      {[-1, 1].map((s) => (
        <mesh
          key={s}
          position={[(s * halfSpan) / 2, (halfSpan / 2) * Math.tan(slopeAngle), 0]}
          rotation={[0, 0, -s * slopeAngle]}
          castShadow
          receiveShadow
        >
          <boxGeometry args={[slopeLen, thickness, length * 1.05]} />
          <meshStandardMaterial color={color} roughness={0.8} />
        </mesh>
      ))}
    </group>
  );
}

/**
 * Walls + roof + a door + a real staircase run outside it — Staircase /
 * Mumty, per spec §5. Driven by `config` (Realistic 3D Obstacle System Phase
 * 2): construction material tints the walls, roof type picks flat-slab vs
 * sloped, the door can sit on any of the 4 walls (stairs then run away from
 * that wall), and Straight/L-Type/U-Type each get a genuinely different run
 * — L/U add a landing plus a second flight, not just a relabeled straight
 * run. Falls back to sensible defaults (front door, straight run, flat RCC
 * slab, 4 steps) when no config is present, so old data still renders.
 */
function StaircaseMesh({ width, length, height, config }: { width: number; length: number; height: number; config?: StaircaseConfig | null }) {
  const construction = config?.construction ?? 'rcc';
  const roofType = config?.roofType ?? 'flat_slab';
  const doorPosition = config?.doorPosition ?? 'front';
  const stairType = config?.stairType ?? 'straight';
  const wallColor = construction === 'brick' ? '#8a4a3a' : construction === 'other' ? '#9c958a' : '#c9c2b4';
  const roofColor = construction === 'brick' ? '#a35d4a' : '#b7b0a2';
  const roofSlabH = 0.12;

  const doorWidthM = Math.min(config?.doorWidthM ?? Math.min(width * 0.4, 0.9), Math.max(0.3, Math.min(width, length) * 0.8));
  const doorHeightM = Math.min(config?.doorHeightM ?? Math.min(height * 0.75, 2.1), height);
  const numberOfSteps = Math.max(2, Math.min(16, config?.numberOfSteps ?? 4));
  const stairWidthM = Math.min(config?.stairWidthM ?? doorWidthM * 1.3, Math.max(width, length) * 1.5);
  const treadM = Math.max(0.15, (config?.treadMm ?? 280) / 1000);

  // Which wall the door (and the stair run) is on.
  const axis: 'x' | 'z' = doorPosition === 'left' || doorPosition === 'right' ? 'x' : 'z';
  const sign: 1 | -1 = doorPosition === 'right' || doorPosition === 'back' ? 1 : -1;
  const wallHalf = axis === 'z' ? length / 2 : width / 2;

  const doorPos: [number, number, number] = axis === 'z' ? [0, doorHeightM / 2, sign * (wallHalf + 0.01)] : [sign * (wallHalf + 0.01), doorHeightM / 2, 0];
  const doorSize: [number, number, number] = axis === 'z' ? [doorWidthM, doorHeightM, 0.03] : [0.03, doorHeightM, doorWidthM];

  const stairRun = Math.min(axis === 'z' ? length * 0.5 : width * 0.5, treadM * numberOfSteps);
  const treadDepth = stairRun / numberOfSteps;

  let stairElements: React.ReactNode;
  if (stairType === 'straight') {
    stairElements = renderStairFlight({
      numSteps: numberOfSteps,
      treadDepth,
      stairWidth: stairWidthM,
      baseHeight: 0,
      climbHeight: height,
      axis,
      sign,
      alongStart: sign * wallHalf,
      perpOffset: 0,
      keyPrefix: 'straight',
    });
  } else {
    // L/U-Type: a shorter first flight up to a mid-height landing, then a second flight (turned 90° for L, doubled back for U) finishing the climb.
    const steps1 = Math.max(1, Math.ceil(numberOfSteps / 2));
    const steps2 = Math.max(1, numberOfSteps - steps1);
    const landingSize = Math.max(stairWidthM, treadDepth * 1.4);
    const flight1End = sign * (wallHalf + treadDepth * steps1);
    const flight1 = renderStairFlight({
      numSteps: steps1,
      treadDepth,
      stairWidth: stairWidthM,
      baseHeight: 0,
      climbHeight: height / 2,
      axis,
      sign,
      alongStart: sign * wallHalf,
      perpOffset: 0,
      keyPrefix: 'f1',
      nearIsTall: false,
    });
    const landingPos: [number, number, number] = axis === 'z' ? [0, height / 2, flight1End] : [flight1End, height / 2, 0];
    const landingSizeArr: [number, number, number] = [landingSize, 0.06, landingSize];
    const landing = (
      <mesh position={landingPos} castShadow receiveShadow>
        <boxGeometry args={landingSizeArr} />
        <meshStandardMaterial color={roofColor} roughness={0.85} />
      </mesh>
    );
    const flight2 =
      stairType === 'l_type'
        ? renderStairFlight({
            numSteps: steps2,
            treadDepth,
            stairWidth: stairWidthM,
            baseHeight: height / 2,
            climbHeight: height,
            axis: axis === 'z' ? 'x' : 'z',
            sign: 1,
            alongStart: landingSize / 2,
            perpOffset: flight1End,
            keyPrefix: 'f2',
            nearIsTall: false,
          })
        : renderStairFlight({
            numSteps: steps2,
            treadDepth,
            stairWidth: stairWidthM,
            baseHeight: height / 2,
            climbHeight: height,
            axis,
            sign: (-sign) as 1 | -1,
            alongStart: flight1End,
            perpOffset: sign * stairWidthM,
            keyPrefix: 'f2',
            nearIsTall: false,
          });
    stairElements = (
      <>
        {flight1}
        {landing}
        {flight2}
      </>
    );
  }

  return (
    <>
      <mesh position={[0, height / 2, 0]} castShadow receiveShadow>
        <boxGeometry args={[width, height, length]} />
        <meshStandardMaterial color={wallColor} roughness={construction === 'brick' ? 0.95 : 0.9} />
      </mesh>
      {roofType === 'sloped' ? (
        <SlopedStaircaseRoof width={width} length={length} baseY={height} color={roofColor} />
      ) : (
        <mesh position={[0, height + roofSlabH / 2, 0]} castShadow receiveShadow>
          <boxGeometry args={[width * 1.04, roofSlabH, length * 1.04]} />
          <meshStandardMaterial color={roofColor} roughness={0.85} />
        </mesh>
      )}
      <mesh position={doorPos} castShadow={false} receiveShadow>
        <boxGeometry args={doorSize} />
        <meshStandardMaterial color="#3a3530" roughness={0.7} />
      </mesh>
      {stairElements}
    </>
  );
}

/** Simple box building with a door and a roof-top exhaust cowl — Lift Room (lift machine room). Wall color tints per configured construction (RCC/Brick), same idiom as Staircase/Mumty. */
function LiftRoomMesh({ width, length, height, config }: { width: number; length: number; height: number; config?: LiftRoomConfig | null }) {
  const doorW = Math.min(config?.doorWidthM ?? Math.min(width * 0.4, 1.0), width * 0.8);
  const doorH = Math.min(config?.doorHeightM ?? Math.min(height * 0.8, 2.2), height);
  const wallColor = config?.construction === 'brick' ? '#8a4a3a' : '#b9b3a6';
  return (
    <>
      <mesh position={[0, height / 2, 0]} castShadow receiveShadow>
        <boxGeometry args={[width, height, length]} />
        <meshStandardMaterial color={wallColor} roughness={config?.construction === 'brick' ? 0.95 : 0.85} />
      </mesh>
      <mesh position={[0, height + 0.06, 0]} castShadow receiveShadow>
        <boxGeometry args={[width * 1.03, 0.12, length * 1.03]} />
        <meshStandardMaterial color="#a29c8f" roughness={0.85} />
      </mesh>
      <mesh position={[0, doorH / 2, -length / 2 - 0.01]} castShadow={false} receiveShadow>
        <boxGeometry args={[doorW, doorH, 0.03]} />
        <meshStandardMaterial color="#454138" roughness={0.6} metalness={0.2} />
      </mesh>
      <mesh position={[width * 0.3, height + 0.12 + 0.1, length * 0.3]} castShadow receiveShadow>
        <cylinderGeometry args={[0.08, 0.08, 0.2, 10]} />
        <meshStandardMaterial color="#5c6b7a" roughness={0.6} metalness={0.3} />
      </mesh>
    </>
  );
}

/**
 * Walkway / maintenance-access path (PDF §14): treated as a design
 * constraint through the same obstacle + clearance-zone machinery every
 * other obstacle already uses (see ClearanceZoneOutline / auto-place's
 * obstacleFootprintPolygon) — a walkway just needs to look like a flat path
 * instead of a 3D block, so it renders as a thin pavement slab regardless of
 * the obstacle's stored `height`. Rail posts + a top handrail along both
 * long edges render only when `config.hasRailing` is set (spec §9's
 * "Optional edge/railing"), so it reads as an actual access path, not just
 * a colored strip, without implying a railing that wasn't configured.
 */
const WALKWAY_SURFACE_COLOR: Record<NonNullable<WalkwayConfig['surface']>, string> = {
  rcc: '#b7b0a2',
  gi_chequered_plate: '#8a929c',
  custom: '#d9c46a',
};

function WalkwayMesh({ width, length, config }: { width: number; length: number; config?: WalkwayConfig | null }) {
  const THICKNESS = 0.03;
  const railHeight = 0.9;
  const postSpacing = 0.8;
  const postCount = Math.max(2, Math.floor(length / postSpacing) + 1);
  const railColor = '#8a8f98';
  const surfaceColor = WALKWAY_SURFACE_COLOR[config?.surface ?? 'rcc'];
  const metalness = config?.surface === 'gi_chequered_plate' ? 0.5 : 0;
  return (
    <>
      <mesh position={[0, THICKNESS / 2, 0]} castShadow={false} receiveShadow>
        <boxGeometry args={[width, THICKNESS, length]} />
        <meshStandardMaterial color={surfaceColor} roughness={0.8} metalness={metalness} />
      </mesh>
      {config?.hasRailing && (
        <>
          {[-1, 1].map((side) =>
            Array.from({ length: postCount }, (_, i) => {
              const z = -length / 2 + (length * i) / (postCount - 1 || 1);
              return (
                <mesh key={`${side}-${i}`} position={[side * width * 0.48, railHeight / 2, z]} castShadow receiveShadow>
                  <cylinderGeometry args={[0.015, 0.015, railHeight, 6]} />
                  <meshStandardMaterial color={railColor} metalness={0.5} roughness={0.5} />
                </mesh>
              );
            })
          )}
          {[-1, 1].map((side) => (
            <mesh key={side} position={[side * width * 0.48, railHeight, 0]} rotation={[0, 0, Math.PI / 2]} castShadow receiveShadow>
              <cylinderGeometry args={[0.015, 0.015, length, 6]} />
              <meshStandardMaterial color={railColor} metalness={0.5} roughness={0.5} />
            </mesh>
          ))}
        </>
      )}
    </>
  );
}

/**
 * Extruded footprint for a traced (multi-point) obstacle boundary — the
 * actual shape clicked on the map, not a bounding rectangle. Reuses the
 * same Shape+ExtrudeGeometry approach as RoofMesh, and the same absolute
 * roof-local-meter point convention (no separate x/z offset prop — the
 * points themselves already encode where it is, exactly like RoofMesh).
 * Water Tank never reaches this: it always keeps a single-point anchor +
 * its own realistic material-driven generator (see handleSaveObstacle),
 * since a freehand trace doesn't correspond to any of its shapes.
 */
function ObstaclePolygonMesh({
  pointsLocal,
  heightM,
  color,
  selected,
  onSelect,
  onDragStart,
  onRotateStart,
  rotationDeg = 0,
  onHeightStart,
}: {
  pointsLocal: Point2D[];
  heightM: number;
  color: string;
  selected: boolean;
  onSelect: (additive: boolean) => void;
  onDragStart?: () => void;
  /** Pressing the rotate handle of the (single) selected outline obstacle. */
  onRotateStart?: () => void;
  /** Current angle, only used to place the handle knob (the outline's points are already rotated). */
  rotationDeg?: number;
  /** Pressing the height handle on top of the selected outline obstacle. */
  onHeightStart?: () => void;
}) {
  const geometry = useMemo(() => {
    const shape = new THREE.Shape(pointsLocal.map((p) => new THREE.Vector2(p.x, p.y)));
    return new THREE.ExtrudeGeometry(shape, { depth: Math.max(0.15, heightM), bevelEnabled: false });
  }, [pointsLocal, heightM]);

  return (
    <group position={[0, 0.12, 0]}>
      <mesh
        geometry={geometry}
        rotation={[-Math.PI / 2, 0, 0]}
        castShadow
        receiveShadow
        userData={{ objectKind: 'obstacle' }}
        onPointerDown={(e) => {
          e.stopPropagation();
          const additive = e.nativeEvent.ctrlKey || e.nativeEvent.metaKey || e.nativeEvent.shiftKey;
          onSelect(additive);
          if (!additive) onDragStart?.();
        }}
      >
        <meshStandardMaterial color={color} roughness={0.75} />
      </mesh>
      {selected && (
        <lineSegments rotation={[-Math.PI / 2, 0, 0]}>
          <edgesGeometry args={[geometry]} />
          <lineBasicMaterial color="#ffeb3b" />
        </lineSegments>
      )}
      {selected && onHeightStart && (() => {
        const c = outlineCenter(pointsLocal);
        const r = 0.1;
        return (
          <group position={[c.x, Math.max(0.15, heightM) + 0.1, -c.y]} renderOrder={10}>
            <mesh>
              <sphereGeometry args={[r, 12, 12]} />
              <meshBasicMaterial color="#29b6f6" depthTest={false} transparent />
            </mesh>
            <mesh
              visible={false}
              onPointerDown={(e) => {
                e.stopPropagation();
                onHeightStart();
              }}
              onPointerOver={() => (document.body.style.cursor = 'ns-resize')}
              onPointerOut={() => (document.body.style.cursor = '')}
            >
              <sphereGeometry args={[r * 3, 8, 8]} />
            </mesh>
          </group>
        );
      })()}
      {selected && onRotateStart && (() => {
        const c = outlineCenter(pointsLocal);
        const radius = Math.max(...pointsLocal.map((p) => Math.hypot(p.x - c.x, p.y - c.y))) + 0.9;
        // Same frame as ObstacleGroup: the knob is on the outline's current front, which is local +Z of a group rotated by rotationDeg.
        return (
          <group position={[c.x, 0, -c.y]} rotation={[0, (rotationDeg * Math.PI) / 180, 0]}>
            <RotateHandle radius={radius} onStart={onRotateStart} />
          </group>
        );
      })()}
    </group>
  );
}

/**
 * Design Studio V2 Phase 2: every obstacle's select/rotate/clearance-zone
 * wrapper. Position + rotation live on the enclosing group so the type-
 * specific mesh underneath (TreeMesh, WaterTankMesh, ...) only ever
 * describes its own local-origin geometry. An invisible full-footprint box
 * catches clicks so a click lands regardless of the inner mesh's actual
 * shape (a cylinder is narrower than its box footprint, etc).
 */
function ObstacleGroup({
  type,
  x,
  z,
  width,
  length,
  height,
  rotationDeg,
  clearanceM,
  surfaceLiftM = 0,
  config,
  selected,
  onSelect,
  onDragStart,
  onResizeStart,
  onRotateStart,
}: {
  type: string;
  x: number;
  z: number;
  width: number;
  length: number;
  height: number;
  rotationDeg: number;
  clearanceM: number;
  /** Extra height for a thin flat object (a walkway) so it lies ON the roof surface instead of inside the slab (the group origin sits 0.12 m up; a flat roof's deck top is at its thickness). */
  surfaceLiftM?: number;
  config?: Record<string, any> | null;
  selected: boolean;
  /** `additive` reports whether ctrl/cmd/shift was held, same idiom as PanelMesh's onSelect. */
  onSelect: (additive: boolean) => void;
  /** Free-hand move: pressing down (without a modifier key) selects AND arms a drag — the parent tracks the actual drag via the roof's pointer-move stream, this just reports "the gesture started on this obstacle". */
  onDragStart?: () => void;
  /** Pressing one of the selected obstacle's resize handles. Omit (read-only views) to hide the handles. */
  onResizeStart?: (axis: 'size' | 'height') => void;
  /** Pressing the rotate handle of the (single) selected obstacle. Omit to hide the handle. */
  onRotateStart?: () => void;
}) {
  // Small visible dot; the (invisible) hit sphere around it is 3x larger so it stays easy to grab.
  const handleR = Math.min(0.1, Math.max(0.04, Math.max(width, length) * 0.02));
  const inner = (() => {
    switch (type) {
      case 'tree':
        return <TreeMesh width={width} length={length} height={height} config={config as TreeConfig | null | undefined} />;
      case 'water_tank':
        return <WaterTankMesh width={width} length={length} height={height} config={config as WaterTankConfig | null | undefined} />;
      case 'chimney':
        return <ChimneyMesh width={width} length={length} height={height} config={config as ChimneyConfig | null | undefined} />;
      case 'solar_heater':
        return <SolarHeaterMesh width={width} length={length} height={height} config={config as SolarHeaterConfig | null | undefined} />;
      case 'hvac':
        return <HvacMesh width={width} length={length} height={height} config={config as HvacConfig | null | undefined} />;
      case 'walkway':
        return <WalkwayMesh width={width} length={length} config={config as WalkwayConfig | null | undefined} />;
      case 'staircase':
        return <StaircaseMesh width={width} length={length} height={height} config={config as StaircaseConfig | null | undefined} />;
      case 'lift_room':
        return <LiftRoomMesh width={width} length={length} height={height} config={config as LiftRoomConfig | null | undefined} />;
      case 'parapet_structure':
        return <ParapetStructureMesh width={width} length={length} height={height} config={config as ParapetConfig | null | undefined} />;
      case 'electrical_equipment':
        return (
          <ElectricalEquipmentMesh width={width} length={length} height={height} config={config as ElectricalEquipmentConfig | null | undefined} />
        );
      case 'existing_solar_panels':
        return (
          <ExistingSolarPanelsMesh width={width} length={length} height={height} config={config as ExistingPanelsConfig | null | undefined} />
        );
      case 'other':
        return (
          <GenericObstacleBox
            width={width}
            length={length}
            height={height}
            color={OBSTACLE_COLORS.other}
            config={config as OtherObstacleConfig | null | undefined}
          />
        );
      default:
        return <GenericObstacleBox width={width} length={length} height={height} color={OBSTACLE_COLORS[type] || OBSTACLE_COLORS.other} />;
    }
  })();

  return (
    <group position={[x, 0.12, z]} rotation={[0, (rotationDeg * Math.PI) / 180, 0]}>
      <mesh
        visible={false}
        onPointerDown={(e) => {
          e.stopPropagation();
          const additive = e.nativeEvent.ctrlKey || e.nativeEvent.metaKey || e.nativeEvent.shiftKey;
          onSelect(additive);
          // A modifier key means "add to selection", not "start moving it" — dragging only arms on a plain press.
          if (!additive) onDragStart?.();
        }}
      >
        <boxGeometry args={[width, Math.max(height, 0.3), length]} />
      </mesh>
      {/* Walkway is explicitly "visible" (not dimmed) in X-Ray per spec — everything else is a physical obstacle at the standard obstacle opacity. */}
      <group userData={{ objectKind: type === 'walkway' ? 'default' : 'obstacle' }} position={[0, type === 'walkway' ? surfaceLiftM : 0, 0]}>{inner}</group>
      {selected && <ClearanceZoneOutline width={width} length={length} clearanceM={clearanceM} />}
      {selected && (
        <lineSegments position={[0, height / 2, 0]}>
          <edgesGeometry args={[new THREE.BoxGeometry(width, height, length)]} />
          <lineBasicMaterial color="#ffeb3b" />
        </lineSegments>
      )}
      {selected && onResizeStart && (
        <>
          {([
            // Footprint corner: drag to set width and length (symmetric about the centre).
            ['size', [width / 2, 0.05, length / 2]],
            // Top: drag up/down to set the height.
            ['height', [0, height + 0.1, 0]],
          ] as Array<['size' | 'height', [number, number, number]]>).map(([axis, pos]) => (
            <group key={axis} position={pos} renderOrder={10}>
              <mesh>
                <sphereGeometry args={[handleR, 12, 12]} />
                <meshBasicMaterial color={axis === 'height' ? '#29b6f6' : '#ff9800'} depthTest={false} transparent />
              </mesh>
              <mesh
                visible={false}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  onResizeStart(axis);
                }}
                onPointerOver={() => (document.body.style.cursor = axis === 'height' ? 'ns-resize' : 'nesw-resize')}
                onPointerOut={() => (document.body.style.cursor = '')}
              >
                <sphereGeometry args={[handleR * 3, 8, 8]} />
              </mesh>
            </group>
          ))}
        </>
      )}
      {selected && onRotateStart && <RotateHandle radius={Math.max(width, length) / 2 + 0.9} onStart={onRotateStart} />}
    </group>
  );
}

/**
 * Mouse rotation handle for the selected obstacle: a ring around it with a knob on the front side. Grab the knob and
 * swing it around the obstacle (hold Shift to snap to 15°). It sits in the obstacle's own frame (the parent group is
 * already rotated), so the knob always marks the obstacle's current front.
 */
function RotateHandle({ radius, onStart }: { radius: number; onStart: () => void }) {
  return (
    <group renderOrder={10}>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.05, 0]}>
        <ringGeometry args={[radius - 0.025, radius + 0.025, 64]} />
        <meshBasicMaterial color="#ffeb3b" transparent opacity={0.45} depthTest={false} side={THREE.DoubleSide} />
      </mesh>
      <group position={[0, 0.25, radius]}>
        <mesh>
          <sphereGeometry args={[0.16, 14, 14]} />
          <meshBasicMaterial color="#ffeb3b" depthTest={false} />
        </mesh>
        <mesh
          visible={false}
          onPointerDown={(e) => {
            e.stopPropagation();
            onStart();
          }}
          onPointerOver={() => (document.body.style.cursor = 'grab')}
          onPointerOut={() => (document.body.style.cursor = '')}
        >
          <sphereGeometry args={[0.5, 8, 8]} />
        </mesh>
      </group>
    </group>
  );
}

/** Live outline of the obstacle being drawn: corner dots (first one larger/yellow = click it to close), the edges so far with a rubber-band to the cursor, and a translucent fill once there are 3+ corners. */
function ObstacleDraft({ points, hover, lift = 0, dotScale = 1, open = false }: { points: Array<{ x: number; y: number }>; hover: { x: number; y: number } | null; lift?: number; dotScale?: number; open?: boolean }) {
  const fill = useMemo(() => (!open && points.length >= 3 ? new THREE.ShapeGeometry(new THREE.Shape(points.map((p) => new THREE.Vector2(p.x, p.y)))) : null), [points]);
  const path: Array<[number, number, number]> = points.map((p) => [p.x, 0.26 + lift, -p.y]);
  if (hover && points.length > 0) path.push([hover.x, 0.26 + lift, -hover.y]);
  if (!open && points.length >= 3) path.push([points[0].x, 0.26 + lift, -points[0].y]);
  return (
    <group userData={{ objectKind: 'default' }}>
      {fill && (
        <mesh geometry={fill} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.22 + lift, 0]} raycast={() => null}>
          <meshBasicMaterial color="#00e5ff" transparent opacity={0.28} depthWrite={false} side={THREE.DoubleSide} />
        </mesh>
      )}
      {path.length >= 2 && <Line points={path} color="#00e5ff" lineWidth={2.5} />}
      {points.map((p, i) => (
        <mesh key={i} position={[p.x, 0.28 + lift, -p.y]} raycast={() => null}>
          <sphereGeometry args={[(i === 0 && !open ? 0.2 : 0.12) * dotScale, 12, 12]} />
          <meshBasicMaterial color={i === 0 && !open ? '#ffeb3b' : '#00e5ff'} depthTest={false} />
        </mesh>
      ))}
    </group>
  );
}

/**
 * Inset front access panel with a slightly darker frame behind it — the
 * "door" a real inverter's front face reads as, built from two flat boxes
 * (a dark frame box + a lighter panel box proud of it) rather than a single
 * flat decal, so it catches light as a real recessed/raised surface would.
 */
function InverterFrontDoor({ widthM, heightM, depthM }: { widthM: number; heightM: number; depthM: number }) {
  const doorW = widthM * 0.82;
  const doorH = heightM * 0.6;
  const doorY = heightM * 0.56;
  const frontZ = depthM / 2;
  return (
    <group>
      <mesh position={[0, doorY, frontZ + 0.003]}>
        <boxGeometry args={[doorW + 0.012, doorH + 0.012, 0.006]} />
        <meshStandardMaterial color="#1b2327" roughness={0.65} />
      </mesh>
      <mesh position={[0, doorY, frontZ + 0.009]}>
        <boxGeometry args={[doorW, doorH, 0.006]} />
        <meshStandardMaterial color="#5a666e" roughness={0.4} metalness={0.3} />
      </mesh>
    </group>
  );
}

/** Small lit status screen near the top of the door — meshBasicMaterial so it reads as "powered" (self-lit) regardless of the scene's sun angle, the way a real LCD would. */
function InverterDisplay({ widthM, heightM, depthM }: { widthM: number; heightM: number; depthM: number }) {
  return (
    <mesh position={[-widthM * 0.16, heightM * 0.78, depthM / 2 + 0.013]}>
      <planeGeometry args={[Math.max(0.03, widthM * 0.24), Math.max(0.02, heightM * 0.08)]} />
      <meshBasicMaterial color="#29b6f6" />
    </mesh>
  );
}

/** Two tiny status-indicator lights beside the display — flat discs in meshBasicMaterial so they glow like real LEDs instead of needing scene light to read. */
function InverterStatusLEDs({ widthM, heightM, depthM }: { widthM: number; heightM: number; depthM: number }) {
  const z = depthM / 2 + 0.013;
  const y = heightM * 0.78;
  const r = Math.max(0.008, widthM * 0.018);
  return (
    <group>
      <mesh position={[widthM * 0.1, y + heightM * 0.025, z]}>
        <circleGeometry args={[r, 8]} />
        <meshBasicMaterial color="#4caf50" />
      </mesh>
      <mesh position={[widthM * 0.1, y - heightM * 0.03, z]}>
        <circleGeometry args={[r, 8]} />
        <meshBasicMaterial color="#ffb300" />
      </mesh>
    </group>
  );
}

/** A band of horizontal louvre slats near the bottom of the front face — reads as the unit's heat-dissipation vent without the cost of a real grille mesh (a handful of thin boxes, not a modeled lattice). */
function InverterVentilation({ widthM, heightM, depthM }: { widthM: number; heightM: number; depthM: number }) {
  const slats: number = 3;
  const bandY0 = heightM * 0.13;
  const bandSpan = heightM * 0.14;
  const slatW = widthM * 0.68;
  const slatH = Math.max(0.006, bandSpan / (slats * 2.2));
  const z = depthM / 2 + 0.004;
  return (
    <group>
      {Array.from({ length: slats }).map((_, i) => (
        <mesh key={i} position={[0, bandY0 + (slats === 1 ? 0 : (i / (slats - 1)) * bandSpan), z]}>
          <boxGeometry args={[slatW, slatH, 0.006]} />
          <meshStandardMaterial color="#14191c" roughness={0.85} />
        </mesh>
      ))}
    </group>
  );
}

/** Gland-nut cylinders clustered at the cable-entry face — cheap stand-ins for real cable glands, oriented to poke out of whichever face cable_entry_side names (same face the cyan CableEntryMarker already sits on). */
function InverterCableGlands({ widthM, heightM, depthM, cableEntrySide }: { widthM: number; heightM: number; depthM: number; cableEntrySide: string }) {
  const count = 2;
  const glandR = Math.max(0.012, Math.min(widthM, depthM) * 0.035);
  const glandLen = 0.035;
  let basePos: [number, number, number] = [0, heightM * 0.12, depthM / 2];
  let rot: [number, number, number] = [Math.PI / 2, 0, 0];
  let spread: 'x' | 'z' = 'x';
  if (cableEntrySide === 'top') {
    basePos = [0, heightM, 0];
    rot = [0, 0, 0];
    spread = 'x';
  } else if (cableEntrySide === 'left') {
    basePos = [-widthM / 2, heightM * 0.3, 0];
    rot = [0, 0, Math.PI / 2];
    spread = 'z';
  } else if (cableEntrySide === 'right') {
    basePos = [widthM / 2, heightM * 0.3, 0];
    rot = [0, 0, Math.PI / 2];
    spread = 'z';
  }
  return (
    <group>
      {Array.from({ length: count }).map((_, i) => {
        const offset = (i - (count - 1) / 2) * glandR * 3;
        const pos: [number, number, number] =
          spread === 'x' ? [basePos[0] + offset, basePos[1], basePos[2]] : [basePos[0], basePos[1], basePos[2] + offset];
        return (
          <mesh key={i} position={pos} rotation={rot}>
            <cylinderGeometry args={[glandR, glandR, glandLen, 8]} />
            <meshStandardMaterial color="#20262a" roughness={0.5} metalness={0.4} />
          </mesh>
        );
      })}
    </group>
  );
}

/** Wall bracket arms (wall-mounted) or a floor/structure plinth — the one visual detail that actually changes shape with placement_mode, since that's a real physical difference a designer would want to see, not just a colour swap. */
function InverterMountingBracket({ widthM, heightM, depthM, placementMode }: { widthM: number; heightM: number; depthM: number; placementMode: string }) {
  if (placementMode === 'wall') {
    const armW = Math.max(0.03, widthM * 0.12);
    const armD = 0.03;
    return (
      <group>
        {[0.18, 0.82].map((f) => (
          <mesh key={f} position={[(f - 0.5) * widthM, heightM * 0.88, -depthM / 2 - armD / 2]}>
            <boxGeometry args={[armW, 0.02, armD]} />
            <meshStandardMaterial color="#2b3237" roughness={0.6} metalness={0.5} />
          </mesh>
        ))}
      </group>
    );
  }
  const plinthH = Math.min(0.08, Math.max(0.03, heightM * 0.06));
  return (
    <mesh position={[0, -plinthH / 2, 0]}>
      <boxGeometry args={[widthM * 1.08, plinthH, depthM * 1.08]} />
      <meshStandardMaterial color="#2b3237" roughness={0.8} />
    </mesh>
  );
}

/**
 * A real 3D inverter object (Design Studio V2 Phase 2) — a small reusable
 * assembly (Body / FrontDoor / Display / StatusLEDs / Ventilation /
 * CableGlands / MountingBracket / CableEntryMarker / ClearanceZone) rather
 * than one plain box, so it reads as actual rooftop/plant equipment from the
 * normal camera view while staying low-poly (every sub-part above is a
 * handful of primitive box/cylinder/circle meshes, no modeled detail). Every
 * dimension, the mounting-bracket shape, the cable-entry face and the
 * clearance volume are driven entirely by the inverter's own data fields —
 * nothing here is a fixed/hardcoded look independent of what was placed.
 * Click-to-select + free-hand drag; position is set by clicking the roof in
 * placement mode (see SolarDesignStudioPage's "Place Inverter" button), not
 * a numeric form.
 */
/**
 * Balance-of-system equipment (DCDB / ACDB / earthing pit / lightning arrester). Positioned like an inverter (x,z in the roof frame,
 * baseY = surface it stands on). Each kind is a small, recognisable model so a customer reading the 3D view can tell them apart.
 */
const EQUIPMENT_LABEL_COLOR: Record<string, string> = { dcdb: 'rgba(239,108,0,0.92)', acdb: 'rgba(21,101,192,0.92)', earthing_pit: 'rgba(46,125,50,0.92)', lightning_arrester: 'rgba(183,28,28,0.92)' };

function EquipmentGroup({
  kind,
  x,
  z,
  widthM,
  heightM,
  depthM,
  rotationDeg,
  baseY,
  label,
  selected,
  onSelect,
}: {
  kind: string;
  x: number;
  z: number;
  widthM: number;
  heightM: number;
  depthM: number;
  rotationDeg: number;
  baseY: number;
  label: string;
  selected: boolean;
  onSelect?: () => void;
}) {
  const isBox = kind === 'dcdb' || kind === 'acdb';
  const boxColor = kind === 'dcdb' ? '#8d6e63' : '#546e7a';
  const stripe = kind === 'dcdb' ? '#ef6c00' : '#1565c0';
  const topY = kind === 'earthing_pit' ? heightM + 0.35 : heightM;
  return (
    <group position={[x, baseY, z]} rotation={[0, (rotationDeg * Math.PI) / 180, 0]}>
      <mesh
        visible={false}
        onPointerDown={(e) => {
          e.stopPropagation();
          onSelect?.();
        }}
      >
        <boxGeometry args={[Math.max(widthM, 0.4), Math.max(topY, 0.5), Math.max(depthM, 0.4)]} />
      </mesh>
      <group userData={{ objectKind: 'obstacle' }}>
        {isBox && (
          <>
            <mesh position={[0, heightM / 2, 0]} castShadow receiveShadow>
              <boxGeometry args={[widthM, heightM, depthM]} />
              <meshStandardMaterial color={selected ? '#ffd54f' : boxColor} emissive={selected ? '#ffb300' : '#000000'} emissiveIntensity={selected ? 0.6 : 0} roughness={0.5} metalness={0.35} />
            </mesh>
            {/* door seam + colour band + handle + warning plate */}
            <mesh position={[0, heightM / 2, depthM / 2 + 0.002]}>
              <boxGeometry args={[widthM * 0.9, heightM * 0.9, 0.004]} />
              <meshStandardMaterial color="#cfd8dc" roughness={0.6} metalness={0.2} />
            </mesh>
            <mesh position={[0, heightM * 0.88, depthM / 2 + 0.006]}>
              <boxGeometry args={[widthM * 0.9, heightM * 0.1, 0.004]} />
              <meshStandardMaterial color={stripe} roughness={0.5} />
            </mesh>
            <mesh position={[widthM * 0.35, heightM * 0.5, depthM / 2 + 0.02]}>
              <boxGeometry args={[0.03, 0.12, 0.03]} />
              <meshStandardMaterial color="#212121" roughness={0.4} metalness={0.6} />
            </mesh>
            <mesh position={[0, heightM * 0.3, depthM / 2 + 0.008]}>
              <boxGeometry args={[widthM * 0.3, heightM * 0.12, 0.004]} />
              <meshStandardMaterial color="#fdd835" roughness={0.5} />
            </mesh>
            {/* cable glands underneath */}
            {[-0.3, 0, 0.3].map((f) => (
              <mesh key={f} position={[widthM * f, -0.04, 0]}>
                <cylinderGeometry args={[0.018, 0.018, 0.08, 10]} />
                <meshStandardMaterial color="#212121" roughness={0.6} />
              </mesh>
            ))}
          </>
        )}
        {kind === 'earthing_pit' && (
          <>
            {/* flush chamber cover with a lifting ring and the GI pipe electrode rising out of it */}
            <mesh position={[0, heightM / 2, 0]} receiveShadow>
              <boxGeometry args={[widthM, heightM, depthM]} />
              <meshStandardMaterial color="#9e9e9e" roughness={0.9} />
            </mesh>
            <mesh position={[0, heightM + 0.004, 0]}>
              <boxGeometry args={[widthM * 0.8, 0.008, depthM * 0.8]} />
              <meshStandardMaterial color="#455a64" roughness={0.5} metalness={0.5} />
            </mesh>
            <mesh position={[0, heightM + 0.02, 0]} rotation={[Math.PI / 2, 0, 0]}>
              <torusGeometry args={[0.05, 0.008, 8, 16]} />
              <meshStandardMaterial color="#212121" metalness={0.7} roughness={0.4} />
            </mesh>
            <mesh position={[widthM * 0.25, heightM + 0.17, depthM * 0.25]}>
              <cylinderGeometry args={[0.022, 0.022, 0.34, 12]} />
              <meshStandardMaterial color="#2e7d32" roughness={0.5} metalness={0.4} />
            </mesh>
          </>
        )}
        {kind === 'lightning_arrester' && (
          <>
            {/* base plate, guy-free mast, copper air terminal with a pointed tip */}
            <mesh position={[0, 0.02, 0]} receiveShadow>
              <boxGeometry args={[widthM, 0.04, depthM]} />
              <meshStandardMaterial color="#607d8b" roughness={0.6} metalness={0.5} />
            </mesh>
            <mesh position={[0, heightM / 2, 0]} castShadow>
              <cylinderGeometry args={[0.018, 0.026, heightM, 12]} />
              <meshStandardMaterial color="#b0bec5" roughness={0.4} metalness={0.7} />
            </mesh>
            <mesh position={[0, heightM + 0.12, 0]}>
              <coneGeometry args={[0.022, 0.24, 12]} />
              <meshStandardMaterial color="#c0773c" roughness={0.3} metalness={0.8} />
            </mesh>
            <mesh position={[0, heightM - 0.1, 0]}>
              <sphereGeometry args={[0.04, 12, 12]} />
              <meshStandardMaterial color="#c0773c" roughness={0.3} metalness={0.8} />
            </mesh>
          </>
        )}
      </group>
      <Html center distanceFactor={14} position={[0, (kind === 'lightning_arrester' ? heightM + 0.5 : topY + 0.4), 0]}>
        <div style={{ background: EQUIPMENT_LABEL_COLOR[kind] || 'rgba(0,0,0,0.8)', color: '#fff', padding: '1px 6px', borderRadius: 3, fontSize: 10, whiteSpace: 'nowrap', ...(selected ? { background: '#ffeb3b', color: '#000', fontWeight: 700, boxShadow: '0 0 0 2px #000, 0 0 10px 3px #ffeb3b', fontSize: 12 } : {}) }}>{selected ? '✓ ' : ''}{label}</div>
      </Html>
      {selected && (
        <mesh position={[0, topY / 2, 0]} renderOrder={5}>
          <boxGeometry args={[Math.max(widthM, 0.3) + 0.12, Math.max(topY, 0.3) + 0.12, Math.max(depthM, 0.3) + 0.12]} />
          <meshBasicMaterial color="#ffeb3b" transparent opacity={0.35} depthWrite={false} />
        </mesh>
      )}
      {selected && (
        <lineSegments position={[0, topY / 2, 0]}>
          <edgesGeometry args={[new THREE.BoxGeometry(Math.max(widthM, 0.3), Math.max(topY, 0.3), Math.max(depthM, 0.3))]} />
          <lineBasicMaterial color="#ffeb3b" />
        </lineSegments>
      )}
    </group>
  );
}

function InverterGroup({
  x,
  z,
  widthM,
  heightM,
  depthM,
  rotationDeg,
  placementMode,
  clearanceFrontM,
  clearanceSidesM,
  cableEntrySide,
  baseY = 0.12,
  label,
  selected,
  onSelect,
  onDragStart,
}: {
  x: number;
  z: number;
  widthM: number;
  heightM: number;
  depthM: number;
  rotationDeg: number;
  placementMode: string;
  /** World y of the inverter's base (roof surface = 0). Default = sitting on the roof deck. */
  baseY?: number;
  /** Name tag floating above the unit — always readable, including inside the building in X-ray / wireframe. */
  label?: string;
  clearanceFrontM: number;
  clearanceSidesM: number;
  cableEntrySide: string;
  selected: boolean;
  onSelect: (additive: boolean) => void;
  /** Free-hand move — same idiom as ObstacleGroup's onDragStart: a plain press selects AND arms a drag, which the parent then tracks via the roof's pointer-move stream. */
  onDragStart?: () => void;
}) {
  // depthM is the body's front-to-back dimension; "front" clearance extends
  // along +Z (away from a wall for wall-mounted, or just "forward" for
  // floor/structure-mounted), "sides" extends along X and the back.
  const entryOffset: [number, number, number] =
    cableEntrySide === 'top'
      ? [0, heightM + 0.02, 0]
      : cableEntrySide === 'left'
      ? [-widthM / 2 - 0.02, heightM / 2, 0]
      : cableEntrySide === 'right'
      ? [widthM / 2 + 0.02, heightM / 2, 0]
      : [0, 0.02, depthM / 2 - 0.05];

  return (
    <group position={[x, baseY, z]} rotation={[0, (rotationDeg * Math.PI) / 180, 0]}>
      {/* Hit box covers the body: base at the group origin, so centre it half its height up (it was centred on the base, i.e. only the lower half was clickable). */}
      <mesh
        visible={false}
        position={[0, Math.max(heightM, 0.3) / 2, 0]}
        onPointerDown={(e) => {
          e.stopPropagation();
          const additive = e.nativeEvent.ctrlKey || e.nativeEvent.metaKey || e.nativeEvent.shiftKey;
          onSelect(additive);
          if (!additive) onDragStart?.();
        }}
      >
        <boxGeometry args={[widthM, Math.max(heightM, 0.3), depthM]} />
      </mesh>
      <group userData={{ objectKind: 'obstacle' }}>
        <mesh position={[0, heightM / 2, 0]} castShadow receiveShadow>
          <boxGeometry args={[widthM, heightM, depthM]} />
          <meshStandardMaterial color={placementMode === 'wall' ? '#37474f' : '#455a64'} roughness={0.55} metalness={0.3} />
        </mesh>
        <InverterFrontDoor widthM={widthM} heightM={heightM} depthM={depthM} />
        <InverterDisplay widthM={widthM} heightM={heightM} depthM={depthM} />
        <InverterStatusLEDs widthM={widthM} heightM={heightM} depthM={depthM} />
        <InverterVentilation widthM={widthM} heightM={heightM} depthM={depthM} />
        <InverterCableGlands widthM={widthM} heightM={heightM} depthM={depthM} cableEntrySide={cableEntrySide} />
        <InverterMountingBracket widthM={widthM} heightM={heightM} depthM={depthM} placementMode={placementMode} />
      </group>
      {label && (
        <Html center distanceFactor={14} position={[0, heightM + 0.5, 0]}>
          <div style={{ background: 'rgba(0,121,107,0.92)', color: '#fff', padding: '1px 6px', borderRadius: 3, fontSize: 10, whiteSpace: 'nowrap', border: '1px solid #004d40' }}>{label}</div>
        </Html>
      )}
      {/* Cable-entry marker — small cyan disc, distinct from the yellow selection outline and red clearance zone. */}
      <mesh position={entryOffset} rotation={[-Math.PI / 2, 0, 0]}>
        <circleGeometry args={[0.06, 16]} />
        <meshBasicMaterial color="#00e5ff" />
      </mesh>
      {selected && <ClearanceZoneOutline width={widthM} length={depthM} clearanceM={Math.max(clearanceFrontM, clearanceSidesM)} />}
      {selected && (
        <lineSegments position={[0, heightM / 2, 0]}>
          <edgesGeometry args={[new THREE.BoxGeometry(widthM, heightM, depthM)]} />
          <lineBasicMaterial color="#ffeb3b" />
        </lineSegments>
      )}
    </group>
  );
}

/**
 * Live-rotating N/E/S/W compass HUD for the 3D view, rendered in the
 * top-right corner. Unlike the 2D map badge (which is always north-up and
 * can stay static), this camera orbits freely, so a fixed "N" would only be
 * correct at one viewing angle — this reads the camera's actual position
 * every frame via useFrame and rotates the dial to match, the same way a
 * CAD/game navigation compass works. Kept as two pieces: Compass3DTracker
 * (inside the Canvas, does the math, renders nothing) writes directly to a
 * DOM ref instead of React state so it can run every frame without
 * triggering a re-render.
 */
function Compass3DTracker({
  domRef,
  headingTextRef,
}: {
  domRef: React.RefObject<HTMLDivElement | null>;
  /** Same live-per-frame idiom as domRef — writes text directly instead of React state, since this updates every frame while the camera orbits. */
  headingTextRef?: React.RefObject<HTMLSpanElement | null>;
}) {
  useFrame(({ camera }) => {
    if (!domRef.current) return;
    // World convention (see file header): north = -Z, east = +X. Camera
    // azimuth is measured from +Z (south) toward +X (east), matching how a
    // camera positioned due south (position=(0,_,+Z)) looking at the origin
    // faces north — the natural "north up" baseline (azimuth 0). As the
    // camera orbits, the screen-space direction of true north rotates by
    // the SAME sign as this azimuth (verified via screenRight =
    // cross(forward, worldUp): at azimuth 0, screenRight = +X = east,
    // matching "face north, east is on your right") — so the dial rotates
    // by +azimuth, not -azimuth. This was previously inverted, which spun
    // the compass the wrong way as the camera orbited while the sun marker
    // (unaffected by this bug) sat at its correct world position — that
    // mismatch was a compass bug, not a sun-position bug.
    const azimuthRad = Math.atan2(camera.position.x, camera.position.z);
    domRef.current.style.transform = `rotate(${azimuthRad}rad)`;
    if (headingTextRef?.current) {
      const headingDeg = ((azimuthRad * 180) / Math.PI + 360) % 360;
      headingTextRef.current.textContent = `${headingDeg.toFixed(0)}° ${compassDirectionLabel(headingDeg)}`;
    }
  });
  return null;
}

/**
 * Restores a previously captured orbit camera once, then keeps the owner informed of the latest one.
 * The camera is applied AFTER OrbitControls has been constructed, so controls.reset() (the "reset view"
 * button) still returns to the roof's default framing rather than to the restored one.
 */
function CameraPersistence({
  roofId,
  initial,
  onChange,
}: {
  roofId: string;
  initial?: CameraViewState | null;
  onChange?: (state: CameraViewState) => void;
}) {
  const camera = useThree((s) => s.camera);
  const controls = useThree((s) => s.controls) as unknown as { target: THREE.Vector3; update: () => void; addEventListener: (t: string, f: () => void) => void; removeEventListener: (t: string, f: () => void) => void } | null;
  const restored = useRef(false);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  useEffect(() => {
    if (!controls || restored.current) return;
    restored.current = true;
    if (initial && initial.roofId === roofId) {
      camera.position.set(...initial.position);
      controls.target.set(...initial.target);
      controls.update();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [controls]);

  useEffect(() => {
    if (!controls) return;
    const report = () =>
      onChangeRef.current?.({
        roofId,
        position: camera.position.toArray() as [number, number, number],
        target: controls.target.toArray() as [number, number, number],
      });
    controls.addEventListener('end', report);
    return () => {
      controls.removeEventListener('end', report);
      // Only persist once the initial restore has had its chance, so a quick unmount can't overwrite the saved view with the default one.
      if (restored.current) report();
    };
  }, [controls, roofId, camera]);

  return null;
}

/** Keeps the orbit camera above the real ground (`groundY` + clearance) and the orbit target inside a sane band, so panning / a restored pose / low orbits can never put the camera under the ground plane (which is single-sided and vanishes from below). */
const GROUND_CLEARANCE_M = 0.3;
const TARGET_ABOVE_DECK_MAX_M = 3;
function GroundClamp({ groundY, active }: { groundY: number; active: boolean }) {
  const camera = useThree((s) => s.camera);
  const controls = useThree((s) => s.controls) as unknown as { target: THREE.Vector3; update: () => void; addEventListener: (t: string, f: () => void) => void; removeEventListener: (t: string, f: () => void) => void } | null;
  useEffect(() => {
    if (!controls || !active) return;
    const minY = groundY + GROUND_CLEARANCE_M;
    let busy = false;
    const clamp = () => {
      if (busy) return;
      busy = true;
      let moved = false;
      const t = controls.target;
      const ty = Math.min(TARGET_ABOVE_DECK_MAX_M, Math.max(minY, t.y));
      if (ty !== t.y) {
        camera.position.y += ty - t.y; // slide the whole rig so the view direction is unchanged
        t.y = ty;
        moved = true;
      }
      if (camera.position.y < minY) {
        camera.position.y = minY;
        moved = true;
      }
      if (moved) controls.update();
      busy = false;
    };
    clamp();
    controls.addEventListener('change', clamp);
    return () => controls.removeEventListener('change', clamp);
  }, [controls, camera, groundY, active]);
  return null;
}

function Compass3DHud({ domRef, onReset, facingDeg }: { domRef: React.RefObject<HTMLDivElement | null>; onReset: () => void; facingDeg?: number }) {
  return (
    <Box
      onClick={onReset}
      title="Reset camera view"
      sx={{
        position: 'absolute',
        top: 8,
        right: 8,
        width: 52,
        height: 52,
        borderRadius: '50%',
        bgcolor: 'rgba(0,0,0,0.55)',
        border: '1px solid rgba(255,255,255,0.6)',
        cursor: 'pointer',
        '&:hover': { border: '1px solid #fff' },
      }}
    >
      <Box ref={domRef} sx={{ width: '100%', height: '100%', pointerEvents: 'none' }}>
        <svg width="52" height="52" viewBox="0 0 52 52">
          <polygon points="26,10 30,26 26,23 22,26" fill="#ff5252" />
          <polygon points="26,42 22,26 26,29 30,26" fill="#e0e0e0" />
          <polygon points="42,26 26,30 29,26 26,22" fill="#e0e0e0" />
          <polygon points="10,26 26,22 23,26 26,30" fill="#e0e0e0" />
          <text x="26" y="10" fill="#fff" fontSize="9" fontWeight="700" textAnchor="middle">N</text>
          <text x="26" y="49" fill="#cfcfcf" fontSize="9" fontWeight="700" textAnchor="middle">S</text>
          <text x="47" y="29" fill="#cfcfcf" fontSize="9" fontWeight="700" textAnchor="middle">E</text>
          <text x="5" y="29" fill="#cfcfcf" fontSize="9" fontWeight="700" textAnchor="middle">W</text>
          {facingDeg !== undefined && <FacingMarker deg={facingDeg} />}
        </svg>
      </Box>
    </Box>
  );
}

/**
 * A panel doesn't float at a tilt on its own — it sits on a mounting rack:
 * a short front leg and a taller rear leg (the height difference is what
 * produces the tilt) connected by two side rails, matching the "Mounting
 * Structure" BOM line item this module already generates on finalize.
 * frontLegM is the rack's ground clearance at the panel's low edge
 * (design.structure_height_m, user-adjustable); the rear leg height is
 * derived from it + tilt + panel depth so the two legs are physically
 * consistent with the tilt angle actually rendered.
 */
/**
 * Rails, support legs and foundations of a 'table' structure — everything under the panels, drawn from the
 * same numbers (structureRig.ts) the backend used for placement, support counts and the BOM. The group sits at
 * the structure's own (x,y)+rotation, so moving/rotating the structure moves rails, legs and foundations with it.
 */
type StructureRigProps = {
  structure: SolarDesignStructure;
  panelWidthM: number;
  panelHeightM: number;
  offsetX: number;
  offsetY: number;
  /** Roof surface height — the structure stands ON the roof slab, not inside it. */
  baseY: number;
  /** Roof surface height at a plan point (world metres), for a pitched roof: each foot then stands ON the surface under it instead of on one flat datum. */
  surfaceRise?: (x: number, y: number) => number;
  selected: boolean;
  /** Rails sit directly on the legs (no rafter / purlin frame): a plane of an east-west array. */
  noFrame?: boolean;
};

/**
 * One table structure. An east-west array is two mirrored low-tilt planes around a ridge: each is drawn by the ordinary rig below as a
 * synthetic structure of its own (offset, turned 180 degrees for plane B, no frame), so the 3D view reuses exactly the geometry the BOM counts.
 */
function StructureRig(props: StructureRigProps) {
  const { structure, panelWidthM, panelHeightM } = props;
  if (structure.kind !== 'east_west' || isFlushSupport(normalizeSupportType(structure.support_type))) return <SingleStructureRig {...props} />;
  const subs = subRigs(
    {
      rows: structure.rows, panelsPerRow: structure.panels_per_row, panelGapM: Number(structure.panel_gap_m), tiltDeg: Number(structure.tilt), frontLegM: Number(structure.structure_height_m),
      railsCount: Number(structure.rails_count) || 2, supportSpacingM: Number(structure.support_spacing_m) || 2, members: structure.members, kind: structure.kind, config: structure.config,
    },
    panelWidthM,
    panelHeightM
  );
  const rad = (Number(structure.rotation) * Math.PI) / 180, c = Math.cos(rad), sn = Math.sin(rad);
  return (
    <>
      {subs.map((sr) => (
        <SingleStructureRig
          key={sr.id}
          {...props}
          noFrame
          structure={{
            ...structure,
            id: `${structure.id}:${sr.id}`,
            rows: sr.input.rows,
            kind: 'raised',
            x: Number(structure.x) + sr.offsetX * c - sr.offsetY * sn,
            y: Number(structure.y) + sr.offsetX * sn + sr.offsetY * c,
            rotation: (Number(structure.rotation) + sr.rotationDeg) % 360,
          }}
        />
      ))}
    </>
  );
}

function SingleStructureRig({ structure, panelWidthM, panelHeightM, offsetX, offsetY, baseY, surfaceRise, selected, noFrame }: StructureRigProps) {
  const input: RigInput = {
    noFrame,
    rows: structure.rows,
    panelsPerRow: structure.panels_per_row,
    panelGapM: Number(structure.panel_gap_m),
    tiltDeg: Number(structure.tilt),
    frontLegM: Number(structure.structure_height_m),
    railsCount: Number(structure.rails_count) || 2,
    supportSpacingM: Number(structure.support_spacing_m) || 2,
    bottomPoles: structure.bottom_poles,
    topPoles: structure.top_poles,
    members: structure.members,
    kind: structure.kind,
    config: structure.config,
    flush: isFlushSupport(normalizeSupportType(structure.support_type)),
  };
  const dims = tableDims(input, panelWidthM, panelHeightM);
  const rails = railSlopeOffsets(dims.slopeLengthM, effectiveRailsCount(input), panelHeightM, input.rows);
  const points = supportPoints(input, panelWidthM, panelHeightM);
  const type = normalizeSupportType(structure.support_type);
  const [fx, fh, fz] = foundationSize(input, type);
  const tiltRad = (Number(structure.tilt) * Math.PI) / 180;
  const metal = selected ? '#4dd0e1' : '#eceff1';
  const legColor = selected ? '#26c6da' : '#b0bec5';
  // Support bases are part of the structure (they carry the legs), so they are always drawn — brightly, so the support points read clearly under the panels.
  const footColor = type === 'metal_base' || type === 'chemical_anchor' ? '#ff8f00' : type === 'ballasted' ? '#9e9e9e' : type === 'hook_mangalore' || type === 'hook_clay' ? '#8d6e63' : type === 'seam_clamp' ? '#ffd54f' : type === 'clamp_corrugated' || type === 'clamp_trapezoidal' ? '#90caf9' : '#cfcfcf';
  const footH = fh;
  const frame = buildFrame(input, panelWidthM, panelHeightM, structure.support_type);
  const plateT = frame ? frame.basePlate.thicknessM : 0;
  const plateSize = frame ? frame.basePlate.sizeM : BASE_PLATE.sizeM;
  const embedM = GROUND_ONLY_SUPPORTS.includes(type) ? embedmentOf(input, type) : 0;
  // columns of an elevated structure / canopy are heavier than a plain leg
  const colW = input.kind === 'elevated' || isCanopyKind(input.kind) ? columnWidthM(input) : LEG_SECTION_M;
  const wallMode = isWallKind(input);
  const wallStandoff = wallStandoffOf(input);
  const poleMode = isPoleKind(input.kind) && !input.flush;
  const pole = poleMode ? resolvePole(input) : null;
  const frameColor = selected ? '#4dd0e1' : '#90a4ae';

  return (
    <group position={[Number(structure.x) + offsetX, baseY, -(Number(structure.y) + offsetY)]} rotation={[0, (Number(structure.rotation) * Math.PI) / 180, 0]}>
      {wallMode && (
        // The wall the panels are fixed to (translucent): behind the table, its face at the end of the brackets.
        <mesh position={[0, dims.pivotY, railDropM(input.members) + wallStandoff + 0.075]}>
          <boxGeometry args={[dims.widthM + 0.8, dims.slopeLengthM + 0.8, 0.15]} />
          <meshStandardMaterial color="#d7ccc8" transparent opacity={0.45} />
        </mesh>
      )}
      <group position={[0, dims.pivotY, 0]} rotation={[-tiltRad, 0, 0]}>
        {rails.map((s, k) => (
          <mesh key={k} position={[0, -(railDropM(input.members) - memberOf(input.members, 'rail').depthM / 2), s]} castShadow receiveShadow>
            <boxGeometry args={[dims.widthM + 2 * memberOf(input.members, 'rail').overhangM, memberOf(input.members, 'rail').depthM, memberOf(input.members, 'rail').widthM]} />
            <meshStandardMaterial color={metal} metalness={0.7} roughness={0.35} />
          </mesh>
        ))}
        {/* Rafters run up the slope under the rails; purlins run across at each leg line and carry the rafters (see buildFrame). */}
        {frame?.members.filter((m) => m.type === 'rafter').map((m) => (
          <mesh key={m.id} position={[m.x0, m.d, (m.s0 + m.s1) / 2]} castShadow receiveShadow userData={{ memberId: m.id }}>
            <boxGeometry args={[memberOf(input.members, 'rafter').widthM, memberOf(input.members, 'rafter').depthM, m.lengthM]} />
            <meshStandardMaterial color={frameColor} metalness={0.6} roughness={0.45} />
          </mesh>
        ))}
        {frame?.members.filter((m) => m.type === 'purlin').map((m) => (
          <mesh key={m.id} position={[(m.x0 + m.x1) / 2, m.d, m.s0]} castShadow receiveShadow userData={{ memberId: m.id }}>
            <boxGeometry args={[m.lengthM, memberOf(input.members, 'purlin').depthM, memberOf(input.members, 'purlin').widthM]} />
            <meshStandardMaterial color={selected ? '#26c6da' : '#78909c'} metalness={0.6} roughness={0.45} />
          </mesh>
        ))}
        {/* Connections (rail-rafter brackets, rafter-purlin and purlin-leg bolts) are marked while the structure is selected. */}
        {selected && frame?.connections.filter((c) => c.type === 'bracket-bolt' || c.type === 'bolt').map((c) => (
          <mesh key={c.id} position={[c.x, c.d, c.s]} userData={{ connectionId: c.id }}>
            <sphereGeometry args={[0.03, 10, 8]} />
            <meshStandardMaterial color={c.type === 'bracket-bolt' ? '#ff7043' : '#fdd835'} emissive={c.type === 'bracket-bolt' ? '#bf360c' : '#f9a825'} emissiveIntensity={0.5} />
          </mesh>
        ))}
      </group>
      {points.map((p) => {
        // baseY: on a pitched roof the surface rises up-slope, so each foot stands on the surface under it, not on the table-centre datum.
        let footBase = p.baseY;
        if (surfaceRise) {
          const rad = (Number(structure.rotation) * Math.PI) / 180, c = Math.cos(rad), sn = Math.sin(rad);
          const cx = Number(structure.x) + offsetX, cy = Number(structure.y) + offsetY;
          footBase = surfaceRise(cx + p.x * c - p.y * sn, cy + p.x * sn + p.y * c) - surfaceRise(cx, cy);
        }
        if (wallMode) {
          // Wall bracket: a short horizontal arm from the back of the rail to the wall.
          return (
            <group key={`${p.railIndex}-${p.colIndex}`} position={[p.x, footBase, -p.y]}>
              <mesh position={[0, 0.025, 0]} castShadow receiveShadow>
                <boxGeometry args={[0.04, 0.05, wallStandoff + 0.05]} />
                <meshStandardMaterial color={legColor} metalness={0.6} roughness={0.5} />
              </mesh>
            </group>
          );
        }
        const legH = Math.max(0.02, p.topY - footBase - footH - plateT);
        const half = plateSize / 2 - 0.02;
        return (
          <group key={`${p.railIndex}-${p.colIndex}`} position={[p.x, footBase, -p.y]}>
            <mesh position={[0, fh / 2, 0]} castShadow receiveShadow>
              <boxGeometry args={[fx, fh, fz]} />
              <meshStandardMaterial color={footColor} roughness={0.8} />
            </mesh>
            {embedM > 0 && (
              // The part of a footing / pile / screw that is below grade, drawn translucent so the depth reads without hiding the ground.
              <mesh position={[0, -embedM / 2, 0]}>
                {type === 'ground_screw' ? <cylinderGeometry args={[fx / 2, fx / 4, embedM, 12]} /> : <boxGeometry args={[type === 'rcc_footing' ? fx : fx * 0.9, embedM, type === 'rcc_footing' ? fz : fz * 0.9]} />}
                <meshStandardMaterial color="#8d6e63" transparent opacity={0.45} />
              </mesh>
            )}
            {frame && (
              <mesh position={[0, footH + plateT / 2, 0]} castShadow receiveShadow>
                <boxGeometry args={[plateSize, plateT, plateSize]} />
                <meshStandardMaterial color="#455a64" metalness={0.7} roughness={0.4} />
              </mesh>
            )}
            {selected && frame && type !== 'ballasted' && [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([ax, az]) => (
              <mesh key={`${ax}${az}`} position={[ax * half, footH + plateT + 0.01, az * half]}>
                <cylinderGeometry args={[0.012, 0.012, 0.02, 8]} />
                <meshStandardMaterial color="#ef5350" emissive="#b71c1c" emissiveIntensity={0.5} />
              </mesh>
            ))}
            {pole ? (
              <>
                {/* Pole: hollow section or pipe from the base plate up to the head plate. */}
                <mesh position={[0, footH + plateT + (legH - 0.008) / 2, 0]} castShadow receiveShadow>
                  {pole.shape === 'pipe' ? <cylinderGeometry args={[pole.poleMm / 2000, pole.poleMm / 2000, legH - 0.008, 20]} /> : <boxGeometry args={[pole.poleMm / 1000, legH - 0.008, pole.poleMm / 1000]} />}
                  <meshStandardMaterial color={legColor} metalness={0.6} roughness={0.5} />
                </mesh>
                {/* Head plate under the head beam / rafter, with four gusset plates between it and the pole. */}
                <mesh position={[0, footH + plateT + legH - 0.004, 0]} castShadow receiveShadow>
                  <boxGeometry args={[pole.poleMm / 1000 + 0.08, 0.008, pole.poleMm / 1000 + 0.08]} />
                  <meshStandardMaterial color="#455a64" metalness={0.7} roughness={0.4} />
                </mesh>
                {[[1, 0], [-1, 0], [0, 1], [0, -1]].map(([gx, gz]) => (
                  <mesh key={`g${gx}${gz}`} position={[gx * (pole.poleMm / 2000 + 0.025), footH + plateT + legH - 0.058, gz * (pole.poleMm / 2000 + 0.025)]} rotation={[0, gz !== 0 ? Math.PI / 2 : 0, 0]} castShadow>
                    <boxGeometry args={[0.05, 0.1, 0.008]} />
                    <meshStandardMaterial color="#546e7a" metalness={0.6} roughness={0.5} />
                  </mesh>
                ))}
              </>
            ) : (
              <mesh position={[0, footH + plateT + legH / 2, 0]} castShadow receiveShadow>
                <boxGeometry args={[colW, legH, colW]} />
                <meshStandardMaterial color={legColor} metalness={0.6} roughness={0.5} />
              </mesh>
            )}
          </group>
        );
      })}
      {/* Bracing between the supports (knee, cross, tie): drawn as straight members from end to end. */}
      {frame?.braces.map((b) => (
        <BraceMesh key={b.id} a={b.a} b={b.b} widthM={memberOf(input.members, 'brace').widthM} color={selected ? '#26c6da' : '#78909c'} memberId={b.id} />
      ))}
    </group>
  );
}

/** One straight brace between two points given in structure-local coordinates (x across, y plan, z up). */
function BraceMesh({ a, b, widthM, color, memberId }: { a: { x: number; y: number; z: number }; b: { x: number; y: number; z: number }; widthM: number; color: string; memberId: string }) {
  const { position, quaternion, length } = useMemo(() => {
    const dir = new THREE.Vector3(b.x - a.x, b.z - a.z, -(b.y - a.y));
    const len = dir.length();
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), len > 1e-9 ? dir.clone().normalize() : new THREE.Vector3(0, 1, 0));
    return { position: [(a.x + b.x) / 2, (a.z + b.z) / 2, -(a.y + b.y) / 2] as [number, number, number], quaternion: q, length: len };
  }, [a.x, a.y, a.z, b.x, b.y, b.z]);
  return (
    <mesh position={position} quaternion={quaternion} castShadow receiveShadow userData={{ memberId }}>
      <boxGeometry args={[widthM, length, widthM]} />
      <meshStandardMaterial color={color} metalness={0.6} roughness={0.45} />
    </mesh>
  );
}

function PanelMesh({
  x,
  z,
  rotationDeg,
  tiltDeg,
  widthM,
  heightM,
  frontLegM,
  centerYM,
  baseYM = 0,
  miniRails = false,
  selected,
  onSelect,
  onDragStart,
}: {
  x: number;
  z: number;
  rotationDeg: number;
  tiltDeg: number;
  widthM: number;
  heightM: number;
  frontLegM: number;
  /** Set for a panel mounted on a table structure: height of the panel centre above the roof. The panel is then drawn as the bare module — its rails, legs and foundations belong to the structure (StructureRig). */
  centerYM?: number;
  /** Height of the roof top (the slab is as thick as the parapet): a loose panel's legs stand on it. Without this a panel on a thick roof sinks into the slab and only shows in X-ray / wireframe. */
  baseYM?: number;
  /** A loose panel flush on a pitched roof: draw the two mini-rails between the roof surface and the module (a structure's panels get theirs from StructureRig). */
  miniRails?: boolean;
  /** 'panel' = this individual panel is selected (yellow); 'structure' = it belongs to the currently-selected structure (cyan); false = neither. */
  selected?: 'panel' | 'structure' | false;
  /** `additive` reports whether ctrl/cmd/shift was held, so the caller can toggle membership instead of always replacing the selection. */
  onSelect?: (additive: boolean) => void;
  /** Free-hand move (Phase 2B): pressing down without a modifier key selects AND arms a drag — same idiom as ObstacleGroup's onDragStart. Omitted (readOnly / no handler wired) means panels are select-only, no drag. */
  onDragStart?: () => void;
}) {
  const tiltRad = (tiltDeg * Math.PI) / 180;
  const halfDepth = heightM / 2;
  const rise = halfDepth * Math.sin(tiltRad); // half the front-to-rear height difference
  const pivotY = centerYM ?? frontLegM + rise; // tilt-group origin, chosen so the low edge lands exactly on frontLegM

  const legMaterial = <meshStandardMaterial color="#8a8f98" metalness={0.6} roughness={0.5} />;

  return (
    <group position={[x, centerYM === undefined ? baseYM : 0, z]} rotation={[0, (rotationDeg * Math.PI) / 180, 0]}>
      {centerYM === undefined && (
        // Same rig as a table structure (1 x 1): rails, legs and foundations from structureRig, so a loose panel and a structure never disagree.
        <StructureRig
          structure={{ x: 0, y: 0, rotation: 0, tilt: tiltDeg, structure_height_m: frontLegM, rows: 1, panels_per_row: 1, panel_gap_m: 0, rails_count: 2, support_spacing_m: 2 } as unknown as SolarDesignStructure}
          panelWidthM={widthM}
          panelHeightM={heightM}
          offsetX={0}
          offsetY={0}
          baseY={0}
          selected={selected === 'panel'}
        />
      )}
      <group position={[0, pivotY, 0]} rotation={[-tiltRad, 0, 0]}>
        {centerYM !== undefined && miniRails && [-1, 1].map((side) => {
          // Rails run horizontally (across the slope, parallel to the eave) like a table structure's rails, one near the top and one near
          // the bottom of the module, standing on the roof surface (module sits FLUSH_STANDOFF_M above it).
          const railH = Math.max(0.04, FLUSH_STANDOFF_M * Math.cos(tiltRad) - 0.0175);
          const railZ = side * heightM * 0.25;
          return (
            <React.Fragment key={side}>
              <mesh position={[0, -0.0175 - railH / 2, railZ]} castShadow receiveShadow>
                <boxGeometry args={[widthM + 0.1, railH, 0.05]} />
                {legMaterial}
              </mesh>
              {/* Module clamps: one at each end of the rail, gripping the module frame edge. */}
              {[-1, 1].map((end) => (
                <mesh key={end} position={[end * (widthM / 2 - 0.12), 0.025, railZ]} castShadow>
                  <boxGeometry args={[0.05, 0.03, 0.07]} />
                  <meshStandardMaterial color="#cfd4da" metalness={0.8} roughness={0.35} />
                </mesh>
              ))}
            </React.Fragment>
          );
        })}
        <mesh
          position={[0, 0, 0]}
          castShadow
          receiveShadow
          userData={{ objectKind: 'panel' }}
          onPointerDown={(e) => {
            e.stopPropagation();
            const additive = e.nativeEvent.ctrlKey || e.nativeEvent.metaKey || e.nativeEvent.shiftKey;
            onSelect?.(additive);
            if (!additive) onDragStart?.();
          }}
        >
          <boxGeometry args={[widthM, 0.035, heightM]} />
          <meshStandardMaterial
            map={getPanelTexture()}
            color={selected === 'panel' ? '#ffeb3b' : selected === 'structure' ? '#4dd0e1' : '#ffffff'}
            emissive={selected === 'panel' ? '#ffb300' : selected === 'structure' ? '#00acc1' : '#000000'}
            emissiveIntensity={selected ? 0.5 : 0}
            metalness={0.25}
            roughness={0.4}
          />
        </mesh>
      </group>
    </group>
  );
}

/**
 * Sun-driven shadow preview (§4.6 "Provide visual shadow simulation").
 * elevation/azimuth come from the same formulas backend-src's /simulate
 * endpoint uses (sunPosition.ts mirrors solarSimulation.service.ts), so
 * shadows Three.js renders here for a given month+hour are the same sun
 * position the generation/shading-loss numbers are computed from — not an
 * independent cosmetic animation.
 */
/** Reference solstice days (non-leap day-of-year) drawn as faint context arcs next to the selected day's path. */
/** Reference solstice days (non-leap day-of-year) drawn as faint context arcs next to the selected day's path. */
const JUNE_SOLSTICE_DOY = 172;
const DECEMBER_SOLSTICE_DOY = 355;

function SunLight({ latitude, doy, hour, shadowExtent, shadowsEnabled = true, shadowCoverM = 0, groundHalfM = 0, groundY = 0, live = false, liveHourRef }: { latitude: number; doy: number; hour: number; shadowExtent: number; shadowsEnabled?: boolean; shadowCoverM?: number; groundHalfM?: number; groundY?: number; live?: boolean; liveHourRef?: React.MutableRefObject<number> }) {
  const sun = sunPositionAtSolarTime(latitude, doy, hour);
  // shadowCoverM widens ONLY the shadow-map frustum (so nearby buildings' shadows reach the roof); marker/arc distances keep using shadowExtent.
  const dist = Math.max(30, shadowExtent * 2, shadowCoverM * 2);
  const belowHorizon = sun.elevationDeg <= 0.5;
  // Dawn/dusk: direct light fades in over the first ~10° of elevation (smoothstep) instead of switching on/off, so low-sun shadows get
  // fainter toward the horizon like real late-evening light, and nothing pops at sunrise/sunset.
  const twilight = Math.min(1, Math.max(0, sun.elevationDeg / 10));
  const sunIntensity = belowHorizon ? 0.15 : 0.15 + 1.3 * (twilight * twilight * (3 - 2 * twilight));
  const [dx, dy, dz] = sunDirectionWorld({ elevationDeg: Math.max(0.5, sun.elevationDeg), azimuthDeg: sun.azimuthDeg });
  // With a known satellite area the shadow camera is FITTED to it (see the layout effect below) and the light sits far enough back that
  // every caster that can shade it (tall neighbours up to the 400 m visual radius) is in front of the shadow camera's near plane.
  const fitted = groundHalfM > 0;
  const lightDist = fitted ? Math.max(dist, 700) : dist;
  const pos: [number, number, number] = [dx * lightDist, dy * lightDist, dz * lightDist];
  const shadowCam = Math.max(15, shadowExtent * 0.7, shadowCoverM);
  const lightRef = useRef<THREE.DirectionalLight>(null);
  const markerRef = useRef<THREE.Group>(null);
  const fitKey = `${pos[0].toFixed(3)},${pos[1].toFixed(3)},${pos[2].toFixed(3)}|${groundHalfM}|${groundY}|${shadowExtent.toFixed(1)}`;
  /**
   * Directional-light shadows are an ORTHOGRAPHIC projection along the sun direction: a caster shades a receiver exactly when both fall on
   * the same spot of the light's image plane, wherever the caster stands. So the shadow camera is fitted to the receiver volume only:
   *  - LATERALLY to a focus circle around the roof (roof + ~40 m of surroundings, never smaller than 60 m, never larger than the satellite
   *    square) so the 4096^2 map is spent where it matters; when the sun is low the circle grows (long shadows must still land inside it);
   *  - in DEPTH tightly: near/far bracket the receiver volume plus the farthest caster that can shade it. The depth bias is then expressed in
   *    METRES (BIAS_M / depth range) — a fixed -0.0015 on an 800 m range was a 1.2 m bias that erased the shadows of low objects (parapets,
   *    railings) and tore stair-steps into the rest.
   * The frustum centre is snapped to whole texels so edges don't crawl as the sun moves.
   */
  const fitShadowCamera = (light: THREE.DirectionalLight, dir: [number, number, number], elevationDeg: number) => {
    if (!(groundHalfM > 0)) return;
    const elev = Math.max(0.5, elevationDeg);
    const elevRad = (elev * Math.PI) / 180;
    const fullR = Math.SQRT2 * groundHalfM; // the whole satellite square
    const roofR = Math.max(8, shadowExtent * 0.75);
    const nearR = Math.max(60, roofR + 40);
    let R = Math.min(fullR, nearR);
    if (elev < 30) R = Math.max(R, Math.min(220, 22 / Math.tan(Math.max(elevRad, (2.5 * Math.PI) / 180)))); // low sun: long shadows
    R = Math.ceil(R / 5) * 5;
    const yLo = groundY - 1, yHi = 8;
    const vol = Math.sqrt(R * R + ((yHi - yLo) / 2) ** 2); // receiver volume as a sphere
    const lightDist = Math.max(dist, 700);
    // farthest caster that can shade the volume, measured along the light direction: the square's reach + the tallest plausible neighbour
    const reach = fullR * Math.cos(elevRad) + 120 * Math.sin(elevRad) + 10;
    const probe = new THREE.OrthographicCamera();
    probe.position.set(dir[0] * lightDist, dir[1] * lightDist, dir[2] * lightDist);
    probe.up.set(0, 1, 0);
    probe.lookAt(0, 0, 0);
    probe.updateMatrixWorld(true);
    const c = new THREE.Vector3(0, (yLo + yHi) / 2, 0).applyMatrix4(probe.matrixWorldInverse);
    const pad = Math.max(2, R * 0.02);
    const half = R + pad;
    const texel = (2 * half) / Math.max(1, light.shadow.mapSize.x);
    const cx = Math.round(c.x / texel) * texel, cy = Math.round(c.y / texel) * texel;
    const cam = light.shadow.camera as THREE.OrthographicCamera;
    cam.left = cx - half; cam.right = cx + half; cam.bottom = cy - half; cam.top = cy + half;
    cam.near = Math.max(0.5, lightDist - (vol + reach));
    cam.far = lightDist + vol + 10;
    cam.updateProjectionMatrix();
    const BIAS_M = 0.05;
    light.shadow.bias = -BIAS_M / Math.max(1, cam.far - cam.near);
    light.shadow.normalBias = Math.max(0.03, 2 * texel);
    light.shadow.needsUpdate = true;
  };
  useLayoutEffect(() => {
    const light = lightRef.current;
    if (!light || !fitted) return;
    fitShadowCamera(light, [dx, dy, dz], sun.elevationDeg);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitKey]);

  // LIVE UPDATES (playback): the light, its shadow camera and the marker follow the exact simulated time every animation frame, directly on
  // the three.js objects — the shadow glides at display rate no matter how slowly React re-renders the rest of the scene.
  const lastLiveHour = useRef(NaN);
  useFrame(() => {
    const light = lightRef.current;
    if (!live || !liveHourRef || !light || !fitted) {
      lastLiveHour.current = NaN;
      return;
    }
    const h = liveHourRef.current;
    if (Math.abs(h - lastLiveHour.current) < 1e-4) return;
    lastLiveHour.current = h;
    const sp = sunPositionAtSolarTime(latitude, doy, h);
    const below = sp.elevationDeg <= 0.5;
    const tw = Math.min(1, Math.max(0, sp.elevationDeg / 10));
    light.intensity = below ? 0.15 : 0.15 + 1.3 * (tw * tw * (3 - 2 * tw));
    const d = sunDirectionWorld({ elevationDeg: Math.max(0.5, sp.elevationDeg), azimuthDeg: sp.azimuthDeg });
    const ld = Math.max(dist, 700);
    light.position.set(d[0] * ld, d[1] * ld, d[2] * ld);
    const want = shadowsEnabled && !below;
    if (light.castShadow !== want) light.castShadow = want; // only changes at sunrise/sunset
    fitShadowCamera(light, d as [number, number, number], sp.elevationDeg);
    const m = markerRef.current;
    if (m) {
      const mp = placeAt(sp.azimuthDeg, sp.elevationDeg);
      m.position.set(mp[0], mp[1], mp[2]);
    }
  });

  // The visible sun + its day-arc live much closer than the light itself. The light must stay far
  // away so its shadow camera covers the roof evenly, but a marker that far out sits outside the
  // camera's view — the marker keeps the exact same direction, just at a viewable radius.
  // VISUAL ONLY — nothing below feeds the light, the shadow engine or the heat-map. Every arc/marker point stays on the true sun
  // direction from the roof centre (sunDirectionWorld); only its DISTANCE along that direction is chosen so the day's path spans
  // the satellite area: at the horizon (sunrise/sunset) the point sits exactly on the edge of the satellite square, higher points
  // are pulled in so the dome never exceeds a readable height. Without a satellite size it falls back to the old compact dome.
  const legacyDist = Math.max(8, shadowExtent * 0.6);
  const markerDist = groundHalfM > 0 ? Math.min(groundHalfM * 0.6, 50) : legacyDist; // sizing unit for the sun disc, labels and dashes
  const sunRadius = Math.max(0.5, markerDist * 0.035);
  const capHeightM = groundHalfM > 0 ? groundHalfM * 1.1 : 0; // proportional, so the arch keeps the same shape at any satellite size
  const placeAt = (azimuthDeg: number, elevationDeg: number): [number, number, number] => {
    const [px, py, pz] = sunDirectionWorld({ elevationDeg, azimuthDeg });
    if (!(groundHalfM > 0)) return [px * legacyDist, py * legacyDist, pz * legacyDist];
    const az = (azimuthDeg * Math.PI) / 180;
    const sinEl = Math.sin((elevationDeg * Math.PI) / 180);
    // distance from the centre to the square's border along this azimuth (horizon points sit exactly there)
    const edgeDist = groundHalfM / Math.max(Math.abs(Math.sin(az)), Math.abs(Math.cos(az)), 1e-6);
    // Blend that border distance into one constant radius as the sun climbs (smoothstep, fully blended by 35°). Because the radius no
    // longer swings with the azimuth up high, height = r·sin(elevation) keeps rising until solar noon: the peak sits mid-path and the
    // path reads as one arch instead of a wobble.
    const t = Math.min(1, Math.max(0, elevationDeg / 35));
    const k = t * t * (3 - 2 * t);
    let r = edgeDist * (1 - k) + groundHalfM * k;
    // SOFT height cap: tanh keeps the arch rounded at the top (a hard clamp flattens it into a plateau on large satellite areas) and
    // is monotonic, so higher sun is always higher on screen.
    if (sinEl > 1e-6) r = (capHeightM * Math.tanh((r * sinEl) / capHeightM)) / sinEl;
    r = Math.max(r, 8);
    // At the horizon the roof-level origin is above the satellite plane, so ease the path down onto the ground there (0 shift at high sun keeps it exactly on the true direction).
    const drop = (groundY + 0.05) * (1 - Math.max(0, sinEl));
    return [px * r, py * r + drop, pz * r];
  };
  const markerPos = placeAt(sun.azimuthDeg, sun.elevationDeg);
  const glowTexture = useMemo(() => getSunGlowTexture(), []);

  // A day's path: the sun every 15 min while above the horizon PLUS the exact sunrise/sunset crossings (found by bisection on the
  // same sunPositionAtSolarTime), so the line starts and ends on the horizon instead of stopping up to 15 min short.
  const buildPath = (day: number) => {
    const samples: Array<{ t: number; az: number; el: number }> = [];
    let prev = sunPositionAtSolarTime(latitude, day, 0);
    let prevT = 0;
    if (prev.elevationDeg > 0) samples.push({ t: 0, az: prev.azimuthDeg, el: prev.elevationDeg });
    for (let t = 0.25; t <= 24.0001; t += 0.25) {
      const cur = sunPositionAtSolarTime(latitude, day, t);
      const up0 = prev.elevationDeg > 0;
      const up1 = cur.elevationDeg > 0;
      if (up0 !== up1) {
        let lo = prevT, hi = t;
        for (let i = 0; i < 16; i++) {
          const mid = (lo + hi) / 2;
          if ((sunPositionAtSolarTime(latitude, day, mid).elevationDeg > 0) === up0) lo = mid; else hi = mid;
        }
        const tc = (lo + hi) / 2;
        samples.push({ t: tc, az: sunPositionAtSolarTime(latitude, day, tc).azimuthDeg, el: 0 });
      }
      if (up1) samples.push({ t, az: cur.azimuthDeg, el: cur.elevationDeg });
      prev = cur;
      prevT = t;
    }
    const raw = samples.map((p) => placeAt(p.az, p.el));
    // Smooth the polyline: a centripetal Catmull-Rom spline through the sampled points (passes through every hour tick), dense enough to read as a continuous curve.
    const points: [number, number, number][] =
      raw.length >= 3
        ? new THREE.CatmullRomCurve3(raw.map((p) => new THREE.Vector3(p[0], p[1], p[2])), false, 'centripetal')
            .getPoints(Math.max(160, raw.length * 8))
            .map((v) => [v.x, v.y, v.z] as [number, number, number])
        : raw;
    const ticks = samples.filter((p) => p.el > 0 && Number.isInteger(p.t)).map((p) => ({ hour: p.t, pos: placeAt(p.az, p.el) }));
    // solar noon = highest sample (anchor for the reference-arc label)
    const noon = samples.reduce<{ az: number; el: number } | null>((best, p) => (!best || p.el > best.el ? { az: p.az, el: p.el } : best), null);
    // The Shadows animation spans 05:00-19:00, but the sun is only on the arc between sunrise and sunset. Mark where it rises/sets (with the compass side),
    // and show the animation's night hours (e.g. 5 AM, 6 AM, 6 PM, 7 PM in October) as dim ticks ON the horizon ring at the sun's true azimuth, so the whole
    // 5 AM → 7 PM window is visible on the path even though no sun shadows exist at those times.
    const nightTicks: Array<{ hour: number; pos: [number, number, number] }> = [];
    for (let h = 5; h <= 19; h++) {
      const sp = sunPositionAtSolarTime(latitude, day, h);
      if (sp.elevationDeg <= 0) nightTicks.push({ hour: h, pos: placeAt(sp.azimuthDeg, 0) });
    }
    const rs = sunriseSunsetHours(latitude, day);
    const first = samples[0], last = samples[samples.length - 1];
    return {
      points, ticks, noonPos: noon ? placeAt(noon.az, noon.el) : null, nightTicks,
      riseLabel: rs.rise != null && first ? { pos: placeAt(first.az, 0), time: rs.rise, side: compassDirectionLabel(first.az) } : null,
      setLabel: rs.set != null && last ? { pos: placeAt(last.az, 0), time: rs.set, side: compassDirectionLabel(last.az) } : null,
    };
  };

  // Selected day (dynamic with the month/date) + faint June/December solstice references. Rebuilt only when the day, site or satellite size changes — not on every hour tick.
  const arc = useMemo(() => buildPath(doy), [latitude, doy, groundHalfM, groundY, shadowExtent]); // eslint-disable-line react-hooks/exhaustive-deps
  const referenceArcs = useMemo(
    () =>
      [
        { day: JUNE_SOLSTICE_DOY, label: 'Jun 21' },
        { day: DECEMBER_SOLSTICE_DOY, label: 'Dec 21' },
      ]
        .filter((r) => Math.abs(doy - r.day) > 3) // the selected day already draws that path
        .map((r) => ({ ...r, ...buildPath(r.day) })),
    [latitude, doy, groundHalfM, groundY, shadowExtent] // eslint-disable-line react-hooks/exhaustive-deps
  );

  return (
    <>
      <directionalLight
        ref={lightRef}
        position={pos}
        intensity={sunIntensity}
        // No direct sun below the horizon ⇒ no sun shadows (the light is only kept as a dim fill so the scene stays visible at night).
        castShadow={shadowsEnabled && !belowHorizon}
        shadow-mapSize={fitted ? [4096, 4096] : [2048, 2048]}
        {...(fitted
          ? {}
          : {
              'shadow-camera-left': -shadowCam,
              'shadow-camera-right': shadowCam,
              'shadow-camera-top': shadowCam,
              'shadow-camera-bottom': -shadowCam,
              'shadow-camera-near': 0.5,
              'shadow-camera-far': dist * 2,
            })}
        shadow-bias={-0.0015}
        shadow-normalBias={0.02}
      />
      <ambientLight intensity={belowHorizon ? 0.3 : 0.25 + 0.05 * (1 - twilight)} />
      {fitted && shadowsEnabled && !belowHorizon && (
        // Where the satellite square ends there is no ground to receive a shadow, so a long dawn / dusk shadow used to stop dead at its edge.
        // This plane sits a hair under the satellite ground and draws ONLY the shadows that fall on it.
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, groundY - 0.015, 0]} receiveShadow renderOrder={-1} raycast={() => null}>
          <ringGeometry args={[Math.max(1, groundHalfM * 0.98), 250, 72, 1]} />
          <shadowMaterial transparent opacity={0.28} depthWrite={false} />
        </mesh>
      )}
      {/* Visual sun + its path for the shadow analysis. The marker sits on the same direction the
          light shines from (just much closer, see markerDist) so the shadows visibly point away
          from it. Warm white core + soft additive halo reads as a real sun; the halo stays in the
          orange family so it can't be mistaken for the yellow selection highlights. */}
      {!belowHorizon && (
        <>
          <group ref={markerRef} position={markerPos}>
            <mesh>
              <sphereGeometry args={[sunRadius * 0.55, 32, 32]} />
              <meshBasicMaterial color="#fffdf2" toneMapped={false} />
            </mesh>
            <sprite scale={[sunRadius * 9, sunRadius * 9, 1]} renderOrder={10}>
              <spriteMaterial map={glowTexture} transparent depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
            </sprite>
            <Html zIndexRange={[4, 0]} center position={[0, sunRadius * 2.2, 0]} style={{ pointerEvents: 'none' }}>
              <div
                style={{
                  background: 'rgba(20,20,20,0.78)',
                  color: '#ffe082',
                  padding: '2px 8px',
                  borderRadius: 10,
                  fontSize: 12,
                  fontWeight: 700,
                  whiteSpace: 'nowrap',
                }}
              >
                ☀ {formatSolarTime(hour)}
              </div>
            </Html>
          </group>
          {/* Ray from the sun to the building centre — shows the direction the light arrives from. */}
          <Line points={[markerPos, [0, 0.3, 0]]} color="#ffb300" lineWidth={1} transparent opacity={0.35} dashed dashSize={markerDist * 0.03} gapSize={markerDist * 0.02} />
        </>
      )}
      {/* The day's arc (sunrise → sunset) with an hour label at each full hour. Shown even when the
          sun is currently below the horizon so the user still sees the day's path. */}
      {referenceArcs.map(
        (r) =>
          r.points.length > 1 && (
            <group key={r.day}>
              <Line points={r.points} color="#fff3e0" lineWidth={1} transparent opacity={0.4} dashed dashSize={markerDist * 0.08} gapSize={markerDist * 0.06} raycast={() => null} />
              {r.noonPos && (
                <Html zIndexRange={[4, 0]} position={r.noonPos} center style={{ pointerEvents: 'none' }}>
                  <div style={{ color: '#fff', fontSize: 10, fontWeight: 600, whiteSpace: 'nowrap', opacity: 0.8, textShadow: '0 0 3px #000, 0 0 3px #000' }}>{r.label}</div>
                </Html>
              )}
            </group>
          )
      )}
      {arc.points.length > 1 && (
        <>
          <Line points={arc.points} color="#ff9800" lineWidth={3} transparent opacity={0.95} raycast={() => null} />
          {arc.ticks.map((tick) => (
            <group key={tick.hour} position={tick.pos}>
              <mesh>
                <sphereGeometry args={[sunRadius * 0.14, 10, 10]} />
                <meshBasicMaterial color={Math.abs(tick.hour - hour) < 0.5 ? '#ffffff' : '#ffcc80'} toneMapped={false} />
              </mesh>
              <Html zIndexRange={[4, 0]} center position={[0, -sunRadius * 0.9, 0]} style={{ pointerEvents: 'none' }}>
                <div style={{ color: '#6d3b00', fontSize: 11, fontWeight: 600, whiteSpace: 'nowrap', textShadow: '0 0 3px #fff, 0 0 3px #fff' }}>
                  {formatSolarTime(tick.hour, true)}
                </div>
              </Html>
            </group>
          ))}
          {/* Night hours of the 5 AM → 7 PM animation window: dim ticks on the horizon, no sun there */}
          {arc.nightTicks.map((t) => (
            <group key={'night-' + t.hour} position={t.pos}>
              <mesh>
                <sphereGeometry args={[sunRadius * 0.1, 8, 8]} />
                <meshBasicMaterial color="#90a4ae" toneMapped={false} />
              </mesh>
              <Html zIndexRange={[4, 0]} center position={[0, -sunRadius * 0.8, 0]} style={{ pointerEvents: 'none' }}>
                <div style={{ color: '#eceff1', fontSize: 10, whiteSpace: 'nowrap', opacity: 0.85, textShadow: '0 0 3px #263238, 0 0 3px #263238' }}>
                  {formatSolarTime(t.hour, true)} · night
                </div>
              </Html>
            </group>
          ))}
          {([['Sunrise', arc.riseLabel], ['Sunset', arc.setLabel]] as const).map(([name, l]) =>
            l ? (
              <Html zIndexRange={[4, 0]} key={name} position={l.pos} center style={{ pointerEvents: 'none' }}>
                <div style={{ transform: 'translateY(-16px)', background: 'rgba(255,152,0,0.92)', color: '#fff', fontSize: 10, fontWeight: 700, padding: '1px 6px', borderRadius: 8, whiteSpace: 'nowrap' }}>
                  {name === 'Sunrise' ? '🌅' : '🌇'} {name} {formatSolarTime(l.time)} ({l.side})
                </div>
              </Html>
            ) : null
          )}
        </>
      )}
    </>
  );
}

/** Sunrise/sunset in solar time (hours) from the SAME sunPositionAtSolarTime the light uses, by bisection on the horizon crossing; null/null in polar day/night. */
function sunriseSunsetHours(latitude: number, doy: number): { rise: number | null; set: number | null } {
  const up = (t: number) => sunPositionAtSolarTime(latitude, doy, t).elevationDeg > 0;
  const cross = (a: number, b: number) => {
    let lo = a, hi = b;
    const upLo = up(lo);
    for (let i = 0; i < 20; i++) { const mid = (lo + hi) / 2; if (up(mid) === upLo) lo = mid; else hi = mid; }
    return (lo + hi) / 2;
  };
  let rise: number | null = null, set: number | null = null;
  for (let t = 0; t < 24; t += 0.25) {
    const a = up(t), b = up(t + 0.25);
    if (!a && b && rise === null) rise = cross(t, t + 0.25);
    if (a && !b && set === null) set = cross(t, t + 0.25);
  }
  return { rise, set };
}

/**
 * Cinematic camera for the shadow playback. The pose is a PURE FUNCTION of the simulated time (not of frames or wall-clock), so it is
 * identical at 1x/2x/4x, pauses with the clock and resumes exactly where it was. Orbit about the controls' own target: azimuth sweeps
 * ARC_SWEEP_DEG over 5:00 -> 19:00 (eased: starts and ends at rest), elevation breathes +-ELEV_SWING_DEG, radius is untouched (no zoom).
 * On Play the path is anchored to the CURRENT camera (offsets), so there is never a jump; any manual drag/zoom pauses playback.
 */
const CAM_FROM_HR = 5, CAM_TO_HR = 19, ARC_SWEEP_DEG = 180, ELEV_SWING_DEG = 8, ELEV_MIN_DEG = 18, ELEV_MAX_DEG = 80;
const camEase = (s: number) => s - (0.8 * Math.sin(2 * Math.PI * s)) / (2 * Math.PI); // monotonic, zero-ish speed at both ends
const camProgress = (hour: number) => Math.min(1, Math.max(0, (hour - CAM_FROM_HR) / (CAM_TO_HR - CAM_FROM_HR)));
const camTheta = (s: number) => (ARC_SWEEP_DEG * Math.PI / 180) * camEase(s);
const camElev = (s: number) => (ELEV_SWING_DEG * Math.PI / 180) * Math.sin(2 * Math.PI * s);
interface ShadowCamApi { restore: () => void }
function ShadowCameraPath({ playing, hour, hourRef, apiRef, onUserInteract }: { playing: boolean; hour: number; hourRef: React.MutableRefObject<number>; apiRef: React.MutableRefObject<ShadowCamApi | null>; onUserInteract: () => void }) {
  const camera = useThree((s) => s.camera);
  const controls = useThree((s) => s.controls) as unknown as { target: THREE.Vector3; update: () => void; addEventListener: (t: string, f: () => void) => void; removeEventListener: (t: string, f: () => void) => void } | null;
  const offs = useRef({ th: 0, el: 0, r: 1 });
  const startPose = useRef<{ pos: THREE.Vector3; target: THREE.Vector3 } | null>(null);
  const interactRef = useRef(onUserInteract);
  interactRef.current = onUserInteract;
  useEffect(() => {
    apiRef.current = {
      restore: () => {
        const p = startPose.current;
        if (!p || !controls) return;
        camera.position.copy(p.pos);
        controls.target.copy(p.target);
        controls.update();
      },
    };
    return () => { apiRef.current = null; };
  }, [camera, controls, apiRef]);
  // user grabs the camera -> stop automatic movement (the next Play re-anchors to wherever they left it)
  useEffect(() => {
    if (!controls) return;
    const stop = () => interactRef.current();
    controls.addEventListener('start', stop);
    return () => controls.removeEventListener('start', stop);
  }, [controls]);
  useEffect(() => {
    if (!playing || !controls) return;
    const d = camera.position.clone().sub(controls.target);
    const r = Math.max(1e-3, d.length());
    hourRef.current = hour;
    const s = camProgress(hour);
    if (s <= 0.0005 || !startPose.current) startPose.current = { pos: camera.position.clone(), target: controls.target.clone() };
    offs.current = { th: Math.atan2(d.x, d.z) - camTheta(s), el: Math.asin(Math.min(1, Math.max(-1, d.y / r))) - camElev(s), r };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing]);
  useFrame(() => {
    if (!playing || !controls) return;
    const s = camProgress(hourRef.current);
    const th = offs.current.th + camTheta(s);
    const lo = (ELEV_MIN_DEG * Math.PI) / 180, hi = (ELEV_MAX_DEG * Math.PI) / 180;
    const el = Math.min(hi, Math.max(lo, offs.current.el + camElev(s)));
    const r = offs.current.r;
    camera.position.set(controls.target.x + r * Math.cos(el) * Math.sin(th), controls.target.y + r * Math.sin(el), controls.target.z + r * Math.cos(el) * Math.cos(th));
    controls.update();
  });
  return null;
}

/** Soft radial falloff used as the sun's halo — white-hot centre fading through warm yellow/orange to transparent. Built once and shared. */
let sunGlowTexture: THREE.CanvasTexture | null = null;
function getSunGlowTexture(): THREE.CanvasTexture {
  if (sunGlowTexture) return sunGlowTexture;
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.08, 'rgba(255,248,215,0.95)');
  g.addColorStop(0.22, 'rgba(255,214,120,0.55)');
  g.addColorStop(0.5, 'rgba(255,160,50,0.18)');
  g.addColorStop(1, 'rgba(255,140,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  sunGlowTexture = new THREE.CanvasTexture(canvas);
  return sunGlowTexture;
}

/** Local solar time (decimal hours) as "9:15 AM"; `compact` drops the minutes for the arc's hourly ticks ("9 AM"). */
function formatSolarTime(hourDecimal: number, compact = false): string {
  const totalMin = Math.round(hourDecimal * 60);
  const h24 = Math.floor(totalMin / 60) % 24;
  const m = totalMin % 60;
  const suffix = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return compact ? `${h12} ${suffix}` : `${h12}:${String(m).padStart(2, '0')} ${suffix}`;
}

export type RenderMode = 'realistic' | 'wireframe' | 'xray';

type ObjectKind = 'roof' | 'wall' | 'panel' | 'obstacle' | 'shaft' | 'default';

/**
 * X-Ray per-kind opacity (design review feedback on the first X-Ray pass:
 * "should make the building transparent while keeping engineering objects
 * readable", not just apply one blanket transparency to everything). Roof
 * slab/walls read as a faint envelope; panels stay clearly visible but not
 * fully opaque; obstacles sit in between; anything untagged (MMS rails/legs/
 * bracing, foundations, walkways) is left at full visibility by design —
 * those are exactly the engineering objects X-Ray exists to reveal.
 */
const XRAY_OPACITY: Record<ObjectKind, number> = {
  roof: 0.22,
  wall: 0.25,
  panel: 0.8,
  obstacle: 0.5,
  // Vertical shafts stay see-through so the cables inside them read through the building shell.
  shaft: 0.4,
  default: 1,
};

/** Walks up from a mesh to the nearest ancestor (or itself) with `userData.objectKind` set — lets a handful of top-level wrapper groups (RoofMesh, WallSegmentsMesh, ObstacleGroup's visual mesh, PanelMesh's panel face) tag an entire subtree's intent without every individual leaf mesh needing its own tag. */
function resolveObjectKind(obj: THREE.Object3D): ObjectKind {
  let cur: THREE.Object3D | null = obj;
  while (cur) {
    const kind = (cur.userData as { objectKind?: ObjectKind })?.objectKind;
    if (kind) return kind;
    cur = cur.parent;
  }
  return 'default';
}

/**
 * Engineering visualization modes (PDF §12: "X-Ray should make roof, panels,
 * rails, legs, foundations, anchors, structures and obstacles visible
 * through semi-transparent surfaces"). Rather than threading a `renderMode`
 * prop into every mesh component's own material JSX (RoofMesh, PanelMesh,
 * BuildingMesh, ObstacleGroup, WallSegmentsMesh all define materials
 * independently), this walks the "xray-target" group's actual Three.js
 * materials after render and overrides them directly — one place to keep in
 * sync instead of five. Ground/sky/sun/compass objects live outside that
 * group on purpose, so satellite imagery and the sun sphere never get
 * wireframed/x-rayed along with the design objects (satellite dimming is
 * handled separately via SatelliteGround's own `opacity` prop).
 */
function RenderModeEffect({ mode }: { mode: RenderMode }) {
  const { scene } = useThree();
  useEffect(() => {
    const target = scene.getObjectByName('xray-target');
    if (!target) return;
    target.traverse((obj: any) => {
      if (!obj.material) return;
      const kind = resolveObjectKind(obj);
      const materials: (THREE.Material & { [k: string]: any })[] = Array.isArray(obj.material) ? obj.material : [obj.material];
      materials.forEach((m) => {
        if (m.userData.__origOpacity === undefined) {
          m.userData.__origOpacity = m.opacity;
          m.userData.__origTransparent = m.transparent;
          m.userData.__origWireframe = m.wireframe;
          m.userData.__origDepthWrite = m.depthWrite;
        }
        if (mode === 'wireframe') {
          m.wireframe = true;
          m.transparent = m.userData.__origTransparent;
          m.opacity = m.userData.__origOpacity;
          m.depthWrite = m.userData.__origDepthWrite;
        } else if (mode === 'xray') {
          const opacity = XRAY_OPACITY[kind];
          m.wireframe = false;
          m.transparent = opacity < 1;
          m.opacity = opacity;
          m.depthWrite = opacity >= 1;
        } else {
          m.wireframe = m.userData.__origWireframe ?? false;
          m.transparent = m.userData.__origTransparent ?? false;
          m.opacity = m.userData.__origOpacity ?? 1;
          m.depthWrite = m.userData.__origDepthWrite ?? true;
        }
        m.needsUpdate = true;
      });
    });
  });
  return null;
}

/**
 * Magnified Precision Placement Circle (Aeka 360-inspired requirement #4)
 * — a real magnifier, not a decorative icon: crops and scales the *actual
 * rendered pixels* of the live WebGL canvas around the cursor (the canvas
 * is created with `preserveDrawingBuffer: true` specifically so its buffer
 * can be read back like this), so it shows genuine roof/obstacle/panel/
 * grid detail at higher zoom, not a re-drawn approximation. Plain DOM
 * `<canvas>` positioned over the 3D view — outside the r3f `<Canvas>` tree,
 * since drawImage-from-another-canvas is a 2D Canvas API operation.
 */
function PrecisionMagnifier({
  sourceCanvas,
  screenPos,
  zoom = 3,
  size = 160,
}: {
  sourceCanvas: HTMLCanvasElement | null;
  screenPos: { x: number; y: number };
  zoom?: number;
  size?: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const magCanvas = canvasRef.current;
    const ctx = magCanvas?.getContext('2d');
    if (!ctx || !sourceCanvas || sourceCanvas.clientWidth === 0) return;
    const scaleX = sourceCanvas.width / sourceCanvas.clientWidth;
    const scaleY = sourceCanvas.height / sourceCanvas.clientHeight;
    const cropCssSize = size / zoom;
    const sx = (screenPos.x - cropCssSize / 2) * scaleX;
    const sy = (screenPos.y - cropCssSize / 2) * scaleY;
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, size, size);
    try {
      ctx.drawImage(sourceCanvas, sx, sy, cropCssSize * scaleX, cropCssSize * scaleY, 0, 0, size, size);
    } catch {
      // Source canvas not painted yet on the very first frame — next effect run fills it in.
    }
    ctx.strokeStyle = '#00e5ff';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(size / 2 - 10, size / 2);
    ctx.lineTo(size / 2 + 10, size / 2);
    ctx.moveTo(size / 2, size / 2 - 10);
    ctx.lineTo(size / 2, size / 2 + 10);
    ctx.stroke();
  });
  return (
    <canvas
      ref={canvasRef}
      width={size}
      height={size}
      style={{
        position: 'absolute',
        left: screenPos.x + 24,
        top: screenPos.y + 24,
        width: size,
        height: size,
        borderRadius: '50%',
        border: '2px solid #fff',
        boxShadow: '0 2px 12px rgba(0,0,0,0.5)',
        pointerEvents: 'none',
        zIndex: 20,
        background: '#0b1220',
      }}
    />
  );
}

/**
 * The OTHER faces of the active roof's group (a double-slope / Mangalore roof is stored as one roof record per face). They are drawn in
 * the active roof's frame so the whole roof reads as one building: each face's own local origin is its centroid, so it sits in a group
 * translated by the offset between the two centroids. Display only — no placement, drag or selection handlers; click the face's chip to
 * edit it.
 */
function SiblingRoofFace({
  face,
  activeOrigin,
  panels,
  tableStructures,
  tableRowCenterY,
  panelWidthM,
  panelHeightM,
  structureHeightM,
  showPanels,
  showFoundations,
  strings = [],
  showWiring = false,
  hideSurface = false,
}: {
  face: SolarDesignRoof;
  /** Draw only the panels / rigs (the roof surface is already drawn elsewhere, e.g. as the floor below or the look-only sloped roof). */
  hideSurface?: boolean;
  strings?: SolarDesignString[];
  showWiring?: boolean;
  activeOrigin: LatLng;
  panels: SolarDesignPanel[];
  tableStructures: SolarDesignStructure[];
  tableRowCenterY: Map<string, number[]>;
  panelWidthM: number;
  panelHeightM: number;
  structureHeightM: number;
  showPanels: boolean;
  showFoundations: boolean;
}) {
  const faceOrigin = useMemo(() => polygonCentroidLatLng(face.polygon), [face.polygon]);
  const local = useMemo(() => toLocalMeters(face.polygon, faceOrigin), [face.polygon, faceOrigin]);
  const offset = useMemo(() => toLocalMeters([faceOrigin], activeOrigin)[0], [faceOrigin, activeOrigin]);
  const thicknessM = Math.max(0.15, Number(face.parapet_height_m) || 0);
  const sloped = useMemo<SlopedRoof | undefined>(() => {
    const rt = (face.roof_type || 'flat_rcc') as RoofType;
    const slopeDeg = Number(face.tilt) || 0;
    if (rt === 'flat_rcc' || slopeDeg <= 2) return undefined;
    const az = Number(face.azimuth) || 0;
    const d = { x: Math.sin((az * Math.PI) / 180), y: Math.cos((az * Math.PI) / 180) };
    const maxProj = Math.max(...local.map((q) => q.x * d.x + q.y * d.y));
    const tanS = Math.tan((slopeDeg * Math.PI) / 180);
    return { baseY: thicknessM, rise: (x, y) => Math.max(0, tanS * (maxProj - (x * d.x + y * d.y))), roofType: rt, slopeDeg, downAzimuthDeg: az };
  }, [face.roof_type, face.tilt, face.azimuth, local, thicknessM]);
  const riseAt = (x: number, y: number) => (sloped ? sloped.rise(x, y) : 0);
  const structures = tableStructures.filter((st) => st.roof_id === face.id);
  /** World y where a wire meets a module of this slope: the same rule as the active face (surface height under the module + the edge's slope offset). */
  const faceWireY = (p: SolarDesignPanel, side: TerminalSide = 'low'): number => {
    const rise = (panelHeightM / 2) * Math.sin((Number(p.tilt) * Math.PI) / 180);
    const cy = p.structure_id && p.row_index != null ? tableRowCenterY.get(p.structure_id)?.[Number(p.row_index)] : undefined;
    const owner = p.structure_id ? structures.find((st) => st.id === p.structure_id) : undefined;
    const centerY = sloped
      ? owner && cy !== undefined
        ? cy + thicknessM + riseAt(Number(owner.x), Number(owner.y))
        : (cy ?? FLUSH_STANDOFF_M) + thicknessM + riseAt(Number(p.x), Number(p.y))
      : cy === undefined ? thicknessM + structureHeightM + rise : cy + thicknessM;
    return centerY + terminalSlopeOffsetM(side, panelHeightM, p.tilt) * Math.tan((Number(p.tilt) * Math.PI) / 180) - 0.03;
  };

  return (
    <group position={[offset.x, 0, -offset.y]}>
      {!hideSurface && <RoofMesh points={local} thicknessM={thicknessM} sloped={sloped} />}
      {showPanels &&
        structures.map((st) => (
          <StructureRig
            key={st.id}
            structure={st}
            panelWidthM={panelWidthM}
            panelHeightM={panelHeightM}
            offsetX={0}
            offsetY={0}
            baseY={thicknessM + riseAt(Number(st.x), Number(st.y))}
            surfaceRise={sloped ? riseAt : undefined}
            selected={false}
          />
        ))}
      {showPanels &&
        panels
          .filter((p) => p.roof_id === face.id)
          .map((p) => {
            const cy = p.structure_id && p.row_index != null ? tableRowCenterY.get(p.structure_id)?.[Number(p.row_index)] : undefined;
            const owner = p.structure_id ? structures.find((st) => st.id === p.structure_id) : undefined;
            const centerYM = sloped
              ? owner && cy !== undefined
                ? cy + thicknessM + riseAt(Number(owner.x), Number(owner.y))
                : (cy ?? FLUSH_STANDOFF_M) + thicknessM + riseAt(Number(p.x), Number(p.y))
              : cy === undefined ? undefined : cy + thicknessM;
            return (
              <PanelMesh
                key={p.id}
                x={Number(p.x)}
                z={-Number(p.y)}
                rotationDeg={Number(p.rotation)}
                tiltDeg={Number(p.tilt)}
                widthM={panelWidthM}
                heightM={panelHeightM}
                frontLegM={structureHeightM}
                baseYM={thicknessM}
                centerYM={centerYM}
                miniRails={sloped != null && !owner}
                selected={false}
              />
            );
          })}
      {/* The jumpers joining the modules of each string on THIS slope (they were only drawn for the active face, so the other slope looked unwired). */}
      {showWiring && showPanels && strings.length > 0 && (
        <StringChainLines
          strings={strings}
          panels={panels}
          roofId={face.id}
          wireY={faceWireY}
          sideOf={() => 'low'}
          panelHeightM={panelHeightM}
          panelWidthM={panelWidthM}
        />
      )}
    </group>
  );
}

const RoofDesigner3D = forwardRef<RoofDesigner3DHandle, Props>(function RoofDesigner3D(
  {
    roof,
    allRoofs = [],
    contextRoofs,
    obstacles,
    panels,
    panelWidthM,
    panelHeightM,
    latitude,
    structureHeightM,
    panelAzimuthDeg,
    selectedPanelIds,
    onSelectPanel,
    onMarqueeSelect,
    onMovePanels,
    limitPanelMove,
    panelsMovable = false,
    selectedStructureId,
    structures,
    placementMode,
    onPlaceCandidate,
    selectedObstacleIds,
    onSelectObstacle,
    onMoveObstacle,
    onDropObstacle,
    onResizeObstacle,
    onRotateObstacle,
    onRotatePanels,
    obstacleSurfaceFor,
    obstacleDrawMode = false,
    obstacleDraft = [],
    obstacleDraftOpen = false,
    onObstaclePoint,
    onObstacleDraftClose,
    cameraState,
    onCameraChange,
    selectedWallId,
    onSelectWall,
    inverters = [],
    equipment = [],
    selectedEquipmentId = null,
    onSelectEquipment,
    selectedInverterIds = [],
    onSelectInverter,
    onMoveInverter,
    inverterPlacementMode = false,
    routeDrawMode = false,
    onRoutePoint,
    onPlaceInverterCandidate,
    readOnly = false,
    setbackM = 0,
    startInWalk = false,
    heightPx = 480,
    floorElevationM = 0,
    floors = [],
    activeFloorId = null,
    cableRoutes = [],
    strings = [],
    cableTrays = [],
    conduits = [],
    designLat,
    designLng,
    irradianceAnalysis = null,
    loadShadeTimeline,
    shadeTimelineKey,
    surroundings = null,
    siteBuildings = [],
    selectedSiteBuildingId = null,
    onSelectSiteBuilding,
    onUpdateSiteBuilding,
    onDeleteSiteBuilding,
    siteBuildingDrawMode = false,
    siteBuildingDraft = [],
    onSiteBuildingPoint,
    onSiteBuildingDraftClose,
    siteBuildingsLocked = false,
    onEditBuildingHeight,
    onRefineBuildingHeights,
    refiningBuildingHeights = false,
    refineBuildingHeightsStatus = null,
    buildingShadows = true,
    belowShadows,
    onBuildingShadowsChange,
    onSwitchTo2D,
    heatMapVisible,
    heatMapPalette = 'irradiance',
    onHeatMapVisibleChange,
    irradianceStatus = null,
    onRecalculateIrradiance,
  },
  ref
) {
  // Design Studio V2 Phase 2 layer-visibility toolbar — a pure view concern,
  // kept local rather than threaded through the parent page as props.
  const [showObstacles, setShowObstacles] = useState(true);
  const [showSurroundings, setShowSurroundings] = useState(true);
  const [showSurroundingsDebug, setShowSurroundingsDebug] = useState(false);
  const [showSiteBuildings, setShowSiteBuildings] = useState(true);
  const [siteVertexDrag, setSiteVertexDrag] = useState(false);
  const [selectedBuildingId, setSelectedBuildingId] = useState<string | null>(null);
  const [heightDraft, setHeightDraft] = useState('');
  const [heightSaving, setHeightSaving] = useState(false);
  useEffect(() => {
    const sel = surroundings?.buildings.find((b) => b.id === selectedBuildingId);
    setHeightDraft(sel ? sel.heightM.toFixed(1) : '');
  }, [selectedBuildingId, surroundings]);
  const [showWiring, setShowWiring] = useState(true);
  const [showPanels, setShowPanels] = useState(true);
  const [showWalls, setShowWalls] = useState(true);
  const [showShadows, setShowShadows] = useState(true);
  const [showDimensions, setShowDimensions] = useState(false);
  const [showSatellite, setShowSatellite] = useState(true);
  const [showGrid, setShowGrid] = useState(true);
  const [showFoundations, setShowFoundations] = useState(true);
  /** Details overlays (shadow summary + roof/panel/sun/camera readout) — off by default, toggled by the "Info" chip. */
  const [showInfo, setShowInfo] = useState(false);
  /** Table structures by id, plus each one's panel-centre heights per row (panels on a table sit on one tilted plane). */
  const tableStructureById = useMemo(() => new Map((structures || []).filter((st) => st.layout === 'table').map((st) => [st.id, st])), [structures]);
  const tableRowCenterY = useMemo(() => {
    const out = new Map<string, number[]>();
    tableStructureById.forEach((st, id) => {
      const rows: number[] = [];
      tablePanelPositions(
        {
          rows: st.rows,
          panelsPerRow: st.panels_per_row,
          panelGapM: Number(st.panel_gap_m),
          tiltDeg: Number(st.tilt),
          frontLegM: Number(st.structure_height_m),
          railsCount: Number(st.rails_count) || 2,
          supportSpacingM: Number(st.support_spacing_m) || 2,
          bottomPoles: st.bottom_poles,
          members: st.members,
          kind: st.kind,
          config: st.config,
          topPoles: st.top_poles,
          flush: isFlushSupport(normalizeSupportType(st.support_type)),
        },
        panelWidthM,
        panelHeightM
      ).forEach((pos) => {
        rows[pos.rowIndex] = pos.centerY;
      });
      out.set(id, rows);
    });
    return out;
  }, [tableStructureById, panelWidthM, panelHeightM]);
  const [showHeatMapLocal, setShowHeatMapLocal] = useState(false);
  const showHeatMap = heatMapVisible ?? showHeatMapLocal;
  const setShowHeatMap = (v: boolean | ((prev: boolean) => boolean)) => {
    const next = typeof v === 'function' ? v(showHeatMap) : v;
    if (onHeatMapVisibleChange) onHeatMapVisibleChange(next);
    else setShowHeatMapLocal(next);
  };
  const [hoverIrradianceCell, setHoverIrradianceCell] = useState<IrradianceCell | null>(null);
  const [renderMode, setRenderMode] = useState<RenderMode>('realistic');
  // X-Ray exists specifically to reveal engineering structure hidden in Realistic mode
  // (design review feedback: "if I rotate the model underneath the panels, I should
  // immediately be able to see foundation pad locations...") — foundations default off
  // otherwise since they clutter the normal design view, so switching into X-Ray turns
  // them on rather than requiring a second manual toggle. Doesn't force them back off on
  // leaving X-Ray, in case the user explicitly wanted them on already.
  useEffect(() => {
    if (renderMode === 'xray') setShowFoundations(true);
  }, [renderMode]);
  const canvasElRef = useRef<HTMLCanvasElement | null>(null);
  const compassDomRef = useRef<HTMLDivElement | null>(null);
  const headingTextRef = useRef<HTMLSpanElement | null>(null);
  // drei's OrbitControls ref type is the full three-stdlib OrbitControls
  // instance; `any` here (same precedent as the DrawingManager ref in
  // SiteGoogleMap.tsx) avoids pulling in that type just to call the one
  // method (.reset()) actually used.
  const orbitControlsRef = useRef<any>(null);
  const threeCameraRef = useRef<THREE.Camera | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  /** Walk (first-person) mode — an extra camera mode next to OrbitControls; camera-only, never edits the design. */
  const [walkMode, setWalkMode] = useState(startInWalk);
  const walkInputRef = useRef(createWalkInput());
  const walkAreaRef = useRef<WalkArea>({ outline: [], colliders: [] });
  const walkDeckYRef = useRef(0);
  useImperativeHandle(ref, () => ({
    captureSnapshot: () => canvasElRef.current?.toDataURL('image/png') ?? null,
    captureView: async ({ view, month, hour, settleMs = 1100 }) => {
      if (view) setView(view);
      if (month != null) setMonth(month);
      if (hour != null) { setHour(hour); simHourRef.current = hour; }
      await new Promise((r) => setTimeout(r, settleMs));
      return canvasElRef.current?.toDataURL('image/png') ?? null;
    },
    focusOn: (x: number, y: number) => {
      const controls = orbitControlsRef.current;
      const camera = threeCameraRef.current;
      if (!controls || !camera) return;
      const worldTarget = new THREE.Vector3(x, 0, -y);
      const delta = worldTarget.clone().sub(controls.target);
      controls.target.copy(worldTarget);
      camera.position.add(delta);
      controls.update();
    },
    exportScene: async (format) => {
      const scene = sceneRef.current;
      const target = scene?.getObjectByName('xray-target');
      if (!target) throw new Error('3D scene not ready yet');
      if (format === 'obj') {
        const { OBJExporter } = await import('three/examples/jsm/exporters/OBJExporter.js');
        const text = new OBJExporter().parse(target);
        return new Blob([text], { type: 'text/plain' });
      }
      const { GLTFExporter } = await import('three/examples/jsm/exporters/GLTFExporter.js');
      const exporter = new GLTFExporter();
      return new Promise<Blob>((resolve, reject) => {
        exporter.parse(
          target,
          (result) => {
            if (format === 'glb') {
              resolve(new Blob([result as ArrayBuffer], { type: 'model/gltf-binary' }));
            } else {
              resolve(new Blob([JSON.stringify(result)], { type: 'model/gltf+json' }));
            }
          },
          (err) => reject(err),
          { binary: format === 'glb' }
        );
      });
    },
  }));

  // Measurement tool (Sprint 4): click point A, click point B, show the
  // distance between them — lets a designer verify a structure actually
  // fits without leaving the 3D view to check numbers elsewhere.
  const [measuring, setMeasuring] = useState(false);
  const [measurePoints, setMeasurePoints] = useState<[number, number, number][]>([]);

  /**
   * Box/marquee select (Phase 2A). A dedicated mode, not "always-on
   * left-drag" — OrbitControls already binds left-mouse-drag to camera
   * orbit, and having both fire on the same drag would fight each other
   * (the camera would spin while a marquee rectangle also appeared). While
   * this mode is on, OrbitControls is disabled (see `enabled={!selectMode}`
   * below) so left-drag is unambiguously "select" until the user turns it
   * back off, matching how `placementMode`/`measuring` already gate their
   * own click behavior instead of overloading the default click/drag.
   */
  const [selectMode, setSelectMode] = useState(false);
  const canvasWrapperRef = useRef<HTMLDivElement | null>(null);
  const marqueeStartRef = useRef<{ x: number; y: number; additive: boolean } | null>(null);
  const [marqueeRect, setMarqueeRect] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);

  // Wheel-over-canvas must never scroll the page (CAD-workspace interaction
  // model). three.js's own OrbitControls already calls preventDefault() on
  // wheel — but only `if (this.enabled)`, and it's intentionally disabled
  // during box-select mode and mid obstacle/panel-drag (see the OrbitControls
  // `enabled` prop below) to avoid fighting those gestures. In exactly those
  // states a wheel wouldn't be prevented by OrbitControls and would fall
  // through to scroll the page. This is a safety-net native listener (a
  // React onWheel prop can't reliably preventDefault() — React attaches
  // wheel/touch listeners as passive by default) on the wrapper, above the
  // canvas: OrbitControls' own preventDefault() (when enabled) already fires
  // first on the canvas itself, so this is only ever a no-op double-call in
  // the normal case, and the actual fix in the disabled-OrbitControls case.
  useEffect(() => {
    const el = canvasWrapperRef.current;
    if (!el) return;
    const handler = (e: WheelEvent) => {
      // Walk mode doesn't use the wheel (orbit zoom is off), so let it scroll the page.
      if ((e.target as HTMLElement | null)?.closest?.('[data-walk="overlay"]')) return;
      e.preventDefault();
    };
    el.addEventListener('wheel', handler, { passive: false });
    return () => el.removeEventListener('wheel', handler);
  }, []);

  /**
   * Magnified Precision Placement Circle (Aeka 360-inspired requirement
   * #4). Tracks the cursor's on-screen position (in canvas-wrapper pixels)
   * so PrecisionMagnifier below can crop/zoom the *actual rendered* WebGL
   * canvas around it — a real magnified view of the roof/obstacle/panel
   * geometry, not a decorative circle icon. Only rendered while an
   * obstacle/panel drag or placement-mode hover is active (see the
   * magnifier's own render condition further down), so it doesn't clutter
   * ordinary orbiting/viewing.
   */
  const [pointerScreenPos, setPointerScreenPos] = useState<{ x: number; y: number } | null>(null);

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!selectMode || placementMode || inverterPlacementMode || routeDrawMode || obstacleDrawMode || measuring) return;
    const rect = canvasWrapperRef.current?.getBoundingClientRect();
    if (!rect) return;
    // Capture so move/up are still received even if the drag exits the wrapper's bounds mid-gesture.
    e.currentTarget.setPointerCapture(e.pointerId);
    marqueeStartRef.current = {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
      additive: e.ctrlKey || e.metaKey || e.shiftKey,
    };
  };
  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const wrapperRect = canvasWrapperRef.current?.getBoundingClientRect();
    if (wrapperRect) setPointerScreenPos({ x: e.clientX - wrapperRect.left, y: e.clientY - wrapperRect.top });
    if (!marqueeStartRef.current) return;
    const rect = canvasWrapperRef.current?.getBoundingClientRect();
    if (!rect) return;
    const x1 = e.clientX - rect.left, y1 = e.clientY - rect.top;
    const { x: x0, y: y0 } = marqueeStartRef.current;
    // A small threshold before showing the rectangle avoids a rectangle
    // flashing in on what was really just a click-without-quite-zero-movement.
    if (Math.hypot(x1 - x0, y1 - y0) > 4) {
      setMarqueeRect({ x0, y0, x1, y1 });
    }
  };
  const handleCanvasPointerUp = () => {
    const start = marqueeStartRef.current;
    marqueeStartRef.current = null;
    if (!start || !marqueeRect) {
      setMarqueeRect(null);
      return;
    }
    const camera = threeCameraRef.current;
    const canvasEl = canvasElRef.current;
    if (camera && canvasEl) {
      const w = canvasEl.clientWidth, h = canvasEl.clientHeight;
      const minX = Math.min(marqueeRect.x0, marqueeRect.x1), maxX = Math.max(marqueeRect.x0, marqueeRect.x1);
      const minY = Math.min(marqueeRect.y0, marqueeRect.y1), maxY = Math.max(marqueeRect.y0, marqueeRect.y1);
      const v = new THREE.Vector3();
      const hits = panels
        .filter((p) => p.roof_id === roof.id)
        .filter((p) => {
          v.set(Number(p.x), 0.3, -Number(p.y));
          v.project(camera);
          if (v.z > 1) return false; // behind the camera
          const sx = (v.x * 0.5 + 0.5) * w;
          const sy = (-v.y * 0.5 + 0.5) * h;
          return sx >= minX && sx <= maxX && sy >= minY && sy <= maxY;
        })
        .map((p) => p.id);
      if (hits.length > 0) onMarqueeSelect?.(hits, start.additive);
    }
    setMarqueeRect(null);
  };

  /**
   * Free-hand obstacle drag: pressing down on an obstacle (ObstacleGroup's
   * onDragStart) arms this with its current position; the roof mesh's
   * onPointerMove (always active, not gated by placementMode — see
   * RoofMesh's onRoofPointerMove) then updates `x`/`y` live as the cursor
   * moves over the roof, and a window-level pointerup commits it — a plain
   * DOM listener rather than a mesh-local one, so releasing the mouse off
   * the roof surface (over the ground grid, etc.) still ends the drag
   * instead of leaving it stuck.
   */
  const [obstacleDrag, setObstacleDrag] = useState<{ id: string; startX: number; startY: number; x: number; y: number } | null>(null);
  const beginObstacleDrag = (id: string, x: number, y: number) => {
    if (isObstacleFixed(obstacles.find((o) => o.id === id))) return; // a fixed obstacle cannot be dragged
    dragPlaneYRef.current = isGroundObstacleId(id) ? groundY + 0.02 : null;
    setObstacleDrag({ id, startX: x, startY: y, x, y });
  };
  // A ground obstacle is dragged over the ground, where the roof mesh sees no pointer: follow the pointer on the ground plane directly.
  useEffect(() => {
    if (!obstacleDrag || !isGroundObstacleId(obstacleDrag.id)) return;
    const onMove = (ev: PointerEvent) => {
      const pos = screenToRoofPlane(ev.clientX, ev.clientY, groundY + 0.02);
      if (pos) setObstacleDrag((prev) => (prev ? { ...prev, x: pos.x, y: pos.y } : prev));
    };
    window.addEventListener('pointermove', onMove);
    return () => window.removeEventListener('pointermove', onMove);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [obstacleDrag !== null]);
  useEffect(() => {
    if (!obstacleDrag) return;
    const handleUp = () => {
      setObstacleDrag((current) => {
        if (current) {
          const movedM = Math.hypot(current.x - current.startX, current.y - current.startY);
          // Below this, treat it as a click-without-real-movement (already selected on pointerdown) rather than a move worth persisting.
          if (movedM > 0.05) onMoveObstacle?.(current.id, current.x, current.y);
        }
        return null;
      });
    };
    window.addEventListener('pointerup', handleUp);
    return () => window.removeEventListener('pointerup', handleUp);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [obstacleDrag !== null]);

  /**
   * Free-hand multi-panel drag (Phase 2B) — same idiom as obstacleDrag above:
   * pressing down on a panel (PanelMesh's onDragStart) arms this with every
   * panel that should move together (the whole current multi-selection if
   * the pressed panel is part of it, otherwise just that one panel) and its
   * start position; the roof mesh's onPointerMove updates the live anchor
   * position, and a window-level pointerup commits a single uniform
   * (dx,dy) delta for the whole group.
   */
  const [panelDrag, setPanelDrag] = useState<{ ids: string[]; startX: number; startY: number; x: number; y: number } | null>(null);
  const panelDragRef = useRef(panelDrag);
  useLayoutEffect(() => {
    panelDragRef.current = panelDrag;
  });
  const beginPanelDrag = (anchorId: string, x: number, y: number) => {
    // A panel on a table structure drags with its whole structure — rails/legs/foundations can't be left behind.
    const anchorStructureId = panels.find((p) => p.id === anchorId)?.structure_id;
    const tableAnchor = anchorStructureId ? tableStructureById.get(anchorStructureId) : undefined;
    const ids = tableAnchor
      ? panels.filter((p) => p.structure_id === anchorStructureId).map((p) => p.id)
      : selectedPanelIds.includes(anchorId) && selectedPanelIds.length > 1
      ? selectedPanelIds
      : [anchorId];
    setPanelDrag({ ids, startX: x, startY: y, x, y });
  };
  useEffect(() => {
    if (!panelDrag) return;
    const handleUp = () => {
      // Reported once, here: a state updater can run twice (React Strict Mode), which saved the move twice.
      const current = panelDragRef.current;
      setPanelDrag(null);
      if (current) {
        const movedM = Math.hypot(current.x - current.startX, current.y - current.startY);
        if (movedM > 0.05) onMovePanels?.(current.ids, current.x - current.startX, current.y - current.startY);
      }
    };
    window.addEventListener('pointerup', handleUp);
    return () => window.removeEventListener('pointerup', handleUp);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [panelDrag !== null]);

  /** Free-hand inverter drag — exact same idiom as obstacleDrag above. */
  const [inverterDrag, setInverterDrag] = useState<{ id: string; startX: number; startY: number; x: number; y: number } | null>(null);
  const beginInverterDrag = (id: string, x: number, y: number) => setInverterDrag({ id, startX: x, startY: y, x, y });
  useEffect(() => {
    if (!inverterDrag) return;
    const handleUp = () => {
      setInverterDrag((current) => {
        if (current) {
          const movedM = Math.hypot(current.x - current.startX, current.y - current.startY);
          if (movedM > 0.05) onMoveInverter?.(current.id, current.x, current.y);
        }
        return null;
      });
    };
    window.addEventListener('pointerup', handleUp);
    return () => window.removeEventListener('pointerup', handleUp);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inverterDrag !== null]);

  const [ghostPos, setGhostPos] = useState<{ x: number; y: number } | null>(null);
  /** Ghost for an inverter on a wall / the ground (the roof deck uses ghostPos). */
  const [inverterSpotGhost, setInverterSpotGhost] = useState<InverterSpot | null>(null);
  useEffect(() => {
    if (!placementMode) setGhostPos(null);
  }, [placementMode]);
  useEffect(() => {
    if (!inverterPlacementMode) {
      setGhostPos(null);
      setInverterSpotGhost(null);
    }
  }, [inverterPlacementMode]);
  useEffect(() => {
    if (!obstacleDrawMode && !siteBuildingDrawMode) setGhostPos(null);
  }, [obstacleDrawMode, siteBuildingDrawMode]);
  useEffect(() => {
    if (!measuring) setMeasurePoints([]);
  }, [measuring]);

  const [hour, setHour] = useState(12);
  const [month, setMonth] = useState(new Date().getMonth());
  const doy = useMemo(() => dayOfYear(new Date(Date.UTC(2026, month, 15))), [month]);
  const currentSun = useMemo(() => sunPositionAtSolarTime(latitude, doy, hour), [latitude, doy, hour]);

  // ── Shadows playback: 05:00 → 19:00 solar time ──────────────────────────────────────────────────────────────
  // ONE animation loop (effect keyed on `playing`, cancelled in its cleanup) advances the simulated time from REAL elapsed time, so the
  // speed multiplier never changes accuracy. The same `hour` drives the light, the sun marker/arc, the caption and the heat-map frame.
  // Nothing calls the API per frame: the whole day's shading is fetched once (timeline) and indexed.
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<1 | 2 | 4>(1);
  // Once the user plays/scrubs, the heat-map follows the simulated time; before that the existing analysis heat-map is untouched.
  const [timeTouched, setTimeTouched] = useState(false);
  const speedRef = useRef(speed);
  speedRef.current = speed;
  const hourRef = useRef(hour);
  hourRef.current = hour;
  const PLAY_FROM_HR = 5, PLAY_TO_HR = 19, SIM_HOURS_PER_SECOND = 0.5; // 1x = 28 s for the whole day
  const simHourRef = useRef(hour); // exact simulated time, updated every animation frame (state only commits ~30x/s) — drives the camera path
  const shadowCamApiRef = useRef<ShadowCamApi | null>(null);
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let last = performance.now();
    let sim = hourRef.current;
    let lastCommit = 0;
    const tick = (now: number) => {
      // Simulated time = REAL elapsed time x speed, so a slow frame (weak GPU, busy tab) never makes playback lag. Only a long stall (a
      // sleeping/hidden tab, > 2 s) is capped so the sun doesn't leap across the day when the tab wakes.
      const dt = Math.min(2, (now - last) / 1000);
      last = now;
      sim += dt * SIM_HOURS_PER_SECOND * speedRef.current;
      simHourRef.current = Math.min(sim, PLAY_TO_HR);
      if (sim >= PLAY_TO_HR) {
        setHour(PLAY_TO_HR);
        setPlaying(false); // reached 7:00 PM: stop; Play again replays from 5:00 AM
        return;
      }
      if (now - lastCommit >= 100) { // React (clock text, slider, heat-map frame) at 10 Hz; the light and its shadow follow the exact time every frame (SunLight `live`)
        lastCommit = now;
        setHour(sim);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing]);
  // React only commits at 10 Hz during playback: when it stops, land exactly where the live sun stopped, so pausing never nudges the shadow back.
  const wasPlayingRef = useRef(false);
  useEffect(() => {
    if (wasPlayingRef.current && !playing) {
      const exact = Math.min(PLAY_TO_HR, Math.max(PLAY_FROM_HR, simHourRef.current));
      setHour(exact);
    }
    wasPlayingRef.current = playing;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing]);
  const handleHourChange = (nextHour: number) => {
    setPlaying(false); // moving the slider by hand pauses playback
    setTimeTouched(true);
    setHour(nextHour);
    simHourRef.current = nextHour;
  };
  const handleMonthChange = (nextMonth: number) => {
    setTimeTouched(true);
    setMonth(nextMonth);
  };
  const handlePlayPause = () => {
    if (playing) return setPlaying(false);
    if (hourRef.current >= PLAY_TO_HR - 1e-6) { shadowCamApiRef.current?.restore(); setHour(PLAY_FROM_HR); simHourRef.current = PLAY_FROM_HR; } // replay from the initial view
    setTimeTouched(true);
    setShowShadows(true); // Play implies the shadow visualisation
    setPlaying(true);
  };
  const handleReset = () => {
    setPlaying(false);
    shadowCamApiRef.current?.restore();
    setTimeTouched(true);
    setHour(PLAY_FROM_HR);
    simHourRef.current = PLAY_FROM_HR;
  };

  // Whole-day shading, fetched ONCE per (month, geometry) while Shadows is on, then reused for every frame.
  const timelineCache = useRef(new Map<string, ShadeTimeline>());
  const [timeline, setTimeline] = useState<ShadeTimeline | null>(null);
  const [timelineError, setTimelineError] = useState(false);
  useEffect(() => {
    if (!showShadows || !loadShadeTimeline) return;
    const key = `${month}|${shadeTimelineKey}`;
    const hit = timelineCache.current.get(key);
    if (hit) { setTimeline(hit); setTimelineError(false); return; }
    let cancelled = false;
    loadShadeTimeline(month)
      .then((t) => {
        if (cancelled || !t) return;
        timelineCache.current.set(key, t);
        if (timelineCache.current.size > 6) timelineCache.current.delete(timelineCache.current.keys().next().value as string);
        setTimeline(t);
        setTimelineError(false);
      })
      .catch(() => !cancelled && setTimelineError(true));
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showShadows, month, shadeTimelineKey]);

  const frameIndex = timeline && timeline.frames.length > 0
    ? Math.max(0, Math.min(timeline.frames.length - 1, Math.round((hour - timeline.frames[0].timeHr) / Math.max(1e-6, (timeline.frames[1]?.timeHr ?? timeline.frames[0].timeHr + 0.25) - timeline.frames[0].timeHr))))
    : -1;
  const frame = timeline && frameIndex >= 0 ? timeline.frames[frameIndex] : null;
  // roof grid cell nearest to each panel (computed once per timeline/panel set), then per-frame lookups are O(panels)
  const panelCell = useMemo(() => {
    if (!timeline) return [] as number[];
    const roofPanels = panels.filter((p) => p.roof_id === roof.id);
    return roofPanels.map((p) => {
      let best = -1, bd = Infinity;
      timeline.cells.forEach((c, i) => { const d = (c.x - Number(p.x)) ** 2 + (c.y - Number(p.y)) ** 2; if (d < bd) { bd = d; best = i; } });
      return best;
    });
  }, [timeline, panels, roof.id]);
  const frameStats = useMemo(() => {
    if (!timeline || !frame) return null;
    let usable = 0, blocked = 0, max = 0, min = Infinity;
    timeline.cells.forEach((c, i) => {
      if (c.obstructed) return;
      usable++;
      if (frame.blocked[i] === '1') blocked++;
      const v = frame.directWm2[i] + frame.diffuseWm2[i];
      if (v > max) max = v;
      if (v < min) min = v;
    });
    const panelsShaded = panelCell.filter((ci) => ci >= 0 && frame.blocked[ci] === '1').length;
    return { usable, blocked, max, min: min === Infinity ? 0 : min, panelsShaded, panelsTotal: panelCell.length };
  }, [timeline, frame, panelCell]);
  // The same data as an IrradianceAnalysis, so the existing heat-map mesh draws it unchanged. Null at night (nothing to colour).
  const timelineAnalysis = useMemo<IrradianceAnalysis | null>(() => {
    if (!timeline || !frame || !frameStats || (frame.referenceWm2 ?? frameStats.max) <= 0) return null;
    const cells: IrradianceCell[] = timeline.cells.map((c, i) => ({
      x: c.x, y: c.y, lat: 0, lng: 0,
      irradianceWm2: frame.directWm2[i] + frame.diffuseWm2[i],
      directWm2: frame.directWm2[i], diffuseWm2: frame.diffuseWm2[i],
      shadowFactor: frame.blocked[i] === '1' ? 1 : 0,
      ...(c.obstructed ? { obstructed: true } : {}),
    }));
    return {
      id: 'timeline', design_id: '', roof_id: roof.id, analysis_type: 'instant', data_source: 'timeline', grid_cell_size_m: timeline.gridCellSizeM,
      latitude: 0, longitude: 0, cells, // reference = what an UNSHADED point would receive now, so an all-shaded roof at dusk reads as shaded (not as 'best available')
      stats: { min: frameStats.min, max: frame.referenceWm2 ?? frameStats.max, avg: 0, metric: 'irradianceWm2' },
    } as IrradianceAnalysis;
  }, [timeline, frame, frameStats, roof.id]);
  // While Shadows is on and the user has played/scrubbed, the heat-map shows the instantaneous shading for the simulated time.
  const timelineActive = timeTouched && showShadows && showHeatMap && !!timeline;
  const heatAnalysis: IrradianceAnalysis | null = timelineActive ? timelineAnalysis : irradianceAnalysis;
  const sunTimes = useMemo(() => sunriseSunsetHours(latitude, doy), [latitude, doy]);

  const origin: LatLng = useMemo(() => polygonCentroidLatLng(roof.polygon), [roof.polygon]);
  const roofLocal = useMemo(() => toLocalMeters(roof.polygon, origin), [roof.polygon, origin]);
  // roof.elevation is this roof's own height above its floor's slab (e.g. a
  // parapet upstand); floorElevationM (Design Studio Floors Phase 1) is that
  // floor's own slab height above the design's true ground datum — the
  // ground plane needs to sit the SUM of both below the roof, not just the
  // roof's own elevation, or a terrace/penthouse roof would render as if it
  // were standing directly on the ground.
  // An open ground plot has no building under it: it IS the ground (a thin pad), so there is no height to drop and no parapet.
  const isGround = isGroundRoof(roof);
  const buildingHeightM = isGround ? 0 : (Number(roof.elevation) > 0 ? Number(roof.elevation) : 3.2) + Math.max(0, floorElevationM);
  const roofThicknessM = isGround ? 0.05 : Math.max(0.15, Number(roof.parapet_height_m) || 0.15);

  // Walk mode: what the walker may stand on / not walk into, in world x/z. Only built while walking.
  // Roof outline (inset by the walker, which also keeps them off the parapet), tall obstacles, roof-deck inverters and panels.
  const walkArea = useMemo<WalkArea>(() => {
    if (!walkMode) return { outline: [], colliders: [] };
    const colliders: WalkCollider[] = [];
    for (const o of obstacles) {
      if (o.roof_id && o.roof_id !== roof.id) continue;
      const h = Number(o.height) || 0.6;
      if (!obstacleBlocks(o.type, h)) continue;
      if (Array.isArray(o.geometry) && o.geometry.length >= 3) {
        colliders.push({ kind: 'poly', pts: toLocalMeters(o.geometry, origin).map((pt) => ({ x: pt.x, z: -pt.y })) });
        continue;
      }
      const g = o.geometry as { lat: number; lng: number };
      if (g?.lat == null) continue;
      const [local] = toLocalMeters([{ lat: g.lat, lng: g.lng }], origin);
      colliders.push(obbCollider(local.x, -local.y, Number(o.width) || 0.6, Number(o.length) || 0.6, Number(o.rotation_deg) || 0));
    }
    for (const inv of inverters) {
      if ((inv.roof_id && inv.roof_id !== roof.id) || (inv.location_kind || 'roof') !== 'roof') continue;
      colliders.push(obbCollider(Number(inv.x), -Number(inv.y), Number(inv.width_m), Number(inv.depth_m), Number(inv.rotation_deg) || 0));
    }
    for (const p of panels) {
      if (p.roof_id !== roof.id) continue;
      // footprint depth of a tilted panel is its height * cos(tilt)
      const depth = (p.height_m ?? panelHeightM) * Math.cos(((Number(p.tilt) || 0) * Math.PI) / 180);
      colliders.push(obbCollider(Number(p.x), -Number(p.y), p.width_m ?? panelWidthM, depth, Number(p.rotation) || 0));
    }
    return { outline: roofLocal.map((pt) => ({ x: pt.x, z: -pt.y })), colliders };
  }, [walkMode, obstacles, inverters, panels, roof.id, roofLocal, origin, panelWidthM, panelHeightM]);
  walkAreaRef.current = walkArea;
  walkDeckYRef.current = roofThicknessM;

  /** Sloping roof (shed / Mangalore tile): the roof plane, and the height of its surface above the eave at any plan point — everything standing on the roof is lifted by this. */
  const slopedRoof = useMemo<SlopedRoof | undefined>(() => {
    const rt = (roof.roof_type || 'flat_rcc') as RoofType;
    const slopeDeg = Number(roof.tilt) || 0;
    if (rt === 'flat_rcc' || slopeDeg <= 2) return undefined;
    const az = Number(roof.azimuth) || 0;
    const d = { x: Math.sin((az * Math.PI) / 180), y: Math.cos((az * Math.PI) / 180) };
    const maxProj = Math.max(...roofLocal.map((q) => q.x * d.x + q.y * d.y));
    const tanS = Math.tan((slopeDeg * Math.PI) / 180);
    return { baseY: roofThicknessM, rise: (x, y) => Math.max(0, tanS * (maxProj - (x * d.x + y * d.y))), roofType: rt, slopeDeg, downAzimuthDeg: az };
  }, [roof.roof_type, roof.tilt, roof.azimuth, roofLocal, roofThicknessM]);
  const riseAt = (x: number, y: number): number => (slopedRoof ? slopedRoof.rise(x, y) : 0);

  /** The other faces of this roof's group (double slope / Mangalore): drawn with the active face so the whole roof reads as one building. */
  const siblingFaces = useMemo(
    () => (roof.roof_group_id ? (allRoofs || []).filter((r) => r.id !== roof.id && r.roof_group_id === roof.roof_group_id && r.polygon.length >= 3) : []),
    [allRoofs, roof.id, roof.roof_group_id]
  );

  /**
   * Surface height at a plan point for a cable, across ALL faces of a ridged roof: each point is lifted by the face it lies on (nearest
   * face when it sits on the outline), not by the active face's plane — which keeps rising past the ridge and flings the wire into the air.
   */
  const cableRiseAt = useMemo(() => {
    // Each face has its own slab thickness (parapet height): a cable on a face sits on THAT face's surface, not the active face's.
    const thick = (f: { parapet_height_m?: number | string | null }) => Math.max(0.15, Number(f.parapet_height_m) || 0.15) - roofThicknessM;
    const surfaces = [
      { poly: roofLocal, rise: slopedRoof ? slopedRoof.rise : (_x: number, _y: number) => 0 },
      ...siblingFaces.map((f) => {
        const poly = toLocalMeters(f.polygon, origin);
        const slope = Number(f.tilt) || 0;
        const flat = (f.roof_type || 'flat_rcc') === 'flat_rcc' || slope <= 2;
        const az = Number(f.azimuth) || 0;
        const d = { x: Math.sin((az * Math.PI) / 180), y: Math.cos((az * Math.PI) / 180) };
        const maxProj = Math.max(...poly.map((q) => q.x * d.x + q.y * d.y));
        const tanS = Math.tan((slope * Math.PI) / 180);
        const dt = thick(f);
        return { poly, rise: (x: number, y: number) => dt + (flat ? 0 : Math.max(0, tanS * (maxProj - (x * d.x + y * d.y)))) };
      }),
    ];
    const distTo = (poly: { x: number; y: number }[], x: number, y: number) => {
      if (pointInPolygonLocal({ x, y }, poly)) return 0;
      let best = Infinity;
      for (let i = 0; i < poly.length; i++) {
        const a = poly[i], b = poly[(i + 1) % poly.length];
        const abx = b.x - a.x, aby = b.y - a.y, l2 = abx * abx + aby * aby;
        const t = l2 < 1e-12 ? 0 : Math.max(0, Math.min(1, ((x - a.x) * abx + (y - a.y) * aby) / l2));
        best = Math.min(best, Math.hypot(x - (a.x + t * abx), y - (a.y + t * aby)));
      }
      return best;
    };
    return (x: number, y: number): number => {
      let bestD = Infinity, rise = 0;
      for (const s of surfaces) {
        const d = distTo(s.poly, x, y);
        if (d < bestD - 1e-6) { bestD = d; rise = s.rise(x, y); }
      }
      return rise;
    };
  }, [roofLocal, slopedRoof, siblingFaces, origin, roofThicknessM]);

  /**
   * One footprint per floor, for StackedBuildingMesh — each OTHER floor's
   * roof polygon projected through the SAME origin as the active roof (not
   * each roof's own centroid), so a smaller/offset upper floor (a penthouse
   * that only covers half the floor below, say) renders inset at its real
   * position in the stack instead of being re-centered on itself. A floor
   * with more than one roof section uses its first one; a floor with none
   * yet falls back to the active roof's own shape.
   */
  const roofPointsByFloorId = useMemo(() => {
    const map = new Map<string, { x: number; y: number }[]>();
    for (const r of allRoofs) {
      if (!r.floor_id || map.has(r.floor_id) || isGroundRoof(r)) continue;
      // A double-slope / Mangalore roof is stored as two half faces; the building body below it is the whole outline.
      const outline = r.roof_group_id && r.full_polygon && r.full_polygon.length >= 3 ? r.full_polygon : r.polygon;
      map.set(r.floor_id, toLocalMeters(outline, origin));
    }
    return map;
  }, [allRoofs, origin]);
  /** Whole-building outline for the active roof (the full roof, not just the active slope face). */
  const buildingFootprintLocal = useMemo(
    () => (roof.roof_group_id && roof.full_polygon && roof.full_polygon.length >= 3 ? toLocalMeters(roof.full_polygon, origin) : roofLocal),
    [roof.roof_group_id, roof.full_polygon, origin, roofLocal]
  );

  const groundFloorId = floors.find((f) => f.floor_index === 0)?.id ?? null;
  const resolvedActiveFloorId = activeFloorId ?? groundFloorId;
  /** A roof on a floor ABOVE the one being viewed isn't part of the building at this level, so its walls / slopes / panels are not drawn. */
  const activeFloorIndexForView = floors.find((f) => f.id === resolvedActiveFloorId)?.floor_index ?? null;
  /** Inverters / equipment are drawn only while their own floor is the one being viewed (nothing from the floors above OR below shows up while you work on a floor). */
  const objectOnOtherFloor = (roofId?: string | null) => {
    if (!roofId || roofId === roof.id || !resolvedActiveFloorId) return false;
    const r = allRoofs.find((rr) => rr.id === roofId);
    if (!r) return false;
    return (r.floor_id || groundFloorId) !== resolvedActiveFloorId;
  };
  const roofOnHigherFloor = (r: SolarDesignRoof) => {
    if (activeFloorIndexForView === null) return false;
    const fl = floors.find((f) => f.id === (r.floor_id || groundFloorId));
    return !!fl && fl.floor_index > activeFloorIndexForView;
  };

  /** Re-projects a design-shared-local {x,y} (origin = the design's own lat/lng) into this roof's local frame (origin = this roof's own centroid) — the inverse of the backend's projectToDesignLocal, needed because CableTray/Conduit/CableRoute points aren't roof-local like everything else rendered here. */
  const projectDesignLocalToRoofLocal = (p: { x: number; y: number }): { x: number; y: number } => {
    if (designLat == null || designLng == null) return p;
    const [latlng] = toLatLng([p], { lat: designLat, lng: designLng });
    const [local] = toLocalMeters([latlng], origin);
    return local;
  };

  /** Inverse of the above: a point clicked in this roof's local frame -> design-shared-local metres (what cable routes store). */
  const roofLocalToDesignLocal = (p: { x: number; y: number }): { x: number; y: number } => {
    if (designLat == null || designLng == null) return p;
    const [latlng] = toLatLng([p], origin);
    const [local] = toLocalMeters([latlng], { lat: designLat, lng: designLng });
    return local;
  };
  const emitRoutePoint = (x: number, y: number, z: number) => {
    const d = roofLocalToDesignLocal({ x, y });
    onRoutePoint?.(d.x, d.y, z);
  };

  /** The portion of one cable route's points that falls on the active floor, plus flags for whether the route continues onto another floor at either end (so a transition marker can be drawn there). Points are already in this roof's local frame. */
  const visibleCableRoutes = useMemo(() => {
    if (resolvedActiveFloorId == null) return [];
    return cableRoutes
      .map((r) => {
        const raw = (r.route_points || []).map((p) => ({ ...projectDesignLocalToRoofLocal(p), z: Number(p.z) || 0, floorId: p.floor_id }));
        const onRoofLevel = (z: number) => z >= buildingHeightM - 0.01;
        const sloping = !!slopedRoof || siblingFaces.length > 0;
        // On a sloping roof the roof-level part of a cable follows the slope. A straight chord between two points of a ridged roof would cut
        // UNDER the ridge (through the building), so a roof-level run is cut into short pieces that each sit on the surface below them.
        const pts: Array<{ x: number; y: number; z: number; floorId: any }> = [];
        raw.forEach((p, i) => {
          if (sloping && i > 0 && onRoofLevel(raw[i - 1].z) && onRoofLevel(p.z)) {
            const a = raw[i - 1];
            const len = Math.hypot(p.x - a.x, p.y - a.y);
            const n = Math.min(80, Math.floor(len / 0.25));
            for (let k = 1; k < n; k++) {
              const t = k / n;
              const x = a.x + (p.x - a.x) * t, y = a.y + (p.y - a.y) * t, z0 = a.z + (p.z - a.z) * t;
              pts.push({ x, y, z: z0 + cableRiseAt(x, y), floorId: p.floorId });
            }
          }
          pts.push({ x: p.x, y: p.y, z: onRoofLevel(p.z) ? p.z + cableRiseAt(p.x, p.y) : p.z, floorId: p.floorId });
        });
        const onFloor = pts.filter((p) => (p.floorId || groundFloorId) === resolvedActiveFloorId);
        if (onFloor.length === 0) return null;
        const firstIdx = pts.indexOf(onFloor[0]);
        const lastIdx = pts.indexOf(onFloor[onFloor.length - 1]);
        return {
          route: r,
          points: onFloor,
          // Routes the multi-floor router produced (they carry a breakdown) are drawn at their real heights across every floor they pass.
          points3: r.route_breakdown ? pts : null,
          continuesBelow: firstIdx > 0,
          continuesAbove: lastIdx < pts.length - 1,
        };
      })
      .filter((v): v is NonNullable<typeof v> => v !== null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cableRoutes, resolvedActiveFloorId, groundFloorId, origin, designLat, designLng, slopedRoof, siblingFaces, buildingHeightM, cableRiseAt]);

  const visibleCableTrays = useMemo(
    () => cableTrays.filter((t) => t.floor_id === resolvedActiveFloorId).map((t) => {
      // A tray the router laid on the roof carries the roof-level height in its points: draw it on the roof surface (following a slope,
      // in short pieces like the cables), just under the cables. Older / hand-made trays have no height and keep the fixed level.
      const raw = t.route_points.map((p) => ({ ...projectDesignLocalToRoofLocal(p), z: Number((p as any).z) }));
      const onRoof = (z: number) => Number.isFinite(z) && z >= buildingHeightM - 0.01;
      const yAt = (x: number, y: number, z: number) => roofThicknessM + 0.1 + (z + cableRiseAt(x, y) - buildingHeightM) - 0.04; // same level rule as routeYOf (declared further down)
      const points: Array<{ x: number; y: number; y3?: number }> = [];
      raw.forEach((p, i) => {
        if (!onRoof(p.z)) { points.push({ x: p.x, y: p.y }); return; }
        if (i > 0 && onRoof(raw[i - 1].z)) {
          const a = raw[i - 1];
          const n = Math.min(80, Math.floor(Math.hypot(p.x - a.x, p.y - a.y) / 0.25));
          for (let k = 1; k < n; k++) {
            const x = a.x + ((p.x - a.x) * k) / n, y = a.y + ((p.y - a.y) * k) / n;
            points.push({ x, y, y3: yAt(x, y, a.z) });
          }
        }
        points.push({ x: p.x, y: p.y, y3: yAt(p.x, p.y, p.z) });
      });
      return { tray: t, points };
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cableTrays, resolvedActiveFloorId, origin, designLat, designLng, buildingHeightM, roofThicknessM, cableRiseAt]
  );
  const visibleConduits = useMemo(
    () => conduits.filter((c) => c.floor_id === resolvedActiveFloorId).map((c) => ({ conduit: c, points: c.route_points.map(projectDesignLocalToRoofLocal) })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [conduits, resolvedActiveFloorId, origin, designLat, designLng]
  );

  /** Mouse-resize drag of the selected obstacle's handles. */
  const [resizeDrag, setResizeDrag] = useState<{ id: string; axis: 'size' | 'height'; width: number; length: number; height: number } | null>(null);
  const resizeCtx = useRef<{ cx: number; cy: number; rotDeg: number; base: { width: number; length: number; height: number } } | null>(null);
  const resizeDragRef = useRef(resizeDrag);
  resizeDragRef.current = resizeDrag;
  const resizeCb = useRef(onResizeObstacle);
  resizeCb.current = onResizeObstacle;
  const beginResize = (id: string, axis: 'size' | 'height', cx: number, cy: number, rotDeg: number, base: { width: number; length: number; height: number }) => {
    if (isObstacleFixed(obstacles.find((o) => o.id === id))) return;
    resizeCtx.current = { cx, cy, rotDeg, base };
    dragPlaneYRef.current = isGroundObstacleId(id) ? groundY + 0.02 : null;
    setResizeDrag({ id, axis, ...base });
  };

  /** Mouse rotation of the selected obstacle: `deg` is the live angle (same convention as rotation_deg), `baseDeg` where it started, (cx, cy) the fixed pivot in roof-local metres. */
  const [rotateDrag, setRotateDrag] = useState<{ id: string; deg: number; baseDeg: number; cx: number; cy: number } | null>(null);
  const rotateDragRef = useRef(rotateDrag);
  rotateDragRef.current = rotateDrag;
  const rotateCb = useRef(onRotateObstacle);
  rotateCb.current = onRotateObstacle;
  const beginRotate = (id: string, cx: number, cy: number, baseDeg: number) => {
    if (isObstacleFixed(obstacles.find((o) => o.id === id))) return;
    dragPlaneYRef.current = isGroundObstacleId(id) ? groundY + 0.02 : null;
    setRotateDrag({ id, deg: baseDeg, baseDeg, cx, cy });
  };
  /** Mouse rotation of the selected panel(s): `deltaDeg` is the live turn, (cx, cy) the fixed pivot (selection centre) in roof-local metres. */
  const [panelRotateDrag, setPanelRotateDrag] = useState<{ ids: string[]; deltaDeg: number; cx: number; cy: number } | null>(null);
  const panelRotateDragRef = useRef(panelRotateDrag);
  panelRotateDragRef.current = panelRotateDrag;
  const rotatePanelsCb = useRef(onRotatePanels);
  rotatePanelsCb.current = onRotatePanels;
  /** Geometry is being edited (drag/resize) or the shown analysis is stale/recalculating: dim the colours and say so. Purely visual — nothing here gates editing. */
  const heatMapEditing = !!(obstacleDrag || panelDrag || inverterDrag || resizeDrag || rotateDrag || panelRotateDrag);
  const heatMapDimmed = heatMapEditing || irradianceStatus != null;

  /** Screen → roof-local metres, by casting the pointer ray onto the horizontal plane at the roof-top height (world x = east, world -z = north — same convention as RoofMesh's pointer events). */
  /** Height of the plane the pointer is projected onto while an obstacle is dragged / rotated / resized: the roof top, or the ground for an obstacle standing on the ground. */
  const dragPlaneYRef = useRef<number | null>(null);
  /** How far an obstacle's base sits below the roof-based default, for ground obstacles (0 on the roof). */
  const groundObstacleDy = () => groundY - 0.1;
  const isGroundObstacleId = (id: string) => (() => { const ob = obstacles.find((o) => o.id === id); return !!ob && isGroundObstacle(ob); })();
  const screenToRoofPlane = (clientX: number, clientY: number, planeY?: number): { x: number; y: number } | null => {
    const cam = threeCameraRef.current;
    const el = canvasElRef.current;
    if (!cam || !el) return null;
    const r = el.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, cam);
    const hit = new THREE.Vector3();
    return ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -(planeY ?? dragPlaneYRef.current ?? roofThicknessM)), hit) ? { x: hit.x, y: -hit.z } : null;
  };

  // Drives the resize handles: width/length from where the pointer meets the roof-top plane (in the obstacle's own rotated axes, symmetric about its centre); height from where the pointer ray meets a vertical plane facing the camera through the obstacle.
  useEffect(() => {
    if (!resizeDrag) return;
    const ctx = resizeCtx.current;
    if (!ctx) return;
    const snap = (v: number) => Math.round(v * 20) / 20;
    const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
    const onMove = (ev: PointerEvent) => {
      const axis = resizeDragRef.current?.axis;
      if (!axis) return;
      if (axis === 'height') {
        const cam = threeCameraRef.current;
        const el = canvasElRef.current;
        if (!cam || !el) return;
        const r = el.getBoundingClientRect();
        const ndc = new THREE.Vector2(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
        const ray = new THREE.Raycaster();
        ray.setFromCamera(ndc, cam);
        const px = ctx.cx;
        const pz = -ctx.cy;
        const normal = new THREE.Vector3(cam.position.x - px, 0, cam.position.z - pz);
        if (normal.lengthSq() < 1e-6) return;
        normal.normalize();
        const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, new THREE.Vector3(px, 0, pz));
        const hit = new THREE.Vector3();
        if (!ray.ray.intersectPlane(plane, hit)) return;
        const height = snap(clamp(hit.y - 0.12 - (isGroundObstacleId(resizeDragRef.current?.id ?? '') ? groundObstacleDy() : 0), 0.1, 30));
        setResizeDrag((d) => (d ? { ...d, height } : d));
      } else {
        const pos = screenToRoofPlane(ev.clientX, ev.clientY);
        if (!pos) return;
        const dx = pos.x - ctx.cx;
        const dy = pos.y - ctx.cy;
        const th = (ctx.rotDeg * Math.PI) / 180;
        const lx = dx * Math.cos(th) + dy * Math.sin(th);
        const lz = dx * Math.sin(th) - dy * Math.cos(th);
        setResizeDrag((d) => (d ? { ...d, width: snap(clamp(2 * Math.abs(lx), 0.2, 100)), length: snap(clamp(2 * Math.abs(lz), 0.2, 100)) } : d));
      }
    };
    const onUp = () => {
      const d = resizeDragRef.current;
      setResizeDrag(null);
      if (!d) return;
      const b = ctx.base;
      const patch: ObstacleResizePatch = {};
      if (d.axis === 'size' && Math.abs(d.width - b.width) > 0.01) patch.width = d.width;
      if (d.axis === 'size' && Math.abs(d.length - b.length) > 0.01) patch.length = d.length;
      if (d.axis === 'height' && Math.abs(d.height - b.height) > 0.01) patch.height = d.height;
      if (Object.keys(patch).length) resizeCb.current?.(d.id, patch);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp, { once: true });
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resizeDrag !== null]);

  // Drives the rotate handle: the obstacle's angle follows the pointer around its centre (the knob stays under the cursor), 0.5° steps, Shift snaps to 15°.
  useEffect(() => {
    if (!rotateDrag) return;
    const onMove = (ev: PointerEvent) => {
      const d = rotateDragRef.current;
      const pos = screenToRoofPlane(ev.clientX, ev.clientY);
      if (!d || !pos) return;
      let deg = (Math.atan2(pos.y - d.cy, pos.x - d.cx) * 180) / Math.PI + 90; // knob sits on local +Z, i.e. plan angle (rotation - 90°)
      deg = ev.shiftKey ? Math.round(deg / 15) * 15 : Math.round(deg * 2) / 2;
      deg = ((deg % 360) + 360) % 360;
      setRotateDrag((p) => (p ? { ...p, deg } : p));
    };
    const onUp = () => {
      const d = rotateDragRef.current;
      setRotateDrag(null);
      if (d && Math.abs(angleDelta(d.deg, d.baseDeg)) > 0.4) rotateCb.current?.(d.id, d.deg);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp, { once: true });
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rotateDrag !== null]);

  // Drives the panel rotate handle: the selection turns by the pointer's angle around its centre (knob stays under the cursor), 0.5° steps, Shift snaps to 15°.
  useEffect(() => {
    if (!panelRotateDrag) return;
    const onMove = (ev: PointerEvent) => {
      const d = panelRotateDragRef.current;
      const pos = screenToRoofPlane(ev.clientX, ev.clientY);
      if (!d || !pos) return;
      let deg = (Math.atan2(pos.y - d.cy, pos.x - d.cx) * 180) / Math.PI + 90; // knob starts on local +Z => plan angle -90° => 0° turn
      deg = angleDelta(ev.shiftKey ? Math.round(deg / 15) * 15 : Math.round(deg * 2) / 2, 0);
      setPanelRotateDrag((p) => (p ? { ...p, deltaDeg: deg } : p));
    };
    const onUp = () => {
      const d = panelRotateDragRef.current;
      setPanelRotateDrag(null);
      if (d && Math.abs(d.deltaDeg) > 0.4) rotatePanelsCb.current?.(d.ids, d.deltaDeg);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp, { once: true });
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [panelRotateDrag !== null]);

  // Sized from the WHOLE building (every roof section / floor outline), not just the selected roof — otherwise selecting a small penthouse
  // roof shrinks the satellite ground and surroundings and the 3D view comes up trimmed.
  const cameraTarget = useMemo(() => {
    const pts: { x: number; y: number }[] = [...roofLocal, ...buildingFootprintLocal];
    roofPointsByFloorId.forEach((poly) => pts.push(...poly));
    const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
    const spanX = Math.max(...xs) - Math.min(...xs);
    const spanY = Math.max(...ys) - Math.min(...ys);
    return Math.max(spanX, spanY, 10);
  }, [roofLocal, buildingFootprintLocal, roofPointsByFloorId]);

  /**
   * Camera view presets (Sprint 4). Instant snap rather than an animated
   * transition — simpler and, since a designer clicking "Top" wants to
   * immediately see the top-down layout, arguably more useful than watching
   * a fly-through. Front/Side positions are offset slightly off-axis (not
   * perfectly 0/90°) so OrbitControls' orbit math never has to point the
   * camera exactly along its own up vector, which is where gimbal lock
   * artifacts (sudden unwanted roll) tend to show up.
   */
  const setView = (view: 'top' | 'front' | 'side' | 'iso') => {
    const camera = threeCameraRef.current;
    const controls = orbitControlsRef.current;
    if (!camera || !controls) return;
    const d = cameraTarget * 1.6;
    const positions: Record<typeof view, [number, number, number]> = {
      top: [0.001, d * 1.4, 0.001],
      front: [0, d * 0.25, d], // south of the roof, looking north
      side: [d, d * 0.25, 0], // east of the roof, looking west
      iso: [cameraTarget * 0.8, cameraTarget * 0.7, cameraTarget * 0.8],
    };
    camera.position.set(...positions[view]);
    controls.target.set(0, 0, 0);
    controls.update();
  };

  // Real satellite context under the model — surrounding roofs/trees/streets
  // instead of a synthetic grid. Fetched via the backend's satellite-image
  // proxy (see SatelliteGround's own doc comment for why — the frontend's
  // own Maps key can't call Static Maps directly); silently falls back to
  // the grid if the request fails.
  const { zoom: staticMapZoom, actualWidthM: groundWidthM } = useMemo(
    () => computeStaticMapZoom(origin.lat, Math.max(cameraTarget * 4, 40)),
    [origin.lat, cameraTarget]
  );
  const groundY = -buildingHeightM - 0.02;

  // ---- Inverter placement on a parapet wall, the building's side or the ground ----
  // A pointer hit on one of those surfaces becomes a candidate spot: ground = the clicked point;
  // wall faces = a spot just off the face (so the inverter stands on it, back to the wall) facing
  // outward, at the clicked height for the building side (any height = between floors) or low on
  // the wall for a parapet. Top/bottom faces are ignored (the roof deck has its own placement).
  const spotFromHit = (e: ThreeEvent<PointerEvent | MouseEvent>, source: 'building' | 'wall' | 'ground'): InverterSpot | null => {
    const p = e.point;
    if (source === 'ground') return { kind: 'ground', x: p.x, y: -p.z, baseY: groundY + 0.04, rotationDeg: 0 };
    if (!e.face) return null;
    const n = e.face.normal.clone().transformDirection(e.object.matrixWorld);
    if (Math.abs(n.y) > 0.3) return null;
    n.y = 0;
    n.normalize();
    const off = INVERTER_GHOST_DIMS.d / 2 + 0.03;
    const x = p.x + n.x * off;
    const z = p.z + n.z * off;
    const rotationDeg = (Math.atan2(n.x, n.z) * 180) / Math.PI;
    if (source === 'wall') return { kind: 'parapet', x, y: -z, baseY: roofThicknessM + 0.15, rotationDeg };
    const wanted = Math.round((p.y - INVERTER_GHOST_DIMS.h / 2) * 10) / 10;
    const baseY = Math.min(-0.5, Math.max(groundY + 0.04, wanted));
    return { kind: 'facade', x, y: -z, baseY, rotationDeg };
  };
  const makeSpotHandlers = (source: 'building' | 'wall' | 'ground'): SpotHandlers | undefined =>
    routeDrawMode
      ? {
          onPointerMove: (e) => e.stopPropagation(),
          onPointerOut: () => {},
          onClick: (e) => {
            e.stopPropagation();
            const p = e.point;
            emitRoutePoint(p.x, -p.z, Math.max(0.05, p.y + buildingHeightM));
          },
        }
      : inverterPlacementMode
      ? {
          onPointerMove: (e) => {
            e.stopPropagation();
            setInverterSpotGhost(spotFromHit(e, source));
          },
          onClick: (e) => {
            const spot = spotFromHit(e, source);
            if (!spot) return;
            e.stopPropagation();
            setInverterSpotGhost(null);
            onPlaceInverterCandidate?.(spot.x, spot.y, { kind: spot.kind, baseElevationM: spot.baseY + buildingHeightM, rotationDeg: spot.rotationDeg });
          },
          onPointerOut: () => setInverterSpotGhost(null),
        }
      : undefined;
  /** World y of an inverter's base (roof surface = 0): roof deck, low on a parapet, on the ground, or on the building side at its stored height above ground. */
  const inverterBaseY = (inv: SolarDesignInverter): number => {
    const kind = inv.location_kind || 'roof';
    if (slopedRoof && kind === 'roof') return roofThicknessM + riseAt(Number(inv.x), Number(inv.y)) + 0.02;
    return kind === 'ground' ? -buildingHeightM + 0.02 : kind === 'facade' ? Number(inv.z) - buildingHeightM : kind === 'parapet' ? roofThicknessM + 0.15 : roofThicknessM + 0.02;
  };
  /** Same surfaces as inverters: the ground, the building side at its stored height, a parapet, or the roof deck. */
  const equipmentBaseY = (eq: SolarDesignEquipment): number => {
    const kind = eq.location_kind || 'roof';
    if (kind === 'ground') return -buildingHeightM + 0.02;
    if (kind === 'facade') return Number(eq.z) - buildingHeightM;
    if (kind === 'parapet') return roofThicknessM + 0.15;
    // roof deck: its top is at roofThicknessM (a fixed 0.12 buried the box in the slab), plus the local rise on a pitched roof - exactly like an inverter
    const onThisRoof = !eq.roof_id || eq.roof_id === roof.id;
    return roofThicknessM + 0.02 + (slopedRoof && onThisRoof ? riseAt(Number(eq.x), Number(eq.y)) : 0);
  };
  /** World y where a wire meets a panel (just above its face): the rack height + half the tilted panel's rise. */
  /** Absolute height (m above ground) -> scene Y: ground on the ground plane, the roof deck on top of the roof slab, interior floors in between. */
  const routeYOf = useMemo<RouteYMap>(
    () => (z: number) => {
      if (z >= buildingHeightM - 0.01) return roofThicknessM + 0.1 + (z - buildingHeightM);
      if (z <= 0.01) return -buildingHeightM + 0.05;
      return z - buildingHeightM;
    },
    [buildingHeightM, roofThicknessM]
  );
  /** Vertical shafts, each spanning the floors it passes through. */
  const shaftMeshes = useMemo(() => {
    const byId = new Map(floors.map((f) => [f.id, f]));
    return conduits
      .filter((c) => c.is_vertical_shaft && c.route_points?.length)
      .map((c) => {
        const covered = (Array.isArray(c.shaft_floor_ids) && c.shaft_floor_ids.length ? Array.from(new Set([c.floor_id, ...c.shaft_floor_ids])) : [c.floor_id])
          .map((id) => byId.get(id))
          .filter((f): f is NonNullable<typeof f> => !!f);
        if (covered.length === 0) return null;
        const lowZ = Math.min(...covered.map((f) => Number(f.elevation_m)));
        const highZ = Math.max(...covered.map((f) => Number(f.elevation_m) + Number(f.height_m)));
        const p = projectDesignLocalToRoofLocal(c.route_points[0]);
        return { id: c.id, x: p.x, y: p.y, bottomY: routeYOf(lowZ), topY: Math.min(routeYOf(highZ), roofThicknessM), label: `${c.name} · ${covered.length} floor${covered.length === 1 ? '' : 's'}` };
      })
      .filter((v): v is NonNullable<typeof v> => v !== null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conduits, floors, routeYOf, roofThicknessM, origin, designLat, designLng]);
  /** World y of the middle of a panel's LOW edge (its string terminal), just under the frame: the same heights PanelMesh is built from (rack row / pitched-roof surface), so the wiring meets the module instead of floating above it. */
  const panelWireY = (p: SolarDesignPanel, side: TerminalSide = 'low'): number => {
    const rise = (panelHeightM / 2) * Math.sin((Number(p.tilt) * Math.PI) / 180);
    const cy = p.structure_id && p.row_index != null ? tableRowCenterY.get(p.structure_id)?.[Number(p.row_index)] : undefined;
    let centerY: number;
    if (slopedRoof) {
      const owner = p.structure_id ? tableStructureById.get(p.structure_id) : undefined;
      centerY = owner && cy !== undefined ? cy + roofThicknessM + riseAt(Number(owner.x), Number(owner.y)) : (cy ?? FLUSH_STANDOFF_M) + roofThicknessM + riseAt(Number(p.x), Number(p.y));
    } else {
      centerY = cy === undefined ? roofThicknessM + structureHeightM + rise : cy + roofThicknessM;
    }
    // Height at the chosen edge: the centre plus the slope offset of that edge (low = -rise, high = +rise, an end edge = the centre).
    return centerY + terminalSlopeOffsetM(side, panelHeightM, p.tilt) * Math.tan((Number(p.tilt) * Math.PI) / 180) - 0.03;
  };
  /** The frame edge a string end leaves from — the same rule the router used (see cableTerminals.chooseTerminalSide). */
  const panelTerminalSide = (p: SolarDesignPanel): TerminalSide =>
    slopedRoof
      ? 'low'
      : chooseTerminalSide(
          { x: Number(p.x), y: Number(p.y), rotation: p.rotation, tilt: p.tilt },
          panelWidthM,
          panelHeightM,
          panels.filter((o) => o.roof_id === roof.id && o.id !== p.id).map((o) => ({ x: Number(o.x), y: Number(o.y), rotation: o.rotation, tilt: o.tilt }))
        );
  const buildingSpotHandlers = makeSpotHandlers('building');
  const wallSpotHandlers = makeSpotHandlers('wall');
  const groundSpotHandlers = makeSpotHandlers('ground');

  return (
    <Box>
      <Box
        ref={canvasWrapperRef}
        // The 3D view is not text: dragging in it must not select the page's text (and a stale selection is cleared on the next click here).
        onPointerDownCapture={() => {
          try {
            window.getSelection()?.removeAllRanges();
          } catch {
            /* selection API unavailable */
          }
        }}
        onPointerDown={handleCanvasPointerDown}
        onPointerMove={handleCanvasPointerMove}
        onPointerUp={handleCanvasPointerUp}
        onDragOver={(e) => {
          if (onDropObstacle && isObstacleDrag(e)) {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'copy';
          }
        }}
        onDrop={(e) => {
          const type = onDropObstacle ? readDroppedObstacleType(e) : null;
          if (!type) return;
          e.preventDefault();
          // The Placement selector (or the type's natural surface) can force the ray onto the ground or the roof plane.
          const forced = obstacleSurfaceFor?.(type) ?? null;
          if (forced === 'ground') {
            const g = screenToRoofPlane(e.clientX, e.clientY, groundY + 0.02);
            if (g) onDropObstacle?.(type, g.x, g.y, true);
            return;
          }
          if (forced === 'roof') {
            const r = screenToRoofPlane(e.clientX, e.clientY, roofThicknessM);
            if (r) onDropObstacle?.(type, r.x, r.y);
            return;
          }
          // Dropped on the roof if the pointer meets the roof top inside the roof outline; otherwise on the ground beside the building.
          const onRoof = screenToRoofPlane(e.clientX, e.clientY, roofThicknessM);
          if (onRoof && pointInRing(onRoof, roofLocal)) {
            onDropObstacle?.(type, onRoof.x, onRoof.y);
          } else {
            const onGround = screenToRoofPlane(e.clientX, e.clientY, groundY + 0.02);
            if (onGround) onDropObstacle?.(type, onGround.x, onGround.y, true);
          }
        }}
        sx={{
          userSelect: 'none',
          WebkitUserSelect: 'none',
          position: 'relative',
          height: heightPx,
          borderRadius: 1,
          overflow: 'hidden',
          border: '1px solid',
          borderColor: 'divider',
          bgcolor: '#cfe8ff',
          cursor: placementMode || inverterPlacementMode || routeDrawMode || obstacleDrawMode || siteBuildingDrawMode ? 'crosshair' : selectMode ? 'cell' : 'default',
        }}
      >
        {showShadows && showInfo && (() => {
          // Neighbours are measured from the roof DECK (same datum the analysis uses): elevation + floor + slab.
          const roofH = buildingHeightM + roofThicknessM;
          const osm = showSurroundings ? (surroundings?.buildings ?? []).filter((b) => b.includedInAnalysis && b.heightM > roofH) : [];
          const site = showSiteBuildings ? siteBuildings.filter((b) => Number(b.elevation_m) + Number(b.height_m) > roofH) : [];
          const estimated = osm.filter((b) => b.heightSource === 'default_estimate' || b.heightSource === 'building_levels_estimate').length;
          const roofObjects = obstacles.filter((o) => !o.roof_id || o.roof_id === roof.id).length;
          const night = currentSun.elevationDeg <= 0;
          const text = night
            ? 'Sun is below the horizon — no direct-sun shadows'
            : `Shadows from: roof walls · ${roofObjects} roof object${roofObjects === 1 ? '' : 's'}${showPanels && panels.length ? ' · panels' : ''} · ${osm.length + site.length} taller neighbouring building${osm.length + site.length === 1 ? '' : 's'}${estimated ? ` (${estimated} with estimated height — verify for accuracy)` : ''}`;
          const info = night
            ? `${formatSolarTime(hour)} · Night — no direct sun`
            : `${formatSolarTime(hour)} · Sun az ${currentSun.azimuthDeg.toFixed(0)}° / elev ${currentSun.elevationDeg.toFixed(0)}°`;
          const rise = sunTimes.rise != null ? `Sunrise ${formatSolarTime(sunTimes.rise)} · Sunset ${formatSolarTime(sunTimes.set ?? 0)}` : '';
          const shade = frameStats && !night && frameStats.usable > 0
            ? ` · Roof area in direct shade ${Math.round((100 * frameStats.blocked) / frameStats.usable)}%${frameStats.panelsTotal ? ` · Panels in direct shade ${frameStats.panelsShaded}/${frameStats.panelsTotal}` : ''}`
            : '';
          return (
            <Box sx={{ position: 'absolute', top: 60, left: 8, zIndex: 5, bgcolor: 'rgba(0,0,0,0.55)', color: '#fff', px: 1, py: 0.25, borderRadius: 1, fontSize: 11, pointerEvents: 'none', maxWidth: 460, lineHeight: 1.4 }}>
              <div>{text}</div>
              <div style={{ fontWeight: 600 }}>{info}{shade}</div>
              {rise && <div style={{ opacity: 0.8 }}>{rise} (solar time)</div>}
              {timelineActive && <div style={{ opacity: 0.8 }}>Heat map = instantaneous shading at this time (turn Shadows off for the analysis result)</div>}
              {timelineError && <div style={{ color: '#ffcc80' }}>Shading timeline unavailable — shadows are still drawn, heat-map stays as analysed</div>}
            </Box>
          );
        })()}
        {rotateDrag && (
          <Box sx={{ position: 'absolute', top: 8, left: 8, zIndex: 6, bgcolor: 'rgba(0,0,0,0.7)', color: '#fff', px: 1, py: 0.5, borderRadius: 1, fontSize: 12, fontWeight: 600, pointerEvents: 'none' }}>
            Rotation {rotateDrag.deg.toFixed(1)}° · hold Shift to snap to 15°
          </Box>
        )}
        {obstacleDrawMode && (
          <Box sx={{ position: 'absolute', top: 8, left: '50%', transform: 'translateX(-50%)', zIndex: 6, bgcolor: 'rgba(0,150,180,0.92)', color: '#fff', px: 1.25, py: 0.5, borderRadius: 1, fontSize: 12, fontWeight: 600, pointerEvents: 'none', whiteSpace: 'nowrap' }}>
            {obstacleDraftOpen
              ? `Click the walkway's points on the roof, one after another (${obstacleDraft.length} so far) — then press Add Walkway`
              : obstacleDraft.length < 3
              ? `Click the obstacle's corners on the roof (${obstacleDraft.length} so far)`
              : `${obstacleDraft.length} corners — click the yellow first corner or press Finish to close`}
          </Box>
        )}
        {siteBuildingDrawMode && (
          <Box sx={{ position: 'absolute', top: 8, left: '50%', transform: 'translateX(-50%)', zIndex: 6, bgcolor: 'rgba(0,121,107,0.94)', color: '#fff', px: 1.25, py: 0.5, borderRadius: 1, fontSize: 12, fontWeight: 600, pointerEvents: 'none', whiteSpace: 'nowrap' }}>
            {siteBuildingDraft.length < 3
              ? `Click each corner of the surrounding building on the ground (${siteBuildingDraft.length} so far)`
              : `${siteBuildingDraft.length} corners — click the yellow first corner or press Finish to close`}
          </Box>
        )}
        {resizeDrag && (
          <Box sx={{ position: 'absolute', top: 8, left: 8, zIndex: 6, bgcolor: 'rgba(0,0,0,0.7)', color: '#fff', px: 1, py: 0.5, borderRadius: 1, fontSize: 12, fontWeight: 600, pointerEvents: 'none' }}>
            W {resizeDrag.width.toFixed(2)} m × L {resizeDrag.length.toFixed(2)} m × H {resizeDrag.height.toFixed(2)} m
          </Box>
        )}
        {showHeatMap && irradianceAnalysis && irradianceAnalysis.cells.length > 0 && (heatMapEditing || irradianceStatus) && (
          <Box
            sx={{
              position: 'absolute',
              zIndex: 6,
              top: 8,
              left: '50%',
              transform: 'translateX(-50%)',
              display: 'flex',
              alignItems: 'center',
              gap: 1,
              px: 1.25,
              py: 0.5,
              borderRadius: 1,
              fontSize: 12,
              color: '#fff',
              bgcolor: heatMapEditing || irradianceStatus === 'updating' ? 'rgba(2,136,209,0.95)' : 'rgba(237,108,2,0.95)',
              pointerEvents: irradianceStatus === 'outdated' && !heatMapEditing ? 'auto' : 'none',
            }}
          >
            {heatMapEditing || irradianceStatus === 'updating' ? (
              <>Analysis updating…</>
            ) : (
              <>
                ⚠ Solar analysis outdated — roof/obstacle geometry changed
                {onRecalculateIrradiance && (
                  <Button size="small" variant="contained" color="inherit" sx={{ color: 'text.primary', py: 0, minHeight: 22 }} onClick={onRecalculateIrradiance}>
                    Recalculate
                  </Button>
                )}
              </>
            )}
          </Box>
        )}
        {marqueeRect && (
          <Box
            sx={{
              position: 'absolute',
              zIndex: 5,
              pointerEvents: 'none',
              left: Math.min(marqueeRect.x0, marqueeRect.x1),
              top: Math.min(marqueeRect.y0, marqueeRect.y1),
              width: Math.abs(marqueeRect.x1 - marqueeRect.x0),
              height: Math.abs(marqueeRect.y1 - marqueeRect.y0),
              border: '1px dashed #29b6f6',
              bgcolor: 'rgba(41,182,246,0.15)',
            }}
          />
        )}
        {pointerScreenPos && (obstacleDrag || panelDrag || inverterDrag || ((placementMode || inverterPlacementMode) && ghostPos)) && (
          <PrecisionMagnifier sourceCanvas={canvasElRef.current} screenPos={pointerScreenPos} />
        )}
        <Canvas
          shadows
          gl={{ preserveDrawingBuffer: true }}
          onCreated={(state) => {
            canvasElRef.current = state.gl.domElement;
            threeCameraRef.current = state.camera;
            sceneRef.current = state.scene;
          }}
          onPointerMissed={() => {
            onSelectPanel?.(null);
            onSelectObstacle?.(null);
            onSelectWall?.(null);
            onSelectEquipment?.(null);
          }}
          camera={{ position: [cameraTarget * 0.8, cameraTarget * 0.7, cameraTarget * 0.8], fov: 45 }}
        >
          <SunLight
            latitude={latitude}
            doy={doy}
            hour={hour}
            shadowExtent={cameraTarget}
            shadowsEnabled={showShadows}
            shadowCoverM={showSurroundings && surroundings?.buildings.length ? Math.min(surroundings.config?.shadowRadiusM ?? 0, 150) : 0}
            groundHalfM={groundWidthM / 2}
            groundY={groundY}
            live={playing}
            liveHourRef={simHourRef}
          />
          {showSurroundings && surroundings && surroundings.buildings.length > 0 && (
            <SurroundingBuildings3D
              buildings={surroundings.buildings}
              groundY={groundY}
              selectedId={selectedBuildingId}
              onSelect={(id) => {
                setSelectedBuildingId(id);
                if (id) onSelectSiteBuilding?.(null);
              }}
              debug={showSurroundingsDebug}
              shadowRadiusM={surroundings.config?.shadowRadiusM}
              visualRadiusM={surroundings.config?.visualRadiusM}
              clipHalfExtentM={groundWidthM / 2}
              interactive={!siteBuildingDrawMode}
            />
          )}
          {showSiteBuildings && siteBuildings.length > 0 && (
            <SiteBuildings3D
              buildings={siteBuildings
                .filter((sb) => sb.footprint.length >= 3)
                .map((sb) => ({ id: sb.id, name: sb.name, buildingType: sb.building_type, footprint: toLocalMeters(sb.footprint, origin), heightM: Number(sb.height_m), elevationM: Number(sb.elevation_m) }))}
              groundY={groundY}
              selectedId={selectedSiteBuildingId}
              onSelect={(id) => {
                setSelectedBuildingId(null);
                onSelectSiteBuilding?.(id);
              }}
              onFootprintChange={(id, pts: Pt[]) => onUpdateSiteBuilding?.(id, { footprint: toLatLng(pts, origin) })}
              onDragStateChange={setSiteVertexDrag}
              interactive={!siteBuildingDrawMode}
              editable={!siteBuildingsLocked && !!onUpdateSiteBuilding}
            />
          )}
          {siteBuildingDrawMode && (
            <group>
              {/* Ground catcher: corners can be marked anywhere around the site, not only on the roof. */}
              <mesh
                position={[0, groundY + 0.03, 0]}
                rotation={[-Math.PI / 2, 0, 0]}
                visible={false}
                onPointerMove={(e) => setGhostPos({ x: e.point.x, y: -e.point.z })}
                onClick={(e) => {
                  if (e.delta > 4) return; // camera drag, not a click
                  e.stopPropagation();
                  const x = e.point.x, y = -e.point.z;
                  if (closesShape(siteBuildingDraft, x, y)) onSiteBuildingDraftClose?.();
                  else onSiteBuildingPoint?.(x, y);
                }}
              >
                <planeGeometry args={[6000, 6000]} />
              </mesh>
              <ObstacleDraft points={siteBuildingDraft} hover={ghostPos} lift={groundY + 0.1 - 0.22} dotScale={2.5} />
            </group>
          )}
          {/* Target building: bright outline around the roof being designed so it reads as the primary object among the neighbours. */}
          {showSurroundings && surroundings && surroundings.buildings.length > 0 && roofLocal.length >= 3 && (
            <group>
              <Line
                points={[...roofLocal, roofLocal[0]].map((p) => new THREE.Vector3(p.x, 0.08, -p.y))}
                color="#ffeb3b"
                lineWidth={3}
              />
            </group>
          )}
          {showGrid && <Grid args={[cameraTarget * 3, cameraTarget * 3]} cellColor="#88a" sectionColor="#557" position={[0, groundY, 0]} />}
          {showSatellite && (
            <SatelliteGround
              center={origin}
              zoom={staticMapZoom}
              widthM={groundWidthM}
              groundY={groundY + 0.01}
              opacity={renderMode === 'wireframe' ? 0.2 : renderMode === 'xray' ? 0.3 : 1}
            />
          )}
          <RenderModeEffect mode={renderMode} />
          <group name="xray-target">
            {!isGround && (
              <StackedBuildingMesh
                fallbackPoints={buildingFootprintLocal}
                pointsByFloorId={roofPointsByFloorId}
                buildingHeightM={buildingHeightM}
                floors={floors}
                activeFloorId={activeFloorId}
                spotHandlers={buildingSpotHandlers}
              />
            )}
            {siblingFaces.map((face) => (
              <SiblingRoofFace
                key={face.id}
                face={face}
                activeOrigin={origin}
                panels={panels}
                tableStructures={Array.from(tableStructureById.values())}
                tableRowCenterY={tableRowCenterY}
                panelWidthM={panelWidthM}
                panelHeightM={panelHeightM}
                structureHeightM={structureHeightM}
                showPanels={showPanels}
                showFoundations={showFoundations}
                strings={strings}
                showWiring={showWiring}
              />
            ))}
            {/* Parapets of every OTHER roof (other floors, penthouse...) — only the selected roof's walls were drawn before, so a floor's parapet
                vanished as soon as another roof was selected. Look-only; each sits on top of its own floor's level. */}
            {showWalls &&
              allRoofs
                .filter((r) => r.id !== roof.id && !(roof.roof_group_id && r.roof_group_id === roof.roof_group_id) && r.polygon.length >= 3 && !isSlopedRoof(r) && !isGroundRoof(r) && !roofOnHigherFloor(r))
                .map((r) => {
                  const fid = r.floor_id || groundFloorId;
                  const sortedFl = [...floors].sort((a, b) => a.floor_index - b.floor_index);
                  const idx = sortedFl.findIndex((f) => f.id === fid);
                  const fl = idx >= 0 ? sortedFl[idx] : null;
                  let deckAbs = buildingHeightM;
                  if (fl && fid !== resolvedActiveFloorId) {
                    const nxt = sortedFl[idx + 1];
                    deckAbs = nxt ? Number(nxt.elevation_m) : Number(fl.elevation_m) + Math.max(0.1, Number(fl.height_m) || 3);
                  }
                  return (
                    <group key={`wall-${r.id}`} userData={{ objectKind: 'wall' }}>
                      <WallSegmentsMesh
                        walls={r.walls}
                        fallbackPoints={toLocalMeters(r.polygon, origin)}
                        fallbackHeightM={Number(r.parapet_height_m) || 0}
                        topY={deckAbs - buildingHeightM}
                      />
                    </group>
                  );
                })}
            {/* Sloping roofs (shed / Mangalore) of every OTHER roof — look-only, sitting on the deck of their own floor, so a penthouse's roof stays
                when another floor is selected (flat roofs already show as the top of their floor's level). */}
            {allRoofs
              .filter((r) => r.id !== roof.id && !(roof.roof_group_id && r.roof_group_id === roof.roof_group_id) && r.polygon.length >= 3 && !roofOnHigherFloor(r))
              .map((r) => {
                const local = toLocalMeters(r.polygon, origin);
                const thick = Math.max(0.15, Number(r.parapet_height_m) || 0.15);
                if (isGroundRoof(r)) {
                  return (
                    <group key={`ground-${r.id}`} position={[0, -buildingHeightM, 0]}>
                      <RoofMesh points={local} thicknessM={0.05} sloped={undefined} />
                    </group>
                  );
                }
                const sl = slopedRoofOf(r, local, thick);
                if (!sl) return null;
                const fid = r.floor_id || groundFloorId;
                const sortedFl = [...floors].sort((a, b) => a.floor_index - b.floor_index);
                const idx = sortedFl.findIndex((f) => f.id === fid);
                const fl = idx >= 0 ? sortedFl[idx] : null;
                let deckAbs = buildingHeightM;
                if (fl && fid !== resolvedActiveFloorId) {
                  const nxt = sortedFl[idx + 1];
                  deckAbs = nxt ? Number(nxt.elevation_m) : Number(fl.elevation_m) + Math.max(0.1, Number(fl.height_m) || 3);
                }
                return (
                  <group key={`slope-${r.id}`} position={[0, deckAbs - buildingHeightM, 0]}>
                    <RoofMesh points={local} thicknessM={thick} sloped={sl} />
                  </group>
                );
              })}
            {/* Panels + rigs of every OTHER roof (other floors, penthouse...) - look-only, on the deck of their own floor, so what sits on a roof stays
                visible when another roof is selected (only the selected roof's panels were drawn before). */}
            {showPanels &&
              allRoofs
                .filter((r) => r.id !== roof.id && !(roof.roof_group_id && r.roof_group_id === roof.roof_group_id) && r.polygon.length >= 3 && !roofOnHigherFloor(r) && panels.some((p) => p.roof_id === r.id))
                .map((r) => {
                  const fid = r.floor_id || groundFloorId;
                  const sortedFl = [...floors].sort((a, b) => a.floor_index - b.floor_index);
                  const idx = sortedFl.findIndex((f) => f.id === fid);
                  const fl = idx >= 0 ? sortedFl[idx] : null;
                  let deckAbs = buildingHeightM;
                  if (fl && fid !== resolvedActiveFloorId) {
                    const nxt = sortedFl[idx + 1];
                    deckAbs = nxt ? Number(nxt.elevation_m) : Number(fl.elevation_m) + Math.max(0.1, Number(fl.height_m) || 3);
                  }
                  if (isGroundRoof(r)) deckAbs = 0.05; // a ground plot sits on the ground itself
                  return (
                    <group key={`otherpanels-${r.id}`} position={[0, deckAbs - buildingHeightM, 0]}>
                      <SiblingRoofFace
                        face={r}
                        hideSurface
                        activeOrigin={origin}
                        panels={panels}
                        tableStructures={Array.from(tableStructureById.values())}
                        tableRowCenterY={tableRowCenterY}
                        panelWidthM={panelWidthM}
                        panelHeightM={panelHeightM}
                        structureHeightM={structureHeightM}
                        showPanels={showPanels}
                        showFoundations={showFoundations}
                      />
                    </group>
                  );
                })}
            {(contextRoofs || [])
              .filter((cr) => cr.polygon.length >= 3)
              .map((cr) => (
                <ContextRoofMesh
                  key={cr.id}
                  points={toLocalMeters(cr.polygon, origin)}
                  depth={Number(cr.elevation) > 0 ? Number(cr.elevation) : 3.2}
                  groundY={-buildingHeightM}
                />
              ))}
            {setbackM > 0 && (() => {
              const usable = insetPolygon(roofLocal, setbackM);
              if (!usable || usable.length < 3) return null;
              const lift = roofThicknessM + 0.04;
              const pts = [...usable, usable[0]].map((q) => new THREE.Vector3(q.x, lift + riseAt(q.x, q.y), -q.y));
              return <Line points={pts} color="#ff3b30" lineWidth={2} dashed dashSize={0.35} gapSize={0.2} />;
            })()}
            <RoofMesh
              points={roofLocal}
              thicknessM={roofThicknessM}
              sloped={slopedRoof}
              placementMode={placementMode || inverterPlacementMode || routeDrawMode || obstacleDrawMode}
              onHoverCandidate={setGhostPos}
              onPlaceCandidate={(x, y) => {
                if (placementMode) onPlaceCandidate?.(x, y);
                else if (routeDrawMode) emitRoutePoint(x, y, buildingHeightM);
                else if (inverterPlacementMode) onPlaceInverterCandidate?.(x, y);
                else if (obstacleDrawMode) {
                  // Clicking back on the first corner (3+ corners) closes the outline.
                  const first = obstacleDraft[0];
                  if (!obstacleDraftOpen && first && obstacleDraft.length >= 3 && Math.hypot(x - first.x, y - first.y) < 0.5) onObstacleDraftClose?.();
                  else onObstaclePoint?.(x, y);
                }
              }}
              measuring={measuring}
              onMeasurePoint={(point) =>
                setMeasurePoints((prev) => (prev.length >= 2 ? [point] : [...prev, point]))
              }
              onRoofPointerMove={(pos) => {
                if (obstacleDrag) setObstacleDrag((prev) => (prev ? { ...prev, x: pos.x, y: pos.y } : prev));
                if (panelDrag) {
                  setPanelDrag((prev) => {
                    if (!prev) return prev;
                    const target = { dx: pos.x - prev.startX, dy: pos.y - prev.startY };
                    // The panels stop at the roof edge, an obstacle or another panel instead of following the pointer there.
                    const allowed = limitPanelMove ? limitPanelMove(prev.ids, { dx: prev.x - prev.startX, dy: prev.y - prev.startY }, target) : target;
                    return { ...prev, x: prev.startX + allowed.dx, y: prev.startY + allowed.dy };
                  });
                }
                if (inverterDrag) setInverterDrag((prev) => (prev ? { ...prev, x: pos.x, y: pos.y } : prev));
                if (obstacleDrag || panelDrag || inverterDrag || resizeDrag) {
                  // Mid-drag the readout would only be a distraction (and a per-move scan of every cell) — hide it.
                  setHoverIrradianceCell((prev) => (prev ? null : prev));
                } else if (showHeatMap && heatAnalysis && heatAnalysis.cells.length > 0) {
                  let nearest = heatAnalysis.cells[0];
                  let bestD2 = Infinity;
                  for (const cell of heatAnalysis.cells) {
                    const dx = cell.x - pos.x, dy = cell.y - pos.y;
                    const d2 = dx * dx + dy * dy;
                    if (d2 < bestD2) {
                      bestD2 = d2;
                      nearest = cell;
                    }
                  }
                  // Only show the readout once the cursor is reasonably close to an
                  // actual sample point (~1.5 grid cells), not anywhere on the roof.
                  const threshold = Math.max(1, heatAnalysis.grid_cell_size_m * 1.5);
                  setHoverIrradianceCell(bestD2 <= threshold * threshold ? nearest : null);
                }
              }}
              onRoofPointerLeave={() => setHoverIrradianceCell(null)}
            />
            {showHeatMap && heatAnalysis && heatAnalysis.cells.length > 0 && (
              <IrradianceHeatMapMesh
                points={roofLocal}
                cells={heatAnalysis.cells}
                gridSizeM={Number(heatAnalysis.grid_cell_size_m) || 1}
                min={heatAnalysis.stats.min}
                max={heatAnalysis.stats.max}
                yOffset={roofThicknessM + 0.02}
                palette={heatMapPalette}
                opacity={heatMapDimmed ? 0.3 : 0.72}
              />
            )}
            {showHeatMap && hoverIrradianceCell && (
              <group position={[hoverIrradianceCell.x, roofThicknessM + 0.1, -hoverIrradianceCell.y]}>
                <Html center distanceFactor={14} position={[0, 0.2, 0]} pointerEvents="none" style={{ pointerEvents: 'none' }}>
                  <div
                    style={{
                      background: 'rgba(20,24,32,0.92)',
                      color: '#fff',
                      padding: '6px 10px',
                      borderRadius: 4,
                      fontSize: 11,
                      lineHeight: 1.5,
                      whiteSpace: 'nowrap',
                      pointerEvents: 'none',
                    }}
                  >
                    <div style={{ fontWeight: 700, marginBottom: 2 }}>{hoverIrradianceCell.irradianceWm2 != null ? 'Solar Irradiance' : 'Solar Irradiation'}</div>
                    {hoverIrradianceCell.irradianceWm2 != null && <div>Irradiance (selected hour): {hoverIrradianceCell.irradianceWm2.toFixed(0)} W/m²</div>}
                    {timelineActive && hoverIrradianceCell.directWm2 != null && <div>Direct {hoverIrradianceCell.directWm2.toFixed(0)} · Diffuse {(hoverIrradianceCell.diffuseWm2 ?? 0).toFixed(0)} W/m²</div>}
                    {hoverIrradianceCell.dayIrradiationKwhM2 != null && <div>Daily irradiation: {hoverIrradianceCell.dayIrradiationKwhM2.toFixed(2)} kWh/m²</div>}
                    {hoverIrradianceCell.annualIrradiationKwhM2 != null && (
                      <div>{irradianceAnalysis?.analysis_type === 'monthly' ? 'Monthly' : 'Annual'} irradiation: {hoverIrradianceCell.annualIrradiationKwhM2.toFixed(0)} kWh/m²</div>
                    )}
                    <div>Shadow: {Math.round(hoverIrradianceCell.shadowFactor * 100)}%</div>
                    {hoverIrradianceCell.pathLoss != null && <div>Day sun-path shade loss (heat-map colour): {Math.round(hoverIrradianceCell.pathLoss * 100)}%</div>}
                    <div>Roof slope: {Number(roof.tilt).toFixed(0)}° · Roof azimuth: {Number(roof.azimuth).toFixed(0)}°</div>
                  </div>
                </Html>
              </group>
            )}
            {measurePoints.length === 2 && <MeasurementLine a={measurePoints[0]} b={measurePoints[1]} />}
            {placementMode && ghostPos && (
              <PanelGhost x={ghostPos.x} y={ghostPos.y} widthM={panelWidthM} heightM={panelHeightM} />
            )}
            {inverterPlacementMode && ghostPos && (
              <InverterGhost x={ghostPos.x} y={ghostPos.y} widthM={0.6} depthM={0.3} />
            )}
            {inverterPlacementMode && inverterSpotGhost && <InverterSpotGhost spot={inverterSpotGhost} buildingHeightM={buildingHeightM} />}
            {obstacleDrawMode && (
              <group position={[0, obstacleDraft.length > 0 && !pointInRing(obstacleDraft[0], roofLocal) ? groundObstacleDy() + 0.02 : 0, 0]}>
                <ObstacleDraft points={obstacleDraft} hover={ghostPos} open={obstacleDraftOpen} />
              </group>
            )}
            {obstacleDrawMode && (
              // Obstacle outline on the GROUND (a tree, a ground-mounted tank, ...): invisible plane just above the satellite image catches the clicks.
              <mesh
                position={[0, groundY + 0.03, 0]}
                rotation={[-Math.PI / 2, 0, 0]}
                visible={false}
                onPointerMove={(e) => {
                  e.stopPropagation();
                  setGhostPos({ x: e.point.x, y: -e.point.z });
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  const x = e.point.x, y = -e.point.z;
                  const first = obstacleDraft[0];
                  if (!obstacleDraftOpen && first && obstacleDraft.length >= 3 && Math.hypot(x - first.x, y - first.y) < 0.5) onObstacleDraftClose?.();
                  else onObstaclePoint?.(x, y, true);
                }}
              >
                <planeGeometry args={[400, 400]} />
              </mesh>
            )}
            {groundSpotHandlers && (
              // Invisible catcher over the ground beside the building (just above the satellite plane): a click here places the inverter on the ground.
              <mesh position={[0, groundY + 0.03, 0]} rotation={[-Math.PI / 2, 0, 0]} visible={false} {...groundSpotHandlers}>
                <planeGeometry args={[400, 400]} />
              </mesh>
            )}
            {showWalls && !slopedRoof && (
              <group userData={{ objectKind: 'wall' }}>
                <WallSegmentsMesh
                  walls={roof.walls}
                  fallbackPoints={roofLocal}
                  fallbackHeightM={Number(roof.parapet_height_m) || 0}
                  topY={roofThicknessM}
                  selectedWallId={selectedWallId}
                  onSelectWall={onSelectWall}
                  showDimensions={showDimensions}
                  spotHandlers={wallSpotHandlers}
                />
              </group>
            )}
            {showObstacles &&
              obstacles
                .filter((o) => !o.roof_id || o.roof_id === roof.id)
                .map((o) => {
                  const isDragging = obstacleDrag?.id === o.id;
                  const dragDx = isDragging ? obstacleDrag!.x - obstacleDrag!.startX : 0;
                  const dragDy = isDragging ? obstacleDrag!.y - obstacleDrag!.startY : 0;
                  const rd = resizeDrag?.id === o.id ? resizeDrag : null;
                  const h = rd ? rd.height : Number(o.height) || 0.6;

                  // Traced (multi-point) footprint — actual shape, not a bounding rectangle.
                  if (Array.isArray(o.geometry) && o.geometry.length >= 3) {
                    // No y-negation here: ObstaclePolygonMesh feeds these straight into a Shape+ExtrudeGeometry rotated
                    // exactly like RoofMesh, whose rotation math already maps shape-y -> worldZ = -y on its own (verified
                    // against RotationX(-90°): world Y'=localZ, world Z'=-localY). Pre-negating here double-flips it,
                    // mirroring every traced obstacle across the roof's centerline relative to where it was actually
                    // drawn/where auto-placement actually cleared it — exactly the "obstacle shows up on the opposite
                    // side from the panels it displaced" bug this fixes.
                    const basePoints = toLocalMeters(o.geometry, origin).map((p) => ({ x: p.x + dragDx, y: p.y + dragDy }));
                    const centroidLocal = toLocalMeters([polygonCentroidLatLng(o.geometry)], origin)[0];
                    // Live rotation preview: the outline turns about its vertex-average centre by how far the handle has been swung.
                    const rd2 = rotateDrag?.id === o.id ? rotateDrag : null;
                    const pivot = outlineCenter(basePoints);
                    const pointsLocal = rd2 ? rotatePlanPoints(basePoints, pivot, angleDelta(rd2.deg, rd2.baseDeg)) : basePoints;
                    const polyDy = isGroundObstacle(o) ? groundObstacleDy() : slopedRoof ? riseAt(centroidLocal.x, centroidLocal.y) + roofThicknessM - 0.12 : 0;
                    return (
                      <group key={o.id} position={[0, polyDy, 0]}>
                      <ObstaclePolygonMesh
                        pointsLocal={pointsLocal}
                        heightM={h}
                        color={OBSTACLE_COLORS[o.type] || OBSTACLE_COLORS.other}
                        selected={selectedObstacleIds.includes(o.id)}
                        onSelect={(additive) => onSelectObstacle?.(o.id, additive)}
                        onDragStart={readOnly ? undefined : () => beginObstacleDrag(o.id, centroidLocal.x, centroidLocal.y)}
                        rotationDeg={rd2 ? rd2.deg : Number(o.rotation_deg) || 0}
                        onHeightStart={
                          readOnly || !onResizeObstacle || selectedObstacleIds.length !== 1 || !selectedObstacleIds.includes(o.id)
                            ? undefined
                            : () => beginResize(o.id, 'height', pivot.x, pivot.y, 0, { width: Number(o.width) || 1, length: Number(o.length) || 1, height: h })
                        }
                        onRotateStart={
                          readOnly || selectedObstacleIds.length !== 1 || !selectedObstacleIds.includes(o.id)
                            ? undefined
                            : () => beginRotate(o.id, pivot.x, pivot.y, Number(o.rotation_deg) || 0)
                        }
                      />
                      </group>
                    );
                  }

                  const g = o.geometry as { lat: number; lng: number };
                  if (g?.lat == null) return null;
                  const [local] = toLocalMeters([{ lat: g.lat, lng: g.lng }], origin);
                  const posX = isDragging ? obstacleDrag!.x : local.x;
                  const posY = isDragging ? obstacleDrag!.y : local.y;
                  const w = rd ? rd.width : Number(o.width) || 0.6, l = rd ? rd.length : Number(o.length) || 0.6;
                  return (
                    <group key={o.id} position={[0, isGroundObstacle(o) ? groundObstacleDy() : slopedRoof ? riseAt(posX, posY) + roofThicknessM - 0.12 : 0, 0]}>
                    <ObstacleGroup
                      type={o.type}
                      x={posX}
                      z={-posY}
                      width={w}
                      length={l}
                      height={h}
                      rotationDeg={rotateDrag?.id === o.id ? rotateDrag.deg : Number(o.rotation_deg) || 0}
                      clearanceM={Number(o.clearance_m) || 0}
                      surfaceLiftM={isGroundObstacle(o) || slopedRoof ? 0.01 : Math.max(0, roofThicknessM - 0.12) + 0.01}
                      config={o.config}
                      selected={selectedObstacleIds.includes(o.id)}
                      onSelect={(additive) => onSelectObstacle?.(o.id, additive)}
                      onDragStart={readOnly ? undefined : () => beginObstacleDrag(o.id, local.x, local.y)}
                      onRotateStart={
                        readOnly || selectedObstacleIds.length !== 1 || !selectedObstacleIds.includes(o.id)
                          ? undefined
                          : () => beginRotate(o.id, local.x, local.y, Number(o.rotation_deg) || 0)
                      }
                      onResizeStart={
                        readOnly || !onResizeObstacle
                          ? undefined
                          : (axis) => beginResize(o.id, axis, local.x, local.y, Number(o.rotation_deg) || 0, { width: w, length: l, height: h })
                      }
                    />
                    </group>
                  );
                })}
            {showObstacles &&
              inverters
                .filter((inv) => !objectOnOtherFloor(inv.roof_id))
                .map((inv) => {
                  // An inverter on ANOTHER floor/roof is still part of the building: it is drawn at its own floor's height
                  // (so it shows inside the building in X-ray / wireframe), at its own roof's position re-projected into this roof's frame.
                  const own = !inv.roof_id || inv.roof_id === roof.id;
                  const locKind = inv.location_kind || 'roof';
                  if (own) return { inv, own, x: Number(inv.x), y: Number(inv.y), baseY: inverterBaseY(inv), locKind };
                  const r = (allRoofs || []).find((rr) => rr.id === inv.roof_id);
                  let p = { x: Number(inv.x), y: Number(inv.y) };
                  if (r && r.polygon?.length >= 3) {
                    const [ll] = toLatLng([p], polygonCentroidLatLng(r.polygon));
                    [p] = toLocalMeters([ll], origin);
                  }
                  const floor = floors.find((f) => f.id === inv.floor_id);
                  const baseY = locKind === 'roof' && floor ? Number(floor.elevation_m) - buildingHeightM + 0.1 : inverterBaseY(inv);
                  return { inv, own, x: p.x, y: p.y, baseY, locKind };
                })
                .map(({ inv, own, x: invX, y: invY, baseY: invBaseY, locKind }) => {
                  const isDraggingInv = inverterDrag?.id === inv.id;
                  const posX = isDraggingInv ? inverterDrag!.x : invX;
                  const posY = isDraggingInv ? inverterDrag!.y : invY;
                  return (
                    <InverterGroup
                      key={inv.id}
                      x={posX}
                      z={-posY}
                      widthM={Number(inv.width_m)}
                      heightM={Number(inv.height_m)}
                      depthM={Number(inv.depth_m)}
                      rotationDeg={Number(inv.rotation_deg) || 0}
                      placementMode={inv.placement_mode}
                      clearanceFrontM={Number(inv.clearance_front_m)}
                      clearanceSidesM={Number(inv.clearance_sides_m)}
                      cableEntrySide={inv.cable_entry_side}
                      baseY={invBaseY}
                      label={`${inv.name || 'Inverter'}${floors.length > 1 ? ` · ${floors.find((f) => f.id === inv.floor_id)?.name ?? ''}` : ''}`}
                      selected={selectedInverterIds.includes(inv.id)}
                      onSelect={(additive) => onSelectInverter?.(inv.id, additive)}
                      // Free-hand drag only tracks the roof surface, so only roof-deck inverters of THIS roof can be dragged; others are re-placed (delete + Place Inverter).
                      onDragStart={readOnly || !own || locKind !== 'roof' ? undefined : () => beginInverterDrag(inv.id, Number(inv.x), Number(inv.y))}
                    />
                  );
                })}
            {showObstacles &&
              equipment.filter((eq) => !objectOnOtherFloor(eq.roof_id)).map((eq) => {
                const own = !eq.roof_id || eq.roof_id === roof.id;
                let p = { x: Number(eq.x), y: Number(eq.y) };
                if (!own) {
                  const r = (allRoofs || []).find((rr) => rr.id === eq.roof_id);
                  if (r && r.polygon?.length >= 3) {
                    const [ll] = toLatLng([p], polygonCentroidLatLng(r.polygon));
                    [p] = toLocalMeters([ll], origin);
                  }
                }
                const kindLabel = eq.kind === 'dcdb' ? 'DCDB' : eq.kind === 'acdb' ? 'ACDB' : eq.kind === 'earthing_pit' ? 'Earth pit' : 'Lightning arrester';
                const isArrester = eq.kind === 'lightning_arrester';
                return (
                  <EquipmentGroup
                    key={eq.id}
                    kind={eq.kind}
                    x={p.x}
                    z={-p.y}
                    widthM={Number(eq.width_m)}
                    heightM={isArrester ? Number(eq.config?.mast_height_m) || Number(eq.height_m) : Number(eq.height_m)}
                    depthM={Number(eq.depth_m)}
                    rotationDeg={Number(eq.rotation_deg) || 0}
                    baseY={equipmentBaseY(eq)}
                    label={eq.name || kindLabel}
                    selected={selectedEquipmentId === eq.id}
                    onSelect={readOnly ? undefined : () => onSelectEquipment?.(eq.id)}
                  />
                );
              })}
            {visibleCableTrays.map(({ tray, points }) => (
              <TrayConduitLine key={tray.id} points={points} isConduit={false} />
            ))}
            {visibleConduits.map(({ conduit, points }) => (
              <TrayConduitLine key={conduit.id} points={points} isConduit />
            ))}
            {showWiring && strings.length > 0 && (
              <StringChainLines strings={strings} panels={panels} roofId={roof.id} wireY={panelWireY} sideOf={panelTerminalSide} panelHeightM={panelHeightM} panelWidthM={panelWidthM} />
            )}
            {showWiring && visibleCableRoutes.map(({ route, points, points3, continuesBelow, continuesAbove }) => {
              // Start: the cable comes off the string's + / - terminal panel, so rise from the roof run up to that panel.
              let startRiserY: number | null = null;
              if (route.from_object_type === 'string' && route.from_port && !continuesBelow) {
                const st = strings.find((x) => x.id === route.from_object_id);
                const inStr = st ? panels.filter((p) => st.panel_ids.includes(p.id) && p.roof_id === roof.id) : [];
                if (inStr.length > 0) {
                  const ordered = orderStringPanels(inStoredOrder(inStr, st!.panel_ids).map((p) => ({ id: p.id, x: Number(p.x), y: Number(p.y), row_index: p.row_index ?? null, col_index: p.col_index ?? null, structure_id: p.structure_id ?? null, panel: p })), { respectStoredOrder: true });
                  const term = route.from_port === 'positive' ? ordered[0] : ordered[ordered.length - 1];
                  startRiserY = panelWireY(term.panel, panelTerminalSide(term.panel));
                }
              }
              // End: an inverter outside the building (ground / building side) is reached by running down the outside wall to its top.
              let endRiserY: number | null = null;
              if (route.to_object_type === 'inverter') {
                const inv = inverters.find((i) => i.id === route.to_object_id);
                const kind = inv?.location_kind || 'roof';
                if (inv && (kind === 'ground' || kind === 'facade')) {
                  const last = points[points.length - 1];
                  // The cable ends at the inverter's cable-entry point (its cyan marker), not at the top of the box.
                  if (Math.hypot(last.x - Number(inv.x), last.y - Number(inv.y)) < 0.75) endRiserY = inverterBaseY(inv) + inverterEntry(inv).heightAboveBaseM;
                }
              }
              // Same for equipment outside the building (earthing pits on the ground, ground / side-wall boxes).
              if (route.to_object_type === 'equipment') {
                const eq = equipment.find((e) => e.id === route.to_object_id);
                const kind = eq?.location_kind || 'roof';
                if (eq && (kind === 'ground' || kind === 'facade')) {
                  const last = points[points.length - 1];
                  if (Math.hypot(last.x - Number(eq.x), last.y - Number(eq.y)) < 0.75) endRiserY = equipmentBaseY(eq) + (eq.kind === 'earthing_pit' ? 0.2 : eq.kind === 'dcdb' || eq.kind === 'acdb' ? inverterEntry({ ...eq, cable_entry_side: 'bottom' }).heightAboveBaseM : Number(eq.height_m));
                }
              }
              return (
              <group key={route.id}>
                {points3 ? (
                  <CableRoute3D
                    points={points3}
                    yOf={routeYOf}
                    voltageType={route.voltage_type}
                    isValid={route.is_valid}
                    port={route.from_port}
                    startRiserY={startRiserY}
                    endRiserY={endRiserY}
                    deckZ={buildingHeightM}
                    routeLabel={route.validation_notes ? 'Route needs attention' : undefined}
                  />
                ) : (
                  <>
                    <CableRouteLine points={points} voltageType={route.voltage_type} isValid={route.is_valid} port={route.from_port} startRiserY={startRiserY} endRiserY={endRiserY} />
                    {continuesBelow && <FloorTransitionMarker x={points[0].x} y={points[0].y} direction="down" />}
                    {continuesAbove && <FloorTransitionMarker x={points[points.length - 1].x} y={points[points.length - 1].y} direction="up" />}
                  </>
                )}
              </group>
              );
            })}
            {showWiring && shaftMeshes.map((sh) => <ShaftMesh key={sh.id} x={sh.x} y={sh.y} bottomY={sh.bottomY} topY={sh.topY} label={sh.label} />)}
            {showPanels &&
              Array.from(tableStructureById.values())
                .filter((st) => st.roof_id === roof.id)
                .map((st) => {
                  const dragging = panelDrag ? panels.some((p) => panelDrag.ids.includes(p.id) && p.structure_id === st.id) : false;
                  return (
                    <StructureRig
                      key={st.id}
                      structure={st}
                      panelWidthM={panelWidthM}
                      panelHeightM={panelHeightM}
                      offsetX={dragging ? panelDrag!.x - panelDrag!.startX : 0}
                      offsetY={dragging ? panelDrag!.y - panelDrag!.startY : 0}
                      baseY={roofThicknessM + riseAt(Number(st.x), Number(st.y))}
                      surfaceRise={slopedRoof ? riseAt : undefined}
                      selected={selectedStructureId === st.id}
                    />
                  );
                })}
            {showPanels &&
              panels
                .filter((p) => p.roof_id === roof.id)
                .map((p) => {
                  const isDraggingPanel = panelDrag?.ids.includes(p.id) ?? false;
                  const dx = isDraggingPanel ? panelDrag!.x - panelDrag!.startX : 0;
                  const dy = isDraggingPanel ? panelDrag!.y - panelDrag!.startY : 0;
                  return (
                    <PanelMesh
                      key={p.id}
                      x={Number(p.x) + dx}
                      z={-(Number(p.y) + dy)}
                      rotationDeg={Number(p.rotation) + (panelRotateDrag?.ids.includes(p.id) ? panelRotateDrag.deltaDeg : 0)}
                      tiltDeg={Number(p.tilt)}
                      widthM={p.width_m ?? panelWidthM}
                      heightM={p.height_m ?? panelHeightM}
                      frontLegM={p.front_leg_m ?? structureHeightM}
                      baseYM={roofThicknessM}
                      miniRails={!!slopedRoof && !(p.structure_id && tableStructureById.get(p.structure_id))}
                      centerYM={(() => {
                        const cy = p.structure_id && p.row_index != null ? tableRowCenterY.get(p.structure_id)?.[Number(p.row_index)] : undefined;
                        // Sloping roof: panels lie flush on the surface (bare module, no legs), at the roof height under each panel.
                        if (slopedRoof) {
                          // Panels of a table share the rig's datum (the roof height under the table centre) so rails, legs and modules agree;
                          // a loose panel lies on the surface right under itself.
                          const owner = p.structure_id ? tableStructureById.get(p.structure_id) : undefined;
                          if (owner && cy !== undefined) return cy + roofThicknessM + riseAt(Number(owner.x), Number(owner.y));
                          return (cy ?? FLUSH_STANDOFF_M) + roofThicknessM + riseAt(Number(p.x), Number(p.y));
                        }
                        return cy === undefined ? undefined : cy + roofThicknessM;
                      })()}
                      selected={selectedPanelIds.includes(p.id) ? 'panel' : selectedStructureId && p.structure_id === selectedStructureId ? 'structure' : false}
                      onSelect={(additive) => onSelectPanel?.(p.id, additive)}
                      onDragStart={readOnly && !panelsMovable ? undefined : () => beginPanelDrag(p.id, Number(p.x), Number(p.y))}
                    />
                  );
                })}
            {showPanels && !readOnly && !walkMode && onRotatePanels && !panelDrag && selectedPanelIds.length > 0 && (() => {
              const sel = panels.filter((p) => p.roof_id === roof.id && selectedPanelIds.includes(p.id));
              if (sel.length === 0) return null;
              const cx = sel.reduce((a, p) => a + Number(p.x), 0) / sel.length;
              const cy = sel.reduce((a, p) => a + Number(p.y), 0) / sel.length;
              const spread = Math.max(...sel.map((p) => Math.hypot(Number(p.x) - cx, Number(p.y) - cy)));
              const radius = Math.max(0.9, spread + Math.max(panelWidthM, panelHeightM) / 2 + 0.5);
              const y = roofThicknessM + (slopedRoof ? riseAt(cx, cy) : 0) + structureHeightM * 0.5;
              return (
                <group position={[cx, y, -cy]} rotation={[0, ((panelRotateDrag?.deltaDeg ?? 0) * Math.PI) / 180, 0]}>
                  <RotateHandle
                    radius={radius}
                    onStart={() => {
                      dragPlaneYRef.current = null;
                      setPanelRotateDrag({ ids: sel.map((p) => p.id), deltaDeg: 0, cx, cy });
                    }}
                  />
                </group>
              );
            })()}
          </group>
          <Compass3DTracker domRef={compassDomRef} headingTextRef={headingTextRef} />
          {/* Before CameraPersistence on purpose: on unmount this cleanup restores the orbit pose first, so the persisted view is never a walk pose. */}
          <WalkController active={walkMode} inputRef={walkInputRef} areaRef={walkAreaRef} deckYRef={walkDeckYRef} respawnKey={roof.id} />
          <ShadowCameraPath playing={playing && !walkMode} hour={hour} hourRef={simHourRef} apiRef={shadowCamApiRef} onUserInteract={() => setPlaying(false)} />
          <CameraPersistence roofId={roof.id} initial={cameraState} onChange={onCameraChange} />
          <GroundClamp groundY={groundY} active={!walkMode} />
          <OrbitControls
            ref={orbitControlsRef}
            makeDefault
            enabled={!walkMode && !selectMode && !obstacleDrag && !panelDrag && !inverterDrag && !resizeDrag && !rotateDrag && !panelRotateDrag && !siteVertexDrag}
            target={[0, 0, 0]}
            // Orbit from straight overhead down past the horizon for low, eye-level views; GroundClamp keeps the camera itself above the real ground, so it can never go underneath.
            minPolarAngle={0.05}
            maxPolarAngle={Math.PI / 2 + 0.45}
          />
        </Canvas>
        {walkMode && <WalkOverlay inputRef={walkInputRef} onExit={() => setWalkMode(false)} />}
        <Compass3DHud domRef={compassDomRef} onReset={() => { if (!walkMode) orbitControlsRef.current?.reset(); }} facingDeg={panelAzimuthDeg} />
        {/* Engineering readout — hidden in the read-only customer / public views. PDF §11: "Recommended information display" — roof/panel/sun orientation kept as separate values from the camera's own on-screen heading, per the doc's explicit warning that rotating the camera must never change the roof's geographic orientation. */}
        {!readOnly && showInfo && (
        <Box
          sx={{
            position: 'absolute',
            top: 68,
            right: 8,
            bgcolor: 'rgba(0,0,0,0.55)',
            borderRadius: 1,
            p: 1,
            minWidth: 150,
          }}
        >
          {[
            ['Roof Azimuth', `${Number(roof.azimuth).toFixed(0)}° ${compassDirectionLabel(Number(roof.azimuth))}`],
            ['Facing (Panel Azimuth)', `${panelAzimuthDeg.toFixed(0)}° ${compassDirectionLabel(panelAzimuthDeg)}`],
            ['Sun Azimuth', `${currentSun.azimuthDeg.toFixed(0)}° ${compassDirectionLabel(currentSun.azimuthDeg)}`],
            ['Sun Altitude', `${currentSun.elevationDeg.toFixed(0)}°`],
          ].map(([label, value]) => (
            <Typography key={label} variant="caption" component="div" sx={{ color: '#fff', lineHeight: 1.6 }}>
              {label}: {value}
            </Typography>
          ))}
          <Typography variant="caption" component="div" sx={{ color: '#fff', lineHeight: 1.6 }}>
            Camera Heading: <span ref={headingTextRef}>0° N</span>
          </Typography>
        </Box>        )}
        <Stack
          direction="row"
          spacing={0.5}
          sx={{ position: 'absolute', top: 8, left: 8, bgcolor: 'rgba(0,0,0,0.55)', borderRadius: 1, p: 0.5 }}
        >
          {(['realistic', 'wireframe', 'xray'] as const).map((m) => (
            <Button
              key={m}
              size="small"
              variant={renderMode === m ? 'contained' : 'text'}
              onClick={() => setRenderMode(m)}
              sx={{ color: renderMode === m ? undefined : '#fff', minWidth: 0, px: 1 }}
            >
              {m === 'xray' ? 'X-Ray' : m[0].toUpperCase() + m.slice(1)}
            </Button>
          ))}
        </Stack>
        {/* Camera mode: Orbit (default) | Walk (first person). Walk is camera-only; leaving it restores the previous orbit view. Own group so the existing bottom toolbars are not widened. */}
        {!readOnly && (
        <Stack
          direction="row"
          spacing={0.5}
          sx={{ position: 'absolute', top: 8, left: 284, bgcolor: 'rgba(0,0,0,0.55)', borderRadius: 1, p: 0.5 }}
        >
          {([false, true] as const).map((w) => (
            <Button
              key={w ? 'walk' : 'orbit'}
              size="small"
              variant={walkMode === w ? 'contained' : 'text'}
              title={w ? 'Walk the roof in first person (WASD + mouse)' : 'Orbit / pan / zoom around the design'}
              onClick={() => setWalkMode(w)}
              sx={{ color: walkMode === w ? undefined : '#fff', minWidth: 0, px: 1 }}
            >
              {w ? 'Walk' : 'Orbit'}
            </Button>
          ))}
        </Stack>
        )}
        <Stack
          direction="row"
          spacing={0.5}
          sx={{ position: 'absolute', bottom: 8, left: 8, bgcolor: 'rgba(0,0,0,0.55)', borderRadius: 1, p: 0.5 }}
        >
          {onSwitchTo2D ? (
            <>
              <Button
                size="small"
                variant="contained"
                title="Switch to the 2D site map"
                onClick={onSwitchTo2D}
                sx={{ minWidth: 0, px: 1 }}
              >
                Switch to 2D
              </Button>
            </>
          ) : (
            <>
          {(['top', 'front', 'side', 'iso'] as const).map((v) => (
            <Button
              key={v}
              size="small"
              disabled={walkMode}
              onClick={() => setView(v)}
              sx={{ color: '#fff', minWidth: 0, px: 1, '&.Mui-disabled': { color: 'rgba(255,255,255,0.3)' } }}
            >
              {v === 'iso' ? '3D' : v[0].toUpperCase() + v.slice(1)}
            </Button>
          ))}
          <Button
            size="small"
            disabled={walkMode}
            onClick={() => orbitControlsRef.current?.reset()}
            sx={{ color: '#fff', minWidth: 0, px: 1, '&.Mui-disabled': { color: 'rgba(255,255,255,0.3)' } }}
          >
            Fit
          </Button>
          <Button
            size="small"
            variant={measuring ? 'contained' : 'text'}
            onClick={() => setMeasuring((v) => !v)}
            sx={{ color: measuring ? undefined : '#fff', minWidth: 0, px: 1 }}
          >
            Measure
          </Button>
          {!readOnly && (
          <Button
            size="small"
            variant={selectMode ? 'contained' : 'text'}
            title="Drag a box to select multiple panels — disables camera orbit while on"
            onClick={() => setSelectMode((v) => !v)}
            sx={{ color: selectMode ? undefined : '#fff', minWidth: 0, px: 1 }}
          >
            Select
          </Button>
          )}
            </>
          )}
        </Stack>
        {SHOW_LAYER_BAR && (
        <Stack
          direction="row"
          spacing={0.5}
          sx={{ position: 'absolute', bottom: 8, right: 68, bgcolor: 'rgba(0,0,0,0.55)', borderRadius: 1, p: 0.5 }}
        >
          {(
            [
              { key: 'satellite', label: 'Satellite', on: showSatellite, set: setShowSatellite },
              { key: 'grid', label: 'Grid', on: showGrid, set: setShowGrid },
              { key: 'walls', label: 'Walls', on: showWalls, set: setShowWalls },
              { key: 'obstacles', label: 'Obstacles', on: showObstacles, set: setShowObstacles },
              ...(siteBuildings.length > 0 ? [{ key: 'site-buildings', label: 'Site buildings', on: showSiteBuildings, set: setShowSiteBuildings }] : []),
              ...(surroundings && surroundings.buildings.length > 0
                ? [
                    { key: 'surroundings', label: 'Buildings', on: showSurroundings, set: setShowSurroundings },
                    ...(onBuildingShadowsChange
                      ? [{ key: 'building-shadows', label: 'Bldg shadows', on: buildingShadows, set: (v: boolean | ((p: boolean) => boolean)) => onBuildingShadowsChange(typeof v === 'function' ? v(buildingShadows) : v) }]
                      : []),
                    { key: 'surroundings-debug', label: 'Debug', on: showSurroundingsDebug, set: setShowSurroundingsDebug },
                  ]
                : []),
              { key: 'wiring', label: 'Wiring', on: showWiring, set: setShowWiring },
              { key: 'panels', label: 'Panels', on: showPanels, set: setShowPanels },
              { key: 'shadows', label: 'Shadows', on: showShadows, set: setShowShadows },
              { key: 'dimensions', label: 'Dims', on: showDimensions, set: setShowDimensions },
              { key: 'foundations', label: 'Foundations', on: showFoundations, set: setShowFoundations },
              { key: 'heatmap', label: 'Solar Irradiation', on: showHeatMap, set: setShowHeatMap },
              ...(!readOnly ? [{ key: 'info', label: 'Info', on: showInfo, set: setShowInfo }] : []),
            ] as const
          ).map((layer) => (
            <Chip
              key={layer.key}
              size="small"
              label={layer.label}
              variant={layer.on ? 'filled' : 'outlined'}
              color={layer.on ? 'primary' : 'default'}
              onClick={() => layer.set((v) => !v)}
              sx={{ color: layer.on ? undefined : '#fff', borderColor: layer.on ? undefined : 'rgba(255,255,255,0.5)' }}
            />
          ))}
        </Stack>
        )}
        {measuring && (
          <Chip
            size="small"
            color="info"
            label={measurePoints.length === 0 ? 'Click first point' : measurePoints.length === 1 ? 'Click second point' : 'Click to start a new measurement'}
            sx={{ position: 'absolute', top: 8, left: 8 }}
          />
        )}
        {(() => {
          const idx = siteBuildings.findIndex((b) => b.id === selectedSiteBuildingId);
          if (idx < 0 || !onUpdateSiteBuilding || !onDeleteSiteBuilding) return null;
          return (
            <SiteBuildingPanel
              building={siteBuildings[idx]}
              origin={origin}
              index={idx}
              onChange={onUpdateSiteBuilding}
              onDelete={onDeleteSiteBuilding}
              onClose={() => onSelectSiteBuilding?.(null)}
              locked={siteBuildingsLocked}
            />
          );
        })()}
        {(() => {
          const sel = showSurroundings ? surroundings?.buildings.find((b) => b.id === selectedBuildingId) : null;
          if (!sel) return null;
          const conf = sel.confidenceLabel ?? (sel.confidence >= 0.8 ? 'High' : sel.confidence >= 0.55 ? 'Medium' : 'Low');
          const o = surroundings?.origin;
          const cx = sel.footprint.reduce((t, p) => t + p.x, 0) / sel.footprint.length;
          const cy = sel.footprint.reduce((t, p) => t + p.y, 0) / sel.footprint.length;
          const [ll] = o ? toLatLng([{ x: cx, y: cy }], o) : [null];
          const saveHeight = async (value: number | null) => {
            if (!onEditBuildingHeight) return;
            setHeightSaving(true);
            try { await onEditBuildingHeight(sel.id, value); } finally { setHeightSaving(false); }
          };
          const draftNum = Number(heightDraft);
          const draftValid = heightDraft.trim() !== '' && Number.isFinite(draftNum) && draftNum >= 1 && draftNum <= 500;
          return (
            <Box sx={{ position: 'absolute', left: 8, bottom: 104, bgcolor: 'rgba(0,0,0,0.82)', color: '#fff', borderRadius: 1, px: 1.5, py: 1, fontSize: 12, lineHeight: 1.6, pointerEvents: 'auto', maxWidth: 260 }}>
              <b>Surrounding Building</b>
              <div style={{ opacity: 0.7 }}>{sel.id}</div>
              <div>Height: {sel.heightM.toFixed(1)} m</div>
              <div>Source: {heightSourceLabel(sel.heightSource)}</div>
              <div>Confidence: {conf}</div>
              <div>Distance: {sel.distanceM.toFixed(0)} m</div>
              {ll && <div>Location: {ll.lat.toFixed(5)}, {ll.lng.toFixed(5)}</div>}
              <div>Included in analysis: {sel.includedInAnalysis && buildingShadows ? 'Yes' : 'No'}</div>
              {onEditBuildingHeight && (
                <Stack direction="row" spacing={0.5} alignItems="center" sx={{ mt: 0.75 }}>
                  <TextField
                    size="small"
                    type="number"
                    placeholder="Height (m)"
                    value={heightDraft}
                    onChange={(e) => setHeightDraft(e.target.value)}
                    inputProps={{ min: 1, max: 500, step: 0.1, style: { padding: '3px 6px', color: '#fff', width: 70 } }}
                    sx={{ bgcolor: 'rgba(255,255,255,0.12)', borderRadius: 0.5 }}
                  />
                  <Button size="small" variant="contained" disabled={!draftValid || heightSaving} onClick={() => saveHeight(draftNum)} sx={{ minWidth: 0, px: 1, py: 0.25 }}>
                    Verify
                  </Button>
                  {sel.heightSource === 'user_verified' && (
                    <Button size="small" disabled={heightSaving} onClick={() => saveHeight(null)} sx={{ minWidth: 0, px: 1, py: 0.25, color: '#ffcc80' }}>
                      Reset
                    </Button>
                  )}
                </Stack>
              )}
            </Box>
          );
        })()}
        {onRefineBuildingHeights && surroundings && surroundings.buildings.length > 0 && (
          <Box sx={{ position: 'absolute', right: 8, bottom: 56, display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 0.5 }}>
            <Button size="small" variant="contained" color="info" disabled={refiningBuildingHeights} onClick={onRefineBuildingHeights}>
              {refiningBuildingHeights ? 'Sampling 3D tiles…' : 'Refine heights (3D Tiles)'}
            </Button>
            {(refineBuildingHeightsStatus || surroundings.tileProvider) && (
              <Box sx={{ bgcolor: 'rgba(0,0,0,0.7)', color: '#fff', borderRadius: 0.5, px: 1, py: 0.25, fontSize: 11, maxWidth: 260, textAlign: 'right' }}>
                {refineBuildingHeightsStatus || `Heights from ${surroundings.tileProvider}`}
              </Box>
            )}
          </Box>
        )}
      </Box>
      <Stack direction="row" spacing={2} alignItems="center" sx={{ mt: 1.5, px: 1 }} flexWrap="wrap" useFlexGap>
        <WbSunny fontSize="small" color="warning" />
        <TextField select size="small" label="Month" value={month} onChange={(e) => handleMonthChange(Number(e.target.value))} sx={{ width: 100 }}>
          {MONTH_NAMES.map((m, i) => (
            <MenuItem key={m} value={i}>
              {m}
            </MenuItem>
          ))}
        </TextField>
        <Typography variant="caption" sx={{ minWidth: 118, fontVariantNumeric: 'tabular-nums' }}>
          {formatSolarTime(hour)} solar time
        </Typography>
        <Tooltip title={playing ? 'Pause' : hour >= PLAY_TO_HR - 1e-6 ? 'Replay from 5:00 AM' : 'Play shadows 5:00 AM → 7:00 PM'}>
          <IconButton size="small" color="primary" aria-label={playing ? 'Pause shadow animation' : 'Play shadow animation'} onClick={handlePlayPause} data-testid="shadow-play">
            {playing ? <Pause fontSize="small" /> : hour >= PLAY_TO_HR - 1e-6 ? <Replay fontSize="small" /> : <PlayArrow fontSize="small" />}
          </IconButton>
        </Tooltip>
        <Tooltip title="Reset to 5:00 AM">
          <IconButton size="small" aria-label="Reset shadow animation to 5:00 AM" onClick={handleReset} data-testid="shadow-reset">
            <Replay fontSize="small" sx={{ transform: 'scaleX(-1)' }} />
          </IconButton>
        </Tooltip>
        <ToggleButtonGroup size="small" exclusive value={speed} onChange={(_, v) => v && setSpeed(v)} aria-label="Playback speed" sx={{ height: 26 }}>
          {[1, 2, 4].map((sp) => (
            <ToggleButton key={sp} value={sp} sx={{ px: 1, py: 0, fontSize: 12 }} data-testid={`shadow-speed-${sp}`}>
              {sp}x
            </ToggleButton>
          ))}
        </ToggleButtonGroup>
        <Slider size="small" value={hour} min={5} max={19} step={0.25} onChange={(_, v) => handleHourChange(v as number)} sx={{ maxWidth: 280 }} />
        <Typography variant="caption" color="text.secondary">
          {currentSun.elevationDeg > 0
            ? `☀ Altitude ${currentSun.elevationDeg.toFixed(0)}° · Azimuth ${currentSun.azimuthDeg.toFixed(
                0
              )}° ${compassDirectionLabel(currentSun.azimuthDeg)}`
            : 'Sun below horizon'}
        </Typography>
        <Typography variant="caption" color="text.secondary">
          Roof Orientation {Number(roof.azimuth).toFixed(0)}° {compassDirectionLabel(Number(roof.azimuth))}
        </Typography>
      </Stack>
      <Stack direction="row" spacing={1} sx={{ mt: 1, px: 1 }} flexWrap="wrap" useFlexGap>
        <Typography variant="caption" color="text.secondary" sx={{ alignSelf: 'center', mr: 0.5 }}>
          Quick view:
        </Typography>
        {[
          { label: 'Jun 21, 9AM', month: 5, hour: 9 },
          { label: 'Jun 21, 4PM', month: 5, hour: 16 },
          { label: 'Dec 21, 9AM', month: 11, hour: 9 },
          { label: 'Dec 21, 4PM', month: 11, hour: 16 },
        ].map((preset) => (
          <Chip
            key={preset.label}
            size="small"
            label={preset.label}
            variant={month === preset.month && hour === preset.hour ? 'filled' : 'outlined'}
            color={month === preset.month && hour === preset.hour ? 'primary' : 'default'}
            onClick={() => {
              setPlaying(false);
              setTimeTouched(true);
              setMonth(preset.month);
              setHour(preset.hour);
              simHourRef.current = preset.hour;
            }}
          />
        ))}
      </Stack>
      {belowShadows && <Box sx={{ mt: 1.5 }}>{belowShadows}</Box>}
    </Box>
  );
});

export default RoofDesigner3D;
