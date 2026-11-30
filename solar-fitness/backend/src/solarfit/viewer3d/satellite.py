"""The satellite picture laid on the ground under the 3D building.

Fetched here so the Google key stays on the server. The key is part of the
request address, so errors are logged by type only, never with their text.
Each call is a billable Static Maps request.
"""

import logging
import math

import httpx

logger = logging.getLogger(__name__)

STATIC_MAP_URL = "https://maps.googleapis.com/maps/api/staticmap"
IMAGE_SIZE_PX = 640
MIN_ZOOM, MAX_ZOOM = 15, 21
#: How far the picture's centre may be from the roof it is requested for.
MAX_DISTANCE_M = 150.0
_TIMEOUT_S = 15.0


def distance_m(lat_a: float, lng_a: float, lat_b: float, lng_b: float) -> float:
    """Flat-earth distance, plenty for points within a few hundred metres."""
    north = (lat_a - lat_b) * 111_320
    east = (lng_a - lng_b) * 111_320 * math.cos(math.radians(lat_b))
    return math.hypot(north, east)


def fetch_satellite_image(
    lat: float, lng: float, zoom: int, api_key: str, *, client: httpx.Client | None = None
) -> tuple[bytes, str] | None:
    """(image bytes, content type), or None when it cannot be had."""
    get = client.get if client is not None else httpx.get
    try:
        response = get(
            STATIC_MAP_URL,
            params={
                "center": f"{lat},{lng}",
                "zoom": zoom,
                "size": f"{IMAGE_SIZE_PX}x{IMAGE_SIZE_PX}",
                "maptype": "satellite",
                "key": api_key,
            },
            timeout=_TIMEOUT_S,
        )
    except httpx.HTTPError as exc:
        logger.warning("Static Maps request failed (%s)", type(exc).__name__)
        return None
    content_type = response.headers.get("content-type", "")
    if response.status_code != 200 or not content_type.startswith("image/"):
        logger.warning(
            "Static Maps returned %s (%s) - is 'Maps Static API' enabled for the key?",
            response.status_code,
            content_type,
        )
        return None
    return response.content, content_type
