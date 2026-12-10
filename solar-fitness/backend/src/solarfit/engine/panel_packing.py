"""Lays real solar panels inside the usable roof polygon.

Owner note: capacity is Person 2's slice (CON-07), and this changes how
it can be derived — see the warning at the bottom of this docstring.
The geometry is built here because engine/area.py's usable polygon is
Person 1's, and splitting the two across modules would mean re-deriving
the projection on the other side.

Why this exists
---------------
Capacity has been ``usable_area_m2 * 0.2 kWp/m2`` — an area times a
density constant. That answers "how much roof is there" but never "where
would the panels go", so nothing could draw a layout, and a roof with an
awkward shape scored the same as a clean rectangle of equal area.

This packs actual modules into the actual shape: rows running across the
slope, spaced so one row does not shade the next, with walkways every few
rows, and every panel required to lie wholly inside the usable polygon.

How the rows are laid
---------------------
Panels are packed on an axis-aligned grid in a frame ROTATED so that
"up-slope" points along +y. Doing it the other way — rotating each panel
in place on a north-aligned grid — leaves ragged, unusable slivers along
every edge that is not north-south, and no roof faces due north.

    rotate polygon by (azimuth - 180)  ->  pack axis-aligned  ->  rotate panels back

`azimuth` is the compass bearing the panels FACE (down-slope), clockwise
from north, as Google's roof segments report it; shapely rotates
counter-clockwise. Turning by (azimuth - 180) therefore points the facing
direction at -y and up-slope at +y. Each footprint ring comes back with
corners[0] -> corners[1] running up-slope.

Row pitch is derived, not guessed: a row's shadow at winter-solstice noon
is ``panel_rise / tan(solar_altitude)``, with the altitude from the
site's own latitude. A flat array needs almost no gap; a steeply tilted
one at high latitude needs a lot. A configured floor keeps some airflow
either way.

WARNING for whoever wires this into capacity
--------------------------------------------
The polygon this receives is ALREADY post-setback and post-exclusion, and
is deliberately PRE-utilisation. AREA-05's utilisation factor is a
statistical stand-in for exactly the walkways and row spacing placed
explicitly here. Multiplying a packed count by it again deducts the same
allowance twice — assert_not_double_derated() below exists to make that
mistake loud rather than quiet.

Expect a packed count to come out BELOW ``usable_area_m2 * 0.2``: the
density constant assumes tidy wall-to-wall coverage, and a real layout
loses area to walkways, row gaps and edges that do not divide evenly.
That is a truer number, not a broken one.
"""

import logging
import math
from dataclasses import dataclass

from shapely.affinity import rotate
from shapely.geometry import Polygon, box
from shapely.geometry.base import BaseGeometry
from shapely.ops import unary_union
from shapely.prepared import prep

from solarfit.packs import config_pack

logger = logging.getLogger(__name__)

# Earth's axial tilt. The sun is lowest at winter solstice noon, which is
# the worst case a row-spacing rule has to survive.
_AXIAL_TILT_DEG = 23.45

# Below this the sun never clears the horizon usefully and the shadow
# formula diverges; the configured floor takes over instead.
_MIN_SOLAR_ALTITUDE_DEG = 5.0


@dataclass(frozen=True)
class PackedPanel:
    """One module, in the same projected CRS as the polygon it was packed into."""

    footprint: Polygon
    watts: float
    row: int


@dataclass(frozen=True)
class PackedLayout:
    panels: list[PackedPanel]
    panel_watts: float
    tilt_deg: float
    azimuth_deg: float
    row_gap_m: float
    # Candidate rectangles generated but rejected for failing full-footprint
    # containment — a geometry-rejection count, distinct from panels later
    # trimmed by select_for_target_capacity() for capacity reasons.
    rejected_count: int = 0
    # Which orientation actually produced this layout ("portrait"/"landscape") —
    # set by pack_panels() itself so pack_panels_best_orientation() can report
    # which of its two attempts won.
    orientation: str = "portrait"

    @property
    def count(self) -> int:
        return len(self.panels)

    @property
    def kwp(self) -> float:
        return self.count * self.panel_watts / 1000.0


def solar_noon_altitude_deg(latitude_deg: float) -> float:
    """Sun elevation at winter-solstice noon, the worst case for shading.

    Northern hemisphere: 90 - latitude - axial tilt. Mirrored for the
    south. Floored, because near the poles the formula goes negative and
    a negative altitude would produce an infinite row gap.
    """
    altitude = 90.0 - abs(latitude_deg) - _AXIAL_TILT_DEG
    return max(altitude, _MIN_SOLAR_ALTITUDE_DEG)


def row_gap_m(panel_length_m: float, tilt_deg: float, latitude_deg: float, floor_m: float) -> float:
    """Clear ground a row needs behind it so it does not shade the next.

    The rear edge of a tilted panel stands ``length * sin(tilt)`` above
    the roof, and that height casts ``rise / tan(altitude)`` of shadow at
    the worst moment of the year. A flat panel casts none, which is why
    the configured floor matters — rows still need airflow and access.
    """
    rise = panel_length_m * math.sin(math.radians(tilt_deg))
    shadow = rise / math.tan(math.radians(solar_noon_altitude_deg(latitude_deg)))
    return max(shadow, floor_m)


def assert_not_double_derated(packed_kwp: float, utilisation_factor: float) -> None:
    """Guard the one mistake that silently halves a customer's system.

    A packed layout has already paid for its walkways and row gaps in
    geometry. Applying AREA-05's utilisation factor on top charges for
    them twice. This raises rather than warns: a quietly undersized
    system looks perfectly plausible on a result page.
    """
    if not 0 < utilisation_factor <= 1:
        raise ValueError(f"utilisation_factor out of range: {utilisation_factor}")
    if utilisation_factor < 1:
        raise ValueError(
            "packed capacity must not be multiplied by the utilisation factor — "
            "the packer already placed the walkways and row spacing that factor "
            f"stands in for (would have turned {packed_kwp:.2f} kWp into "
            f"{packed_kwp * utilisation_factor:.2f} kWp)"
        )


def pack_panels(
    usable_polygon_metric: BaseGeometry,
    *,
    latitude_deg: float,
    tilt_deg: float | None = None,
    azimuth_deg: float | None = None,
    panel_length_m: float | None = None,
    panel_width_m: float | None = None,
    panel_watts: float | None = None,
    params: dict | None = None,
) -> PackedLayout:
    """Fill `usable_polygon_metric` with panels.

    The polygon must be in a PROJECTED CRS — metres, not degrees (§17).
    engine/area.py's ``UsableRoof.polygon_metric`` is exactly that, and is
    the intended input.

    `tilt_deg`/`azimuth_deg` come from the roof segment when known; the
    config-pack defaults are used only when the roof does not say.
    Everything else falls back to the pack, but the Solar API's own panel
    dimensions and wattage are preferred when the caller has them.
    """
    settings = {**config_pack.get_panel_packing_params(), **(params or {})}

    length = float(panel_length_m or settings["panel_length_m"])
    width = float(panel_width_m or settings["panel_width_m"])
    watts = float(panel_watts or settings["panel_watts"])
    tilt = float(settings["default_tilt_deg"] if tilt_deg is None else tilt_deg)
    azimuth = float(settings["default_azimuth_deg"] if azimuth_deg is None else azimuth_deg)

    # PORTRAIT runs the long side up the slope, which is the direction
    # rows advance in. LANDSCAPE turns each module a quarter turn.
    portrait = str(settings["orientation"]).lower() != "landscape"
    orientation_name = "portrait" if portrait else "landscape"

    if usable_polygon_metric is None or usable_polygon_metric.is_empty:
        return PackedLayout([], watts, tilt, azimuth, 0.0, rejected_count=0, orientation=orientation_name)

    along = length if portrait else width  # up-slope, the shaded direction
    across = width if portrait else length  # along the row

    gap = row_gap_m(along, tilt, latitude_deg, float(settings["min_row_gap_m"]))
    # A tilted panel occupies less ground than its length — the row pitch
    # is the FOOTPRINT plus the shadow gap, not the panel plus the gap.
    row_pitch = along * math.cos(math.radians(tilt)) + gap
    col_pitch = across + float(settings["panel_gap_m"])
    path_width = float(settings["maintenance_path_m"])
    rows_between_paths = int(settings["rows_between_paths"])

    # Pack in a frame where up-slope is +y, then rotate the result back.
    origin = usable_polygon_metric.centroid
    turn = azimuth - 180.0
    working = rotate(usable_polygon_metric, turn, origin=origin, use_radians=False)
    min_x, min_y, max_x, max_y = working.bounds

    panels: list[PackedPanel] = []
    rejected_count = 0
    y = min_y
    row_index = 0
    while y + along * math.cos(math.radians(tilt)) <= max_y:
        row_height = along * math.cos(math.radians(tilt))
        x = min_x
        placed_in_row = 0
        while x + across <= max_x:
            candidate = box(x, y, x + across, y + row_height)
            # contains(), not intersects(): a panel hanging over the roof
            # edge or into an exclusion cannot be installed there.
            if working.contains(candidate):
                panels.append(
                    PackedPanel(
                        footprint=rotate(candidate, -turn, origin=origin, use_radians=False),
                        watts=watts,
                        row=row_index,
                    )
                )
                placed_in_row += 1
            else:
                rejected_count += 1
            x += col_pitch

        if placed_in_row:
            row_index += 1
        # A maintenance path every few rows, wide enough to carry a panel.
        extra = (
            path_width
            if rows_between_paths > 0 and row_index > 0 and row_index % rows_between_paths == 0
            else 0.0
        )
        y += row_pitch + extra

    logger.info(
        "Packed %d panels (%.2f kWp), rejected %d candidates, into %.1f m2 "
        "at tilt %.1f / azimuth %.1f, row gap %.2f m, orientation %s",
        len(panels),
        len(panels) * watts / 1000.0,
        rejected_count,
        usable_polygon_metric.area,
        tilt,
        azimuth,
        gap,
        orientation_name,
    )
    return PackedLayout(
        panels, watts, tilt, azimuth, gap, rejected_count=rejected_count, orientation=orientation_name
    )


def pack_panels_best_orientation(
    usable_polygon_metric: BaseGeometry,
    *,
    latitude_deg: float,
    tilt_deg: float | None = None,
    azimuth_deg: float | None = None,
    panel_length_m: float | None = None,
    panel_width_m: float | None = None,
    panel_watts: float | None = None,
    params: dict | None = None,
) -> PackedLayout:
    """Packs both portrait and landscape and keeps whichever fits more panels.

    pack_panels()'s own contract, config-driven default orientation, and
    single-call behaviour are unchanged — this just calls it twice with the
    orientation forced each way (params always wins over the config-pack
    default, since pack_panels() merges params over config) and picks the
    winner. Ties keep portrait.
    """
    base_params = dict(params or {})
    portrait = pack_panels(
        usable_polygon_metric,
        latitude_deg=latitude_deg,
        tilt_deg=tilt_deg,
        azimuth_deg=azimuth_deg,
        panel_length_m=panel_length_m,
        panel_width_m=panel_width_m,
        panel_watts=panel_watts,
        params={**base_params, "orientation": "portrait"},
    )
    landscape = pack_panels(
        usable_polygon_metric,
        latitude_deg=latitude_deg,
        tilt_deg=tilt_deg,
        azimuth_deg=azimuth_deg,
        panel_length_m=panel_length_m,
        panel_width_m=panel_width_m,
        panel_watts=panel_watts,
        params={**base_params, "orientation": "landscape"},
    )
    return portrait if portrait.count >= landscape.count else landscape


def select_for_target_capacity(layout: PackedLayout, target_kwp: float | None) -> PackedLayout:
    """Keep only as many packed panels as the target system needs.

    `pack_panels` fills the whole usable polygon — every module that
    physically fits. Installing all of them regardless of what the
    customer actually asked for is exactly the "why fill the whole roof"
    problem this exists to avoid: the roof's technical maximum
    (``layout.kwp``) and the customer's recommended system size
    (typically CON-05's bill-based figure) are different numbers, and the
    smaller one wins.

    Panels are kept in packing order (row by row, front to back) rather
    than re-sorted by any per-panel yield estimate — this layout does not
    carry one (every panel here has identical `watts`, by construction).
    `target_kwp=None` (no capacity resolved yet) returns an empty
    selection, not the full layout — never show a layout the capacity
    figure it should match hasn't actually sized.
    """
    empty = PackedLayout(
        [],
        layout.panel_watts,
        layout.tilt_deg,
        layout.azimuth_deg,
        layout.row_gap_m,
        rejected_count=layout.rejected_count,
        orientation=layout.orientation,
    )
    if target_kwp is None or target_kwp <= 0 or not layout.panels:
        return empty

    target_watts = target_kwp * 1000.0
    kept: list[PackedPanel] = []
    total_watts = 0.0
    for panel in layout.panels:
        if total_watts >= target_watts:
            break
        kept.append(panel)
        total_watts += panel.watts

    # rejected_count/orientation describe pack_panels()'s own geometry
    # rejections — a capacity-driven truncation here is not a geometry
    # rejection, so both are carried through unchanged.
    return PackedLayout(
        kept,
        layout.panel_watts,
        layout.tilt_deg,
        layout.azimuth_deg,
        layout.row_gap_m,
        rejected_count=layout.rejected_count,
        orientation=layout.orientation,
    )


def to_wgs84_rings(layout: PackedLayout, epsg: int) -> list[list[tuple[float, float]]]:
    """Packed panels -> (lng, lat) rings, ready to draw on a map.

    Mirrors engine/panel_layout.py's output shape so the same overlay can
    render a packed layout and Google's, without the frontend caring
    which produced it.
    """
    from pyproj import Transformer
    from shapely.ops import transform as shapely_transform

    to_wgs84 = Transformer.from_crs(f"EPSG:{epsg}", "EPSG:4326", always_xy=True).transform
    return [
        list(shapely_transform(to_wgs84, panel.footprint).exterior.coords)[:4]
        for panel in layout.panels
    ]


# ---------------------------------------------------------------------------
# One neat block
# ---------------------------------------------------------------------------
#
# pack_panels() fills every spot a panel fits, so a roof cut up by an obstacle
# gets rows of different lengths scattered round it. pack_block() lays the
# system as ONE organised block instead: straight rows, the same number of
# panels in each with the columns lined up (only the last row may be shorter
# when the count does not divide evenly), rows the smallest shade-free gap
# apart (row_gap_m), as few rows as possible — one row when it fits — and the
# block as near the middle of the usable roof as it can sit. When the whole
# system does not fit as one block, the block holds as many panels as fit.
#
# Finding where a block fits: the usable polygon is sampled on a fine grid
# (cell centres inside or not), and a summed-area table answers "does this
# rectangle lie wholly inside?" for every position at once. The chosen
# position is then checked exactly, panel by panel, against the polygon.

# Grid cell for the fit search (metres); coarser on big roofs to bound the work.
_BLOCK_CELL_M = 0.05
_BLOCK_MAX_CELLS_PER_SIDE = 500
# Nearest-to-centre positions checked exactly before a shape is given up on.
_BLOCK_EXACT_TRIES = 50
# Upper bound on block shapes tried for one facing/orientation (very large roofs).
_BLOCK_MAX_SHAPES = 3000


def panels_for_kwp(kwp: float | None, panel_watts: float | None = None) -> int:
    """Panels a system of `kwp` needs: rounded UP, like select_for_target_capacity()
    (3 kW of 540 W -> 6 panels = 3.24 kWp). 0 for no / non-positive size."""
    if not kwp or kwp <= 0:
        return 0
    watts = float(panel_watts or config_pack.get_panel_packing_params()["panel_watts"])
    return math.ceil(kwp * 1000.0 / watts - 1e-9)


def _wall_aligned_azimuth(polygon: BaseGeometry | None, base_azimuth: float) -> float | None:
    """The facing, within 45 degrees of `base_azimuth`, whose rows run
    parallel to the roof's walls (the sides of its minimum rotated
    rectangle). None when there is no shape to align to, or when the
    requested facing is already aligned."""
    if polygon is None or polygon.is_empty:
        return None
    rectangle = polygon.minimum_rotated_rectangle
    if rectangle.geom_type != "Polygon":
        return None
    (x0, y0), (x1, y1) = list(rectangle.exterior.coords)[:2]
    wall_deg = math.degrees(math.atan2(y1 - y0, x1 - x0))
    # Packing turns the polygon by (azimuth - 180) before laying axis-aligned
    # rows, so rows follow the walls when that turn cancels the wall angle
    # (mod 90). Pick the smallest such change from the base facing.
    change = (-wall_deg - (base_azimuth - 180.0)) % 90.0
    if change > 45.0:
        change -= 90.0
    if abs(change) < 0.5:
        return None
    return (base_azimuth + change) % 360.0


class _FitGrid:
    """Which axis-aligned rectangles lie wholly inside `working` (see above)."""

    def __init__(self, working: BaseGeometry):
        import numpy as np
        import shapely

        self.np = np
        self.min_x, self.min_y, max_x, max_y = working.bounds
        span = max(max_x - self.min_x, max_y - self.min_y)
        self.cell = max(_BLOCK_CELL_M, span / _BLOCK_MAX_CELLS_PER_SIDE)
        self.nx = max(math.ceil((max_x - self.min_x) / self.cell), 1)
        self.ny = max(math.ceil((max_y - self.min_y) / self.cell), 1)
        xs = self.min_x + (np.arange(self.nx) + 0.5) * self.cell
        ys = self.min_y + (np.arange(self.ny) + 0.5) * self.cell
        grid_x, grid_y = np.meshgrid(xs, ys)
        inside = shapely.contains_xy(working, grid_x, grid_y).astype(np.int32)
        self.table = np.zeros((self.ny + 1, self.nx + 1), dtype=np.int64)
        self.table[1:, 1:] = inside.cumsum(axis=0).cumsum(axis=1)

    def cells(self, length_m: float) -> int:
        return math.ceil(length_m / self.cell - 1e-9)

    def fits(self, width_m: float, height_m: float):
        """Boolean array [iy, ix]: a width x height rectangle with its lower-left
        corner at cell (iy, ix) covers only inside cells. None if it can never fit."""
        nw, nh = self.cells(width_m), self.cells(height_m)
        if nw > self.nx or nh > self.ny:
            return None
        t = self.table
        total = t[nh:, nw:] - t[:-nh, nw:] - t[nh:, :-nw] + t[:-nh, :-nw]
        return total == nh * nw


def _row_offsets(rows: int, row_pitch: float, path_width: float, rows_between_paths: int) -> list[float]:
    """Start of each row along +y, a walkway after every `rows_between_paths` rows
    (the same spacing pack_panels() uses)."""
    offsets = [0.0]
    for index in range(1, rows):
        extra = path_width if rows_between_paths > 0 and index % rows_between_paths == 0 else 0.0
        offsets.append(offsets[-1] + row_pitch + extra)
    return offsets


def _block_boxes(x0, y0, rows, cols, last, across, col_pitch, row_height, offsets):
    """The panels of a block whose lower-left corner is (x0, y0): `rows` rows of
    `cols`, the last row holding `last`, columns lined up from the left."""
    return [
        (box(x0 + j * col_pitch, y0 + offsets[i], x0 + j * col_pitch + across, y0 + offsets[i] + row_height), i)
        for i in range(rows)
        for j in range(cols if i < rows - 1 else last)
    ]


def _place_block(grid, inside, centre, rows, cols, last, across, col_pitch, panel_gap, row_height, offsets):
    """Where a block of this shape fits, nearest the polygon's centre, checked
    exactly; None when it fits nowhere."""
    np = grid.np
    full_width = cols * across + (cols - 1) * panel_gap
    last_width = last * across + (last - 1) * panel_gap
    depth = offsets[-1] + row_height
    if rows == 1 or last == cols:
        fit = grid.fits(full_width, depth)
    else:
        # The full rows, and the (narrower, left-aligned) last row together
        # with the strip below it — both anchored at the block's corner.
        full_part = grid.fits(full_width, offsets[-2] + row_height)
        with_last = grid.fits(last_width, depth)
        if full_part is None or with_last is None:
            return None
        h = min(full_part.shape[0], with_last.shape[0])
        w = min(full_part.shape[1], with_last.shape[1])
        fit = full_part[:h, :w] & with_last[:h, :w]
    if fit is None or not fit.any():
        return None

    iy, ix = np.nonzero(fit)
    x0s = grid.min_x + ix * grid.cell
    y0s = grid.min_y + iy * grid.cell
    distance = (x0s + full_width / 2 - centre.x) ** 2 + (y0s + depth / 2 - centre.y) ** 2
    for index in np.argsort(distance, kind="stable")[:_BLOCK_EXACT_TRIES]:
        boxes = _block_boxes(
            float(x0s[index]), float(y0s[index]), rows, cols, last, across, col_pitch, row_height, offsets
        )
        if all(inside.contains(candidate) for candidate, _ in boxes):
            return boxes
    return None


def _pack_block_one(
    polygon: BaseGeometry,
    *,
    latitude_deg: float,
    target_count: int | None,
    tilt: float,
    azimuth: float,
    length: float,
    width: float,
    watts: float,
    portrait: bool,
    settings: dict,
) -> tuple[PackedLayout, int]:
    """One facing/orientation. Returns the block layout and its row count."""
    along = length if portrait else width
    across = width if portrait else length
    orientation_name = "portrait" if portrait else "landscape"
    gap = row_gap_m(along, tilt, latitude_deg, float(settings["min_row_gap_m"]))
    row_height = along * math.cos(math.radians(tilt))
    row_pitch = row_height + gap
    panel_gap = float(settings["panel_gap_m"])
    col_pitch = across + panel_gap
    path_width = float(settings["maintenance_path_m"])
    rows_between_paths = int(settings["rows_between_paths"])

    def empty(rejected: int = 0) -> tuple[PackedLayout, int]:
        return PackedLayout([], watts, tilt, azimuth, gap, rejected_count=rejected, orientation=orientation_name), 0

    if target_count is not None and target_count <= 0:
        return empty()

    origin = polygon.centroid
    turn = azimuth - 180.0
    working = rotate(polygon, turn, origin=origin, use_radians=False)
    min_x, min_y, max_x, max_y = working.bounds
    if max_x - min_x < across or max_y - min_y < row_height:
        return empty(target_count or 0)

    max_cols = int((max_x - min_x - across) // col_pitch) + 1
    max_rows = 1
    while _row_offsets(max_rows + 1, row_pitch, path_width, rows_between_paths)[-1] + row_height <= max_y - min_y:
        max_rows += 1

    grid = _FitGrid(working)
    inside = prep(working)
    centre = working.centroid
    tries = 0

    def attempt(rows: int, n: int):
        cols = math.ceil(n / rows)
        last = n - (rows - 1) * cols
        if last < 1 or cols > max_cols:
            return None
        offsets = _row_offsets(rows, row_pitch, path_width, rows_between_paths)
        return _place_block(grid, inside, centre, rows, cols, last, across, col_pitch, panel_gap, row_height, offsets)

    def search(n_from: int, n_to: int):
        """Largest n in [n_to, n_from] that fits, fewest rows first."""
        nonlocal tries
        for n in range(n_from, n_to - 1, -1):
            for rows in range(max(1, math.ceil(n / max_cols)), min(n, max_rows) + 1):
                tries += 1
                if tries > _BLOCK_MAX_SHAPES:
                    return None
                boxes = attempt(rows, n)
                if boxes:
                    return boxes, rows
        return None

    if target_count is not None:
        found = search(min(target_count, max_rows * max_cols), 1)
    else:
        # Biggest block: the best full rectangle per row count first, then
        # whether one more partial row on top of the best beats it.
        best_full, best = 0, None
        for rows in range(1, max_rows + 1):
            for cols in range(max_cols, 0, -1):
                if rows * cols <= best_full:
                    break
                tries += 1
                boxes = attempt(rows, rows * cols)
                if boxes:
                    best_full, best = rows * cols, (boxes, rows)
                    break
        found = search(best_full + max_cols - 1, best_full + 1) or best

    if not found:
        return empty(target_count or 0)
    boxes, rows = found
    panels = [
        PackedPanel(footprint=rotate(candidate, -turn, origin=origin, use_radians=False), watts=watts, row=row)
        for candidate, row in boxes
    ]
    rejected = max((target_count or 0) - len(panels), 0)
    return PackedLayout(panels, watts, tilt, azimuth, gap, rejected_count=rejected, orientation=orientation_name), rows


def pack_block(
    usable_polygon_metric: BaseGeometry | None,
    *,
    latitude_deg: float,
    target_count: int | None = None,
    tilt_deg: float | None = None,
    azimuth_deg: float | None = None,
    panel_length_m: float | None = None,
    panel_width_m: float | None = None,
    panel_watts: float | None = None,
    params: dict | None = None,
    roof_aligned: bool = False,
) -> PackedLayout:
    """The system as one organised block of panels (see the section comment).

    `target_count` panels when they fit as one block, otherwise the biggest
    block that does; `target_count=None` asks for the biggest block the roof
    holds (its capacity). Portrait and landscape are both tried; with
    `roof_aligned=True` (panels on racks — never a sloped segment, whose
    panels must follow its slope) rows lined up with the roof's walls are
    tried too, within 45 degrees of the requested facing. More panels wins,
    then fewer rows; the requested facing and portrait win remaining ties.
    """
    settings = {**config_pack.get_panel_packing_params(), **(params or {})}
    length = float(panel_length_m or settings["panel_length_m"])
    width = float(panel_width_m or settings["panel_width_m"])
    watts = float(panel_watts or settings["panel_watts"])
    tilt = float(settings["default_tilt_deg"] if tilt_deg is None else tilt_deg)
    base_azimuth = float(settings["default_azimuth_deg"] if azimuth_deg is None else azimuth_deg)

    if usable_polygon_metric is None or usable_polygon_metric.is_empty:
        return PackedLayout([], watts, tilt, base_azimuth, 0.0, rejected_count=target_count or 0)

    azimuths = [base_azimuth]
    if roof_aligned:
        wall_azimuth = _wall_aligned_azimuth(usable_polygon_metric, base_azimuth)
        if wall_azimuth is not None:
            azimuths.append(wall_azimuth)

    best: tuple[PackedLayout, int] | None = None
    for azimuth in azimuths:
        for portrait in (True, False):
            layout, rows = _pack_block_one(
                usable_polygon_metric,
                latitude_deg=latitude_deg,
                target_count=target_count,
                tilt=tilt,
                azimuth=azimuth,
                length=length,
                width=width,
                watts=watts,
                portrait=portrait,
                settings=settings,
            )
            if best is None or (layout.count, -rows) > (best[0].count, -best[1]):
                best = (layout, rows)

    layout = best[0]
    logger.info(
        "Packed one block of %d panels (%.2f kWp, target %s) at azimuth %.1f, orientation %s",
        layout.count,
        layout.kwp,
        target_count,
        layout.azimuth_deg,
        layout.orientation,
    )
    return layout


def pack_blocks(
    usable_polygon_metric: BaseGeometry | None,
    *,
    latitude_deg: float,
    target_count: int | None = None,
    tilt_deg: float | None = None,
    azimuth_deg: float | None = None,
    panel_length_m: float | None = None,
    panel_width_m: float | None = None,
    panel_watts: float | None = None,
    params: dict | None = None,
    roof_aligned: bool = False,
) -> PackedLayout:
    """The system as one organised block, or two when one cannot hold it.

    One block (pack_block()) whenever `target_count` fits as one. Otherwise —
    an obstacle in the middle of the roof splitting the free space, say — the
    biggest block that fits, then a SECOND organised block with the rest of
    the panels in the space left over. The second block faces the same way
    as the first and keeps at least the shade-free row gap from it on every
    side. `target_count=None` (the roof's capacity) is the biggest block plus
    the biggest second block. Panel row numbers continue across blocks.
    """
    shared = {
        "latitude_deg": latitude_deg,
        "tilt_deg": tilt_deg,
        "panel_length_m": panel_length_m,
        "panel_width_m": panel_width_m,
        "panel_watts": panel_watts,
        "params": params,
    }
    first = pack_block(
        usable_polygon_metric, target_count=target_count, azimuth_deg=azimuth_deg, roof_aligned=roof_aligned, **shared
    )
    if not first.count or (target_count is not None and first.count >= target_count):
        return first

    # The first block's whole rectangle, rows and gaps included, grown by the
    # shade-free gap: the second block may not stand inside it.
    taken = (
        unary_union([panel.footprint for panel in first.panels])
        .minimum_rotated_rectangle.buffer(first.row_gap_m, join_style="mitre")
    )
    remainder = usable_polygon_metric.difference(taken)
    if remainder.is_empty:
        return first
    second = pack_block(
        remainder,
        target_count=None if target_count is None else target_count - first.count,
        azimuth_deg=first.azimuth_deg,
        roof_aligned=False,
        **shared,
    )
    if not second.count:
        return first

    next_row = max(panel.row for panel in first.panels) + 1
    panels = first.panels + [
        PackedPanel(footprint=panel.footprint, watts=panel.watts, row=panel.row + next_row) for panel in second.panels
    ]
    logger.info(
        "Packed two blocks: %d + %d panels (%.2f kWp, target %s)",
        first.count,
        second.count,
        len(panels) * first.panel_watts / 1000.0,
        target_count,
    )
    return PackedLayout(
        panels,
        first.panel_watts,
        first.tilt_deg,
        first.azimuth_deg,
        first.row_gap_m,
        rejected_count=max((target_count or 0) - len(panels), 0),
        orientation=first.orientation,
    )


__all__ = [
    "PackedLayout",
    "PackedPanel",
    "assert_not_double_derated",
    "pack_block",
    "pack_blocks",
    "pack_panels",
    "pack_panels_best_orientation",
    "panels_for_kwp",
    "row_gap_m",
    "select_for_target_capacity",
    "solar_noon_altitude_deg",
    "to_wgs84_rings",
]
