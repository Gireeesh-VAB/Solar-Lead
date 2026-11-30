"""Ray tests against rooftop obstacles and panel rows.

Ported from VAB Energies (utils/shading3d.ts) and vectorised with numpy: one
sun direction is tested against many sample points at once. Roof-local
metres: x east, y north, z up from the roof surface.
"""

from functools import lru_cache

import numpy as np

_SKY_SAMPLES = 128
_EPSILON = 1e-9
_SECTORS = 72  # compass sectors of 5 degrees
_CHUNK = 1_500_000  # largest directions x pairs solved at once, to bound memory


def points_in_polygon(points_xy: np.ndarray, polygon: np.ndarray) -> np.ndarray:
    """Even-odd test for each of `points_xy` (N, 2) against `polygon` (E, 2)."""
    x = points_xy[:, 0][:, None]
    y = points_xy[:, 1][:, None]
    ax, ay = polygon[:, 0], polygon[:, 1]
    bx, by = np.roll(ax, 1), np.roll(ay, 1)
    straddles = (ay > y) != (by > y)
    rise = np.where(by == ay, 1.0, by - ay)  # horizontal edges never straddle
    crossing_x = (bx - ax) * (y - ay) / rise + ax
    return np.count_nonzero(straddles & (x < crossing_x), axis=1) % 2 == 1


class Prism:
    """An obstacle: a vertical block over a polygon footprint, 0..height."""

    def __init__(self, polygon_xy, height_m: float):
        self.polygon = np.asarray(polygon_xy, dtype=float)
        self.height = float(height_m)
        self._low = self.polygon.min(axis=0)
        self._high = self.polygon.max(axis=0)
        self._edge_start = self.polygon
        self._edge = np.roll(self.polygon, -1, axis=0) - self.polygon

    def contains(self, points_xy: np.ndarray) -> np.ndarray:
        return points_in_polygon(points_xy, self.polygon)

    def blocks(self, origins: np.ndarray, direction: np.ndarray, inside=None) -> np.ndarray:
        """For each origin (N, 3): does the ray towards `direction` hit?

        The ray can only be inside the block while it is below the top, and
        over that stretch its ground track is a straight segment: it hits if
        the segment starts inside the footprint or crosses one of its edges.
        `inside` (from contains()) may be passed in when the same origins are
        tested against many directions.
        """
        hit = np.zeros(len(origins), dtype=bool)
        if direction[2] <= _EPSILON:
            return hit
        reach = (self.height - origins[:, 2]) / direction[2]
        start = origins[:, :2]
        end = start + direction[:2] * reach[:, None]
        near = (
            (reach > 1e-6)
            & np.all(np.minimum(start, end) <= self._high, axis=1)
            & np.all(np.maximum(start, end) >= self._low, axis=1)
        )
        if not near.any():
            return hit
        index = np.flatnonzero(near)
        if inside is None:
            inside = self.contains(start)

        p = start[index]
        r = end[index] - p
        rx, ry = r[:, 0][:, None], r[:, 1][:, None]
        sx, sy = self._edge[:, 0], self._edge[:, 1]
        dx = self._edge_start[:, 0] - p[:, 0][:, None]
        dy = self._edge_start[:, 1] - p[:, 1][:, None]
        denominator = rx * sy - ry * sx
        parallel = np.abs(denominator) < 1e-12
        denominator = np.where(parallel, 1.0, denominator)
        t = (dx * sy - dy * sx) / denominator
        u = (dx * ry - dy * rx) / denominator
        crosses = ~parallel & (t >= 0) & (t <= 1) & (u >= 0) & (u <= 1)
        hit[index] = inside[index] | crosses.any(axis=1)
        return hit


class RowOccluders:
    """Tilted panels shading other panels, as finite flat quads.

    Each (sample point, quad) pair that could ever interact is listed once.
    A ray can only hit a quad when its compass direction points into the
    quad's top-down outline, so pairs are filed under the compass sectors they
    cover and each sun direction is tested against its own sector only. The
    test itself (Moller-Trumbore, extended from a triangle to a
    parallelogram) is linear in the direction, so many directions are solved
    in one matrix product. Neither step approximates anything.
    """

    def __init__(
        self,
        samples: np.ndarray,
        sample_owner: np.ndarray,
        corner: np.ndarray,
        across: np.ndarray,
        up: np.ndarray,
        owner: np.ndarray,
        search_radius_m: float,
    ):
        self.sample_count = len(samples)
        pair_sample = np.empty(0, dtype=int)
        pair_quad = np.empty(0, dtype=int)
        if len(owner) and len(samples):
            centre = corner + (across + up) / 2
            top = corner[:, 2] + np.maximum(0, across[:, 2]) + np.maximum(0, up[:, 2])
            offset = samples[:, None, :2] - centre[None, :, :2]
            candidate = (
                (np.einsum("ijk,ijk->ij", offset, offset) <= search_radius_m**2)
                & (top[None, :] > samples[:, 2][:, None])  # a ray only climbs
                & (sample_owner[:, None] != owner[None, :])
            )
            # Row-major order keeps each sample's pairs next to each other.
            pair_sample, pair_quad = np.nonzero(candidate)
        self._sample = pair_sample
        pair_across = across[pair_quad]
        pair_up = up[pair_quad]
        offset = samples[pair_sample] - corner[pair_quad]
        # For a ray direction d: determinant = d.n, a = d.a_term / determinant,
        # b = d.q / determinant, t = t_numerator / determinant.
        self._n = np.cross(pair_up, pair_across)
        self._a_term = np.cross(pair_up, offset)
        self._q = np.cross(offset, pair_across)
        self._t_numerator = np.einsum("ij,ij->i", pair_up, self._q)
        self._by_sector = self._file_by_sector(offset, pair_across, pair_up)

    @staticmethod
    def _file_by_sector(offset, across, up) -> list[np.ndarray]:
        """For each compass sector, the pairs a ray in it could hit."""
        if not len(offset):
            return [np.empty(0, dtype=int) for _ in range(_SECTORS)]
        # The quad's four top-down corners as seen from the sample point.
        base = -offset[:, :2]
        corners = np.stack(
            [base, base + across[:, :2], base + up[:, :2], base + across[:, :2] + up[:, :2]],
            axis=1,
        )
        bearing = np.arctan2(corners[:, :, 1], corners[:, :, 0])
        middle = corners.mean(axis=1)
        middle_bearing = np.arctan2(middle[:, 1], middle[:, 0])
        turn = np.angle(np.exp(1j * (bearing - middle_bearing[:, None])))
        low, high = turn.min(axis=1), turn.max(axis=1)
        # A point under or beside the quad can see it over half a turn or more.
        surrounds = (high - low) >= np.pi * 0.99
        width = 2 * np.pi / _SECTORS
        first = np.floor((middle_bearing + low - 1e-6) / width).astype(int)
        last = np.floor((middle_bearing + high + 1e-6) / width).astype(int)
        count = np.where(surrounds, _SECTORS, np.minimum(last - first + 1, _SECTORS))

        pair = np.repeat(np.arange(len(offset)), count)
        step = np.arange(len(pair)) - np.repeat(np.cumsum(count) - count, count)
        sector = np.mod(np.repeat(first, count) + step, _SECTORS)
        order = np.argsort(sector, kind="stable")  # keeps sample order within a sector
        bounds = np.searchsorted(sector[order], np.arange(_SECTORS + 1))
        return [pair[order[bounds[i] : bounds[i + 1]]] for i in range(_SECTORS)]

    def blocks_many(self, directions: np.ndarray) -> np.ndarray:
        """(directions, samples): does that ray towards the sun hit a panel?"""
        hit = np.zeros((len(directions), self.sample_count), dtype=bool)
        if not len(self._sample):
            return hit
        bearing = np.arctan2(directions[:, 1], directions[:, 0])
        sector = np.mod(np.floor(bearing / (2 * np.pi / _SECTORS)).astype(int), _SECTORS)
        sector[directions[:, 2] <= _EPSILON] = -1
        for s in np.unique(sector[sector >= 0]):
            pairs = self._by_sector[s]
            if not len(pairs):
                continue
            samples = self._sample[pairs]
            starts = np.flatnonzero(np.r_[True, samples[1:] != samples[:-1]])
            n, a_term, q = self._n[pairs].T, self._a_term[pairs].T, self._q[pairs].T
            t_numerator = self._t_numerator[pairs]
            chosen = np.flatnonzero(sector == s)
            chunks = min(len(chosen), len(chosen) * len(pairs) // _CHUNK + 1)
            for chunk in np.array_split(chosen, chunks):
                d = directions[chunk]
                determinant = d @ n
                sign = np.sign(determinant)
                size = determinant * sign
                a = (d @ a_term) * sign
                b = (d @ q) * sign
                inside = (
                    (size > 1e-12)
                    & (a >= 0)
                    & (a <= size)
                    & (b >= 0)
                    & (b <= size)
                    & (t_numerator * sign > 1e-4 * size)
                )
                hit[np.ix_(chunk, samples[starts])] = np.logical_or.reduceat(
                    inside, starts, axis=1
                )
        return hit

    def blocks(self, direction: np.ndarray) -> np.ndarray:
        """For each sample point: does the ray towards `direction` hit a panel?"""
        return self.blocks_many(np.asarray(direction)[None, :])[0]


@lru_cache(maxsize=1)
def _sky_directions() -> tuple[np.ndarray, np.ndarray]:
    """Evenly spread directions over the sky (Fibonacci spiral), each weighted
    by sin(elevation): how a flat surface responds to even sky light."""
    golden_angle = np.pi * (3 - np.sqrt(5))
    index = np.arange(_SKY_SAMPLES)
    z = (index + 0.5) / _SKY_SAMPLES
    radius = np.sqrt(np.maximum(0, 1 - z * z))
    angle = index * golden_angle
    return np.stack([radius * np.cos(angle), radius * np.sin(angle), z], axis=1), z


def sky_visibility(origins: np.ndarray, prisms: list[Prism]) -> np.ndarray:
    """Share (0-1) of the sky each origin can still see past the obstacles."""
    if not prisms:
        return np.ones(len(origins))
    directions, weights = _sky_directions()
    inside = [prism.contains(origins[:, :2]) for prism in prisms]
    visible = np.zeros(len(origins))
    for direction, weight in zip(directions, weights, strict=True):
        blocked = np.zeros(len(origins), dtype=bool)
        for prism, inside_prism in zip(prisms, inside, strict=True):
            blocked |= prism.blocks(origins, direction, inside_prism)
        visible += weight * ~blocked
    return visible / weights.sum()
