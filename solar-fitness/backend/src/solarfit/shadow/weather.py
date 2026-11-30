"""Hourly sunlight for a site.

PVGIS Typical Meteorological Year (EU JRC, free, no key): measured-based
hourly sunlight for a typical year. Ported from VAB Energies
(services/pvgisTmy.service.ts). When PVGIS cannot be reached, a cloudless-sky
model stands in and the result says so.

Only the site's coordinates are sent to PVGIS. Answers are cached on disk per
roughly 1 km, because a typical year does not change.
"""

import json
import logging
import os
import tempfile
from dataclasses import dataclass
from datetime import date, timedelta
from pathlib import Path

import httpx
import numpy as np

from solarfit.shadow import sun

logger = logging.getLogger(__name__)

_PVGIS_TMY_URL = "https://re.jrc.ec.europa.eu/api/v5_3/tmy"
_TIMEOUT_SECONDS = 30.0
# Any non-leap year: a typical year has no real year of its own.
SCAFFOLD_YEAR = 2001


class WeatherError(Exception):
    """PVGIS could not be reached or returned something unusable."""


@dataclass(frozen=True)
class HourlyWeather:
    """One row per hour of a 365-day year, as parallel arrays."""

    source: str  # "pvgis_tmy" | "clear_sky"
    month: np.ndarray  # 1-12
    day_of_year: np.ndarray  # 1-365
    solar_time: np.ndarray  # hours, 12.0 = solar noon
    dni: np.ndarray  # W/m2 direct normal
    dhi: np.ndarray  # W/m2 diffuse horizontal
    ghi: np.ndarray  # W/m2 global horizontal

    def select(self, mask: np.ndarray) -> "HourlyWeather":
        return HourlyWeather(
            self.source,
            self.month[mask],
            self.day_of_year[mask],
            self.solar_time[mask],
            self.dni[mask],
            self.dhi[mask],
            self.ghi[mask],
        )


def _cache_dir() -> Path:
    configured = os.environ.get("SOLARFIT_TMY_CACHE_DIR")
    return Path(configured) if configured else Path(tempfile.gettempdir()) / "solarfit-pvgis-tmy"


def _parse(payload: dict) -> list[list]:
    """PVGIS JSON -> rows of [month, day, utc hour, ghi, dni, dhi]."""
    try:
        hourly = payload["outputs"]["tmy_hourly"]
        if len(hourly) < 8000:
            raise WeatherError("PVGIS returned too few hours")
        rows = []
        for entry in hourly:
            stamp = entry["time(UTC)"]  # "20160101:0000"
            rows.append(
                [
                    int(stamp[4:6]),
                    int(stamp[6:8]),
                    int(stamp[9:11]),
                    float(entry.get("G(h)") or 0),
                    float(entry.get("Gb(n)") or 0),
                    float(entry.get("Gd(h)") or 0),
                ]
            )
        return rows
    except (KeyError, TypeError, ValueError) as exc:
        raise WeatherError(f"PVGIS response not understood: {exc}") from exc


def _fetch_rows(latitude: float, longitude: float, client: httpx.Client | None) -> list[list]:
    cache_file = _cache_dir() / f"{latitude:.2f}_{longitude:.2f}.json"
    try:
        return json.loads(cache_file.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        pass

    get = client.get if client is not None else httpx.get
    try:
        response = get(
            _PVGIS_TMY_URL,
            params={
                "lat": round(latitude, 2),
                "lon": round(longitude, 2),
                "outputformat": "json",
                "browser": 0,
            },
            timeout=_TIMEOUT_SECONDS,
        )
        response.raise_for_status()
        payload = response.json()
    except (httpx.HTTPError, ValueError) as exc:
        raise WeatherError(f"PVGIS request failed: {exc}") from exc

    rows = _parse(payload)
    try:
        cache_file.parent.mkdir(parents=True, exist_ok=True)
        partial = cache_file.with_suffix(".partial")
        partial.write_text(json.dumps(rows), encoding="utf-8")
        partial.replace(cache_file)
    except OSError:
        logger.warning("Could not cache the PVGIS typical year", exc_info=True)
    return rows


def from_rows(rows: list[list], longitude: float) -> HourlyWeather:
    """Typical-year rows -> arrays, with each hour's middle in solar time."""
    # A typical year has no 29 February.
    kept = np.array([r for r in rows if not (r[0] == 2 and r[1] == 29)], dtype=float)
    month = kept[:, 0].astype(int)
    day_of_year = np.array(
        [date(SCAFFOLD_YEAR, int(m), int(d)).timetuple().tm_yday for m, d in kept[:, :2]]
    )
    equation_hr = sun.equation_of_time_min(day_of_year) / 60.0
    solar_time = np.mod(kept[:, 2] + 0.5 + longitude / 15.0 + equation_hr, 24.0)
    return HourlyWeather(
        "pvgis_tmy", month, day_of_year, solar_time, kept[:, 4], kept[:, 5], kept[:, 3]
    )


def clear_sky_year(latitude: float) -> HourlyWeather:
    """A cloudless year, evaluated at the middle of every solar hour."""
    day_of_year = np.repeat(np.arange(1, 366), 24)
    solar_time = np.tile(np.arange(24) + 0.5, 365)
    first = date(SCAFFOLD_YEAR, 1, 1)
    month = np.repeat([(first + timedelta(days=d)).month for d in range(365)], 24)
    elevation, _ = sun.sun_position(latitude, day_of_year, solar_time)
    beam, diffuse = sun.clear_sky(elevation, day_of_year)
    ghi = beam * np.maximum(0.0, np.sin(np.radians(elevation))) + diffuse
    return HourlyWeather("clear_sky", month, day_of_year, solar_time, beam, diffuse, ghi)


def get_weather(
    latitude: float, longitude: float, *, client: httpx.Client | None = None
) -> HourlyWeather:
    """The typical year for a site, or the cloudless-sky stand-in."""
    try:
        return from_rows(_fetch_rows(latitude, longitude, client), longitude)
    except WeatherError:
        logger.warning("PVGIS typical year unavailable; using the clear-sky model", exc_info=True)
        return clear_sky_year(latitude)
