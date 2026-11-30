# Shadow analysis

Which panels are shaded, by what, and how much sunlight that costs over a year.
Self-contained: this folder, one router and one test file. It reads saved check
data and changes nothing (verdict, score and generation estimate are untouched).

| File | What it does |
|---|---|
| `scene.py` | Saved boundary, panel layout and obstacles -> roof-local metres |
| `sun.py` | Sun position, sunlight on a tilted panel, cloudless-sky model |
| `weather.py` | PVGIS typical year (free, no key), disk cache, fallback |
| `geometry.py` | Ray tests: obstacle blocks, panel rows, visible sky |
| `analysis.py` | The yearly report |
| `heatmap.py` | Sunlight over the roof, and one day's moving shade |
| `settings.py` | Every tunable number |

Outside this folder: `routers/app_shadow.py`, `tests/test_shadow.py`, one
`include_router` line in `main.py`. Screen: `frontend/components/shadow-analysis/`.

## Endpoints (the check's owner, or an admin)

- `GET /app/checks/{id}/shading`
- `GET /app/checks/{id}/shading/heatmap?mode=annual|monthly|day|instant&date=&hour=&cellSizeM=`
- `GET /app/checks/{id}/shading/day-timeline?date=YYYY-MM-DD`

## Method

Ported from VAB Energies (`shading3d.ts`, `solarSimulation.service.ts`,
`pvgisTmy.service.ts`, `irradianceAnalysis.service.ts`) with these changes:

- Loss is sunlight **energy** lost, not the share of time shaded.
- Five points per panel instead of the centre only.
- Rows are traced as real tilted rectangles at their real positions. VAB's
  row-shading formula compared the shadow with the wrong distance and is not
  used.
- Panels lying on a roof plane cannot shade each other.

## Limits

- Only marked rooftop obstacles and the panel rows are counted. No trees off
  the roof, neighbouring buildings or parapet walls.
- Obstacle heights are typical values per type
  (`packages/config-packs/rooftop_v1.yaml`, `obstacle_heights_m`).
- The roof is treated as flat. Panels on roof planes steeper than
  `SLOPED_ROOF_LIMIT_DEG` are left out and reported.
- Energy lost is taken as proportional to shaded area. A real panel string can
  lose more from partial shade.
- Times are solar time; weather is a typical year, not a forecast.

## Tests

    .venv/Scripts/python.exe -m pytest src/solarfit/tests/test_shadow.py
