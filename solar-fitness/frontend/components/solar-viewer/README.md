# 3D roof viewer

The VAB Energies 3D roof view, showing a Solar-Lead check: building, panels,
obstacles by type, sun and moving shadows, camera views and a sunlight heat
map. View only.

| Path | What it is |
|---|---|
| `SolarViewerPanel.tsx` | Loads the data, heat-map controls, fallback to the older view |
| `VabViewer.tsx` | The viewer with this app's data, loaded on demand |
| `ViewerBoundary.tsx` | Shows the older view if the viewer crashes |
| `api.ts` | Calls to `backend/.../routers/app_viewer3d.py` |
| `adapter/` | Converts Solar-Lead data to the viewer's shapes, with tests |
| `vab/` | Code copied from VAB Energies |

Plugged in by `components/panorama/Scene3DSection.tsx` (customer result page
and admin review). Set `NEXT_PUBLIC_VIEWER_3D=classic` to use only the older
view.

## Adapter tests (from `frontend/`)

    node --test components/solar-viewer/adapter/adapter.test.mjs

## About `vab/`

Copied from the VAB-Energies repository, branch `main`, commit `a885cca9`
(25 November 2026), folder
`frontend-src/src/modules/design/solarDesignStudio/`, keeping the same
relative paths. Nothing here reads from that repository: these files are this
app's own copy.

`icons.tsx` and `Box.tsx` are Solar-Lead files. Every other file is VAB's, with
`'use client'` added to the `.tsx` ones and these changes (re-apply them if a
newer copy is brought in):

1. `components/RoofDesigner3D.tsx`: the VAB server call for the satellite
   picture is removed; only `SatelliteFetcherContext` supplies it.
2. `types.ts` and `RoofDesigner3D.tsx`: a panel may carry its own `width_m`
   and `height_m` (portrait and landscape can be mixed).
3. `RoofDesigner3D.tsx`: with `readOnly`, the Orbit/Walk switch and the panel
   Select button are hidden.
4. `RoofDesigner3D.tsx`, `WalkMode.tsx`, `SiteBuildingPanel.tsx`: icons come
   from `../icons` (lucide-react), `Box` from `../Box`.
5. `components/CompassBadge.tsx`: only `FacingMarker` is kept.

## What the picture does not show

- Sloped, gable and hip roofs: drawn as one flat roof, panels at their real
  tilt and direction.
- Windows, doors and balconies are decoration.
- Neighbouring buildings, trees off the roof, wiring and equipment.
- Object shapes and heights are typical values for their type.

## Costs

Opening the 3D view asks Google for the elevation model (Solar API) and a
satellite picture (Static Maps). Both are billable. Nothing is requested until
the panel is opened.
