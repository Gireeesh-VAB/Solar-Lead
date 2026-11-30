/**
 * One color per obstacle type, shared between the 3D scene (RoofDesigner3D's
 * GenericObstacleBox/ObstacleGroup fallback) and non-3D views (e.g.
 * RoofCrossSection) so they can never drift out of sync. Lives in its own
 * file rather than being exported from RoofDesigner3D.tsx because
 * react-refresh/only-export-components requires a component file to only
 * export components.
 */
export const OBSTACLE_COLORS: Record<string, string> = {
  water_tank: '#5c9ead',
  staircase: '#8d7b68',
  hvac: '#7d8ca0',
  lift_room: '#8d7b68',
  chimney: '#6b6b6b',
  solar_heater: '#b0bec5',
  parapet_structure: '#a89f8f',
  electrical_equipment: '#e0a83c',
  existing_solar_panels: '#1a2f4d',
  tree: '#4c7a3f',
  walkway: '#d9c46a',
  other: '#9c8f7a',
};
