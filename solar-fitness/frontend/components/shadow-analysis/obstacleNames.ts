const NAMES: Record<string, string> = {
  water_tank: "Water tank",
  staircase: "Staircase / mumty",
  hvac_unit: "AC / HVAC unit",
  lift_room: "Lift room",
  chimney: "Chimney",
  vent: "Chimney / vent",
  solar_water_heater: "Solar water heater",
  parapet: "Parapet structure",
  electrical_equipment: "Electrical equipment",
  existing_solar_panel: "Existing solar panels",
  tree: "Tree",
  walkway: "Walkway",
  antenna: "Antenna",
  other: "Other object",
};

export function obstacleName(type: string | null): string {
  return (type && NAMES[type]) || "Unnamed object";
}
