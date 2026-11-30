"""Tunables for the shadow analysis. All lengths in metres, angles in degrees."""

# Panels lying on a roof plane steeper than this are not analysed: the model
# treats the roof as flat, which is not a fair estimate on a sloped roof.
SLOPED_ROOF_LIMIT_DEG = 10.0

# Height of a panel's low edge above the roof. Racked panels stand on short
# front legs; panels lying on a roof plane sit just above it.
RACK_FRONT_LEG_M = 0.30
FLUSH_CLEARANCE_M = 0.15

# Five points per panel (centre, then towards each corner), as fractions
# across the panel and up its slope.
PANEL_SAMPLE_POINTS = ((0.5, 0.5), (0.1, 0.1), (0.9, 0.1), (0.9, 0.9), (0.1, 0.9))

# A racked panel further than this from a sample point cannot shade it enough
# to matter.
ROW_SEARCH_RADIUS_M = 25.0

# A panel with more than this share of its footprint under an obstacle is
# left out of the figures: the layout and the obstacle list disagree.
OBSTACLE_OVERLAP_LIMIT = 0.05

# A panel counts as affected when it loses more than this share of its yearly
# sunlight.
AFFECTED_PANEL_PCT = 1.0

# Warn when a panel's drawn outline is turned this far from its stated facing.
MISALIGNED_PANEL_DEG = 10.0

GROUND_REFLECTANCE = 0.2

# Roof heat map: height of a sample point above the roof surface, and limits
# that keep one request's work bounded.
HEATMAP_SAMPLE_HEIGHT_M = 0.05
HEATMAP_DEFAULT_CELL_M = 0.75
HEATMAP_MAX_CELLS = 1500
