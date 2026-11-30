"""Shadow analysis: which panels are shaded, by what, and how much energy that costs.

Self-contained package (see README.md here). Information only: nothing in
this package changes a check's verdict, score or generation estimate.
"""

from solarfit.shadow.analysis import ShadingReport, analyse_shading
from solarfit.shadow.scene import ShadowScene, build_scene
from solarfit.shadow.weather import HourlyWeather, get_weather

__all__ = [
    "HourlyWeather",
    "ShadingReport",
    "ShadowScene",
    "analyse_shading",
    "build_scene",
    "get_weather",
]
