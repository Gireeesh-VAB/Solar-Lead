"""Sun position and sunlight on a tilted surface.

Ported from VAB Energies (services/solarSimulation.service.ts). Times are
local SOLAR time (12.0 = solar noon), so no time zone is needed. Compass
azimuths: 0 = north, 90 = east, 180 = south, 270 = west. All functions
accept numpy arrays as well as single values.
"""

import numpy as np


def declination_deg(day_of_year):
    """Cooper's equation for the sun's declination."""
    return 23.45 * np.sin(np.radians((360.0 / 365.0) * (np.asarray(day_of_year) + 284)))


def equation_of_time_min(day_of_year):
    """Spencer's approximation, in minutes."""
    b = np.radians((360.0 / 365.0) * (np.asarray(day_of_year) - 81))
    return 9.87 * np.sin(2 * b) - 7.53 * np.cos(b) - 1.5 * np.sin(b)


def sun_position(latitude_deg: float, day_of_year, solar_time_hr):
    """(elevation, azimuth) in degrees. Elevation is negative at night."""
    declination = np.radians(declination_deg(day_of_year))
    hour_angle_deg = 15.0 * (np.asarray(solar_time_hr, dtype=float) - 12.0)
    hour_angle = np.radians(hour_angle_deg)
    latitude = np.radians(latitude_deg)

    sin_elevation = np.sin(declination) * np.sin(latitude) + np.cos(declination) * np.cos(
        latitude
    ) * np.cos(hour_angle)
    elevation = np.arcsin(np.clip(sin_elevation, -1.0, 1.0))

    cos_azimuth = (
        np.sin(declination) * np.cos(latitude)
        - np.cos(declination) * np.sin(latitude) * np.cos(hour_angle)
    ) / np.maximum(0.0001, np.cos(elevation))
    azimuth = np.arccos(np.clip(cos_azimuth, -1.0, 1.0))
    azimuth = np.where(hour_angle_deg > 0, 2 * np.pi - azimuth, azimuth)

    return np.degrees(elevation), np.degrees(azimuth)


def sun_direction(elevation_deg, azimuth_deg) -> np.ndarray:
    """Unit vector(s) pointing at the sun: x east, y north, z up."""
    elevation = np.radians(elevation_deg)
    azimuth = np.radians(azimuth_deg)
    return np.stack(
        [
            np.sin(azimuth) * np.cos(elevation),
            np.cos(azimuth) * np.cos(elevation),
            np.sin(elevation),
        ],
        axis=-1,
    )


def clear_sky(elevation_deg, day_of_year):
    """(direct normal, diffuse) W/m2 for a cloudless sky; zero at night."""
    elevation = np.radians(np.asarray(elevation_deg, dtype=float))
    cos_zenith = np.sin(elevation)
    air_mass = 1.0 / np.maximum(0.05, cos_zenith)
    extraterrestrial = 1367.0 * (
        1 + 0.033 * np.cos(np.radians(360.0 * np.asarray(day_of_year) / 365.0))
    )
    beam = extraterrestrial * np.power(0.7, np.power(air_mass, 0.678))
    beam = np.where(cos_zenith > 0, beam, 0.0)
    return beam, 0.1 * beam


def plane_of_array(
    elevation_deg,
    azimuth_deg,
    tilt_deg: float,
    facing_deg: float,
    dni,
    dhi,
    ghi,
    ground_reflectance: float,
):
    """(direct, sky diffuse, ground reflected) W/m2 on a tilted surface."""
    zenith = np.radians(90.0 - np.asarray(elevation_deg, dtype=float))
    tilt = np.radians(tilt_deg)
    azimuth_difference = np.radians(np.asarray(azimuth_deg, dtype=float) - facing_deg)
    cos_incidence = np.cos(zenith) * np.cos(tilt) + np.sin(zenith) * np.sin(tilt) * np.cos(
        azimuth_difference
    )
    direct = np.asarray(dni) * np.maximum(0.0, cos_incidence)
    sky = np.asarray(dhi) * ((1 + np.cos(tilt)) / 2)
    ground = np.asarray(ghi) * ground_reflectance * ((1 - np.cos(tilt)) / 2)
    return direct, sky, ground
