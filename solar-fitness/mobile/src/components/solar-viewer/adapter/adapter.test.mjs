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
  assert.equal(racked.structureHeightM, 1.2);
  assert.equal(racked.panels[0].front_leg_m, 1.2);
  const sloped = toViewerModel(context({ panels: [packed(0, 0, 180, { tilt: 22, segmentIndex: 0 })] }), 9);
  assert.equal(sloped.structureHeightM, 0.1);
  assert.match(sloped.notes.join(" "), /Sloped roof/);
  assert.doesNotMatch(sloped.notes.join(" "), /earlier version/);
});

test("racks stand at the backend's height; panels on a slope stay down beside them", () => {
  const model = toViewerModel(
    context({
      rackFrontLegM: 1.5,
      panels: [packed(-4, 0, 180), packed(4, 0, 90, { tilt: 22, segmentIndex: 1 })],
    }),
    9,
  );
  assert.deepEqual(model.panels.map((p) => p.front_leg_m), [1.5, 0.1]);
  assert.equal(model.structureHeightM, 1.5);
});

test("a flat layout from the earlier packing is reported", () => {
  const model = toViewerModel(context({ panels: [packed(0, 0, 108, { tilt: 5, segmentIndex: 0 })] }), 9);
  assert.equal(model.panels[0].front_leg_m, 0.1);
  assert.match(model.notes.join(" "), /lying on the roof by an earlier version/);
});

for (const [winding, ring] of [["anticlockwise", roof], ["clockwise", [...roof].reverse()]]) {
  test(`every roof gets a parapet wall on each edge (corners ${winding})`, () => {
    const { roof: built } = toViewerModel(context({ boundary: ring }), 8);
    assert.deepEqual(built.walls.map((w) => w.edge_index), [0, 1, 2, 3]);
    assert.ok(built.walls.every((w) => w.wall_type === "parapet" && w.height_m === 1 && w.thickness_m === 0.15));
    close(built.walls.reduce((sum, w) => sum + w.length_m, 0), 72, 0.05, "all the way round");
    // The roof itself does not move up or get thicker.
    close(built.elevation, 7.85, 1e-9, "elevation");
    assert.equal(built.parapet_height_m, 0);
    for (const wall of built.walls) {
      // Each wall faces away from the middle of the roof.
      const [a, b] = toLocalMeters([wall.start_point, wall.end_point], polygonCentroidLatLng(ring));
      const outward = Math.atan2((a.x + b.x) / 2, (a.y + b.y) / 2) / DEG;
      close(turn(wall.azimuth_deg, outward), 0, 0.5, "faces outward");
    }
  });
}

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

const box = (w, l) => [[0, 0], [w, 0], [w, l], [0, l]];
const drawn = (type, points) =>
  toViewerModel(context({ obstacles: [{ id: "o", type, heightM: 2, polygon: ll(points) }] }), 8)
    .obstacles[0];

test("a detected outline with rounded corners is drawn exactly, not as a bigger box", () => {
  // 7 x 6 m with the corners cut back 1.2 m: fills most of its box, yet the
  // box's corners stand well clear of it.
  const rounded = [[1.2, 0], [5.8, 0], [7, 1.2], [7, 4.8], [5.8, 6], [1.2, 6], [0, 4.8], [0, 1.2]];
  const obstacle = drawn("lift_room", rounded);
  assert.ok(Array.isArray(obstacle.geometry));
  assert.equal(obstacle.geometry.length, rounded.length);
});

test("an outline with a deep notch is not filled in", () => {
  const notched = [[0, 0], [4, 0], [4, 4], [2.2, 4], [2.2, 2], [1.8, 2], [1.8, 4], [0, 4]];
  assert.ok(Array.isArray(drawn("hvac_unit", notched).geometry));
});

test("a nearly exact rectangle still gets its detailed model", () => {
  const wobbly = [[0, 0], [1.5, 0.04], [3, 0], [3, 2], [0, 2]];
  assert.ok(!Array.isArray(drawn("lift_room", wobbly).geometry));
});

test("staircases and parapets keep their outline even when rectangular", () => {
  for (const type of ["staircase", "parapet"]) {
    assert.ok(Array.isArray(drawn(type, box(4, 3)).geometry), type);
  }
});

test("round models are used only on a nearly square footprint, and stay on it", () => {
  assert.ok(Array.isArray(drawn("water_tank", box(3, 1.5)).geometry));
  assert.ok(Array.isArray(drawn("tree", box(1, 4)).geometry));
  const tank = drawn("water_tank", box(2, 1.8));
  assert.ok(!Array.isArray(tank.geometry));
  close(tank.width, 1.8, 0.02, "tank width");
  close(tank.length, 1.8, 0.02, "tank length");
  // The tree's crown reaches 10% past the size it is given.
  close(drawn("tree", box(3, 3)).width * 1.1, 3, 0.02, "tree crown");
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
