// Tests for toViewerModel.ts. Run from frontend/:
//   node --test components/solar-viewer/adapter/adapter.test.mjs
// The TypeScript files are compiled in memory with the project's own
// `typescript`, so no test framework is needed.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const ts = require("typescript");
const here = dirname(fileURLToPath(import.meta.url));
const cache = new Map();

function load(file) {
  if (cache.has(file)) return cache.get(file).exports;
  const compiled = { exports: {} };
  cache.set(file, compiled);
  const { outputText } = ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const localRequire = (id) =>
    id.startsWith(".") ? load(resolve(dirname(file), `${id}.ts`)) : require(id);
  new Function("require", "module", "exports", outputText)(localRequire, compiled, compiled.exports);
  return compiled.exports;
}

const { toViewerModel, toViewerHeatmap, toViewerTimeline, vabObstacleType } = load(resolve(here, "toViewerModel.ts"));
const { toLatLng, toLocalMeters, polygonCentroidLatLng } = load(resolve(here, "../vab/geo.ts"));

const ORIGIN = { lat: 17.385, lng: 78.4867 };
const DEG = Math.PI / 180;
const ll = (points) => toLatLng(points.map(([x, y]) => ({ x, y })), ORIGIN);
const roof = ll([[-10, -8], [10, -8], [10, 8], [-10, 8]]);
const close = (actual, expected, tolerance, label) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: ${actual} not within ${tolerance} of ${expected}`);
const turn = (a, b) => ((a - b + 540) % 360) - 180;

/** A footprint as the backend saves it: corner 0 -> 1 runs up the slope. */
function packed(cx, cy, facing, { slant = 1.879, width = 1.045, tilt = 15, reversed = false, ...rest } = {}) {
  const f = [Math.sin(facing * DEG), Math.cos(facing * DEG)]; // towards the low edge
  const s = [f[1], -f[0]];
  const run = slant * Math.cos(tilt * DEG);
  const at = (down, side) => [cx + f[0] * down + s[0] * side, cy + f[1] * down + s[1] * side];
  let corners = [at(run / 2, -width / 2), at(-run / 2, -width / 2), at(-run / 2, width / 2), at(run / 2, width / 2)];
  if (reversed) corners = [corners[2], corners[3], corners[0], corners[1]];
  return { corners: ll(corners), azimuthDeg: facing, tiltDeg: tilt, segmentIndex: null, ...rest };
}

const context = (extra) => ({ status: "ok", reason: null, boundary: roof, obstacles: [], panels: [], panelWatts: 400, ...extra });

/** World direction (east, north) the viewer's panel surface leans towards,
 *  using the viewer's own transform: turn about the vertical axis by
 *  `rotation`, after tilting by -tilt about the panel's own east axis. */
function viewerFacing(panel) {
  const tilt = panel.tilt * DEG;
  const turnRad = panel.rotation * DEG;
  // Surface normal before the turn, in three.js axes (x east, y up, z south).
  const local = [0, Math.cos(tilt), -Math.sin(tilt)];
  const x = local[0] * Math.cos(turnRad) + local[2] * Math.sin(turnRad);
  const z = -local[0] * Math.sin(turnRad) + local[2] * Math.cos(turnRad);
  return (Math.atan2(x, -z) / DEG + 360) % 360;
}

for (const facing of [0, 90, 135, 180, 189.21, 270]) {
  for (const [shape, size] of [["portrait", { slant: 1.879, width: 1.045 }], ["landscape", { slant: 1.045, width: 1.879 }]]) {
    for (const reversed of [false, true]) {
      test(`panel facing ${facing}, ${shape}${reversed ? ", ring saved the other way round" : ""}`, () => {
        const input = packed(2, -1, facing, { ...size, reversed });
        const model = toViewerModel(context({ panels: [input] }), 8);
        const panel = model.panels[0];
        close(turn(viewerFacing(panel), facing), 0, 0.5, "surface faces");
        close(turn(model.panelAzimuthDeg, facing), 0, 0.5, "reported facing");
        close(panel.height_m, size.slant, 0.02, "slope length");
        close(panel.width_m, size.width, 0.02, "width");
        assert.deepEqual(model.notes, []);

        // Rebuilt top-down corners land on the saved ones.
        const origin = polygonCentroidLatLng(roof);
        const saved = toLocalMeters(input.corners, origin);
        const a = panel.rotation * DEG;
        const halfW = panel.width_m / 2;
        const halfD = (panel.height_m * Math.cos(panel.tilt * DEG)) / 2;
        for (const [u, v] of [[-halfW, -halfD], [halfW, -halfD], [halfW, halfD], [-halfW, halfD]]) {
          const corner = { x: panel.x + u * Math.cos(a) - v * Math.sin(a), y: panel.y + u * Math.sin(a) + v * Math.cos(a) };
          const nearest = Math.min(...saved.map((p) => Math.hypot(p.x - corner.x, p.y - corner.y)));
          close(nearest, 0, 0.02, "corner");
        }
      });
    }
  }
}

test("an outline laid at the wrong angle is followed and reported", () => {
  const input = { ...packed(0, 0, 180), azimuthDeg: 135 };
  const model = toViewerModel(context({ panels: [input] }), 8);
  close(turn(viewerFacing(model.panels[0]), 180), 0, 0.5, "follows the outline");
  assert.match(model.notes.join(" "), /wrong angle/);
});

test("roof, heights and rack or flush legs", () => {
  const racked = toViewerModel(context({ panels: [packed(0, 0, 180)] }), 9);
  close(racked.roof.elevation, 8.85, 1e-9, "elevation");
  assert.equal(racked.roof.roof_type, "flat_rcc");
  close(racked.roof.area_sqft / 10.7639, 320, 0.5, "area");
  close(racked.latitude, ORIGIN.lat, 1e-6, "latitude");
  assert.equal(racked.structureHeightM, 0.3);
  const sloped = toViewerModel(context({ panels: [packed(0, 0, 180, { tilt: 22, segmentIndex: 0 })] }), 9);
  assert.equal(sloped.structureHeightM, 0.1);
  assert.match(sloped.notes.join(" "), /Sloped roof/);
});

test("a rectangular obstacle becomes centre, size and turn; an odd one keeps its outline", () => {
  const c = Math.cos(30 * DEG), s = Math.sin(30 * DEG);
  const turned = [[-1, -0.5], [1, -0.5], [1, 0.5], [-1, 0.5]].map(([u, v]) => [3 + u * c - v * s, 2 + u * s + v * c]);
  const lShape = [[0, 0], [4, 0], [4, 1], [1, 1], [1, 4], [0, 4]];
  const model = toViewerModel(
    context({
      obstacles: [
        { id: "a", type: "hvac_unit", heightM: 1, polygon: ll(turned) },
        { id: "b", type: "parapet", heightM: 1, polygon: ll(lShape) },
      ],
    }),
    8,
  );
  const [rect, odd] = model.obstacles;
  assert.equal(rect.type, "hvac");
  const centre = toLocalMeters([rect.geometry], polygonCentroidLatLng(roof))[0];
  close(centre.x, 3, 0.02, "centre x");
  close(centre.y, 2, 0.02, "centre y");
  close(Math.max(rect.width, rect.length), 2, 0.02, "long side");
  close(Math.min(rect.width, rect.length), 1, 0.02, "short side");
  // The width axis is the 1 m side, at 30 + 90 degrees (a rectangle repeats every 180).
  close(((rect.rotation_deg - 120) % 180 + 270) % 180 - 90, 0, 0.5, "turn");
  assert.equal(odd.type, "parapet_structure");
  assert.ok(Array.isArray(odd.geometry));
  assert.equal(odd.rotation_deg, 0);
});

test("obstacle type names are translated", () => {
  const pairs = {
    hvac_unit: "hvac", solar_water_heater: "solar_heater", parapet: "parapet_structure",
    existing_solar_panel: "existing_solar_panels", vent: "chimney", antenna: "other",
    water_tank: "water_tank", tree: "tree", something_new: "other",
  };
  for (const [from, to] of Object.entries(pairs)) assert.equal(vabObstacleType(from), to, from);
  assert.equal(vabObstacleType(null), "other");
});

test("no layout still gives the building; no outline gives nothing", () => {
  assert.equal(toViewerModel(context({}), 8).panels.length, 0);
  assert.equal(toViewerModel(context({ boundary: [] }), 8), null);
  assert.equal(toViewerModel(context({ status: "no_data" }), 8), null);
});

test("heat map and timeline pass through only when the backend says ok", () => {
  assert.equal(toViewerHeatmap({ status: "no_data", reason: "x" }), null);
  assert.equal(toViewerTimeline({ status: "no_data", reason: "x" }), null);
  const heatmap = toViewerHeatmap({
    status: "ok", mode: "annual", date: null, hour: null, weatherSource: "pvgis_tmy",
    gridCellSizeM: 1, originLat: 1, originLng: 2, cells: [], stats: {},
  });
  assert.equal(heatmap.analysis_type, "annual");
  assert.equal(heatmap.grid_cell_size_m, 1);
});
