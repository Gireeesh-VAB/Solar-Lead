"""How tall the building under a roof is, from Google's elevation model.

Takes the same steps as engine/panorama.py::build_scene_geometry() up to the
height, so the old and new 3D views agree. Each call that is not already
cached makes billable Google Solar API requests.
"""

import logging
from dataclasses import dataclass

import numpy as np
from shapely.geometry import shape

from solarfit.engine import panorama
from solarfit.packs.config_pack import get_panorama_build_params

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class BuildingHeight:
    height_m: float
    source: str  # "measured" | "fallback"
    reason: str | None = None


def estimate_building_height(boundary: dict) -> BuildingHeight:
    """Never raises: anything that cannot be measured gives the configured
    typical height, marked "fallback" with the reason."""
    params = get_panorama_build_params()

    def fallback(reason: str) -> BuildingHeight:
        return BuildingHeight(params["fallback_building_height_m"], "fallback", reason)

    try:
        from solarfit.providers.vision import (
            _download_geotiff_bytes,
            fetch_building_insights,
            fetch_solar_api_datalayers,
        )

        geometry = shape(boundary)
        centre = geometry.centroid
        dsm_url = fetch_solar_api_datalayers(centre.y, centre.x).get("dsmUrl")
        if not dsm_url:
            return fallback("No elevation data for this location")
        dsm = _download_geotiff_bytes(dsm_url)

        to_local = panorama._local_transformer(geometry)
        ground = panorama._ground_elevation(dsm, geometry, to_local, params)
        if ground is None:
            return fallback("Ground level could not be measured")
        vertices, faces, lnglat = panorama._mesh_from_dsm(dsm, geometry, ground)
        if len(faces) == 0:
            return fallback("The roof elevation data is too sparse")

        try:
            insights = fetch_building_insights(centre.y, centre.x)
        except Exception:
            logger.warning("Building Insights unavailable for the building height", exc_info=True)
            insights = {}
        planar = panorama._snap_to_segment_planes(vertices, lnglat, insights, to_local)
        vertices = planar if planar is not None else panorama._smooth_roof_z(vertices, faces, params)

        measured = float(np.median(vertices[:, 2])) - ground
        height = panorama._building_height(vertices, ground, params)
        if abs(height - measured) > 1e-6:
            return BuildingHeight(height, "fallback", "The measured height was implausible")
        return BuildingHeight(height, "measured")
    except Exception as exc:  # noqa: BLE001 - absence is data, not an exception
        logger.warning("Building height estimate failed (%s)", type(exc).__name__)
        return fallback("The building height could not be measured")
