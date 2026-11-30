'use client';
/**
 * Surrounding buildings for the Solar Design Studio 3D view.
 *
 * Renders the SAME footprints + heights the backend ray-casts (OpenStreetMap, via
 * GET /solar-designs/:id/roofs/:roofId/surroundings) as extruded volumes inside the existing
 * react-three-fiber scene — no second renderer or camera. Because the meshes cast shadows into the
 * scene's existing directional SunLight shadow map, their shadows move with the sun (the same
 * sunPosition.ts vector that drives the heat-map); nothing here is a static shadow.
 *
 * COORDINATES (same convention as ContextRoofMesh / RoofMesh): footprints are roof-local metres,
 * x = east, y = north. A THREE.Shape in (x, y) rotated -90° about X maps shape-y -> world -Z, so
 * north = -Z, east = +X, up = +Y. Do NOT pre-negate y (that is the mirroring bug fixed earlier in
 * ObstaclePolygonMesh). Compass azimuth 0° = north = -Z, 90° = east = +X (sunDirectionWorld).
 *
 * Geometry is built once per building list (useMemo) and reused; time changes never rebuild it.
 */
import { useEffect, useMemo } from 'react';
import { useThree } from '@react-three/fiber';
import { Line, Html } from '@react-three/drei';
import * as THREE from 'three';
import type { SurroundingBuilding } from '../types';

const SOURCE_LABEL: Record<SurroundingBuilding['heightSource'], string> = {
  user_verified: 'User verified',
  tiles_geometry: '3D Tiles (sampled surface)',
  osm_height: 'Building data (measured)',
  building_levels_estimate: 'Estimated from floors',
  default_estimate: 'Default estimate',
};

export const heightSourceLabel = (s: SurroundingBuilding['heightSource']) => SOURCE_LABEL[s];

interface Props {
  buildings: SurroundingBuilding[];
  /** World Y of the ground plane (buildings rise from here). */
  groundY: number;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  /** Developer diagnostics: footprints, bounding boxes, ids, analysis radius, N/E/S/W cross. */
  debug?: boolean;
  shadowRadiusM?: number;
  /** false while the user is marking a new building's corners, so these meshes don't swallow the clicks. */
  interactive?: boolean;
  /** When > 0, buildings are drawn ONLY inside the square [-h, h] around the roof origin (world X and Z) — i.e. exactly the area the satellite image covers. Buildings straddling the edge are cut at it. */
  clipHalfExtentM?: number;
  /** Outer radius (m) of the surroundings — buildings fade toward it and the continuous ground plane extends past it. */
  visualRadiusM?: number;
}

function BuildingMesh({ b, groundY, selected, onSelect, visualRadiusM, clipPlanes, interactive }: { b: SurroundingBuilding; groundY: number; selected: boolean; onSelect: (id: string | null) => void; visualRadiusM: number; clipPlanes?: THREE.Plane[]; interactive: boolean }) {
  const geometry = useMemo(() => {
    const shape = new THREE.Shape(b.footprint.map((p) => new THREE.Vector2(p.x, p.y)));
    return new THREE.ExtrudeGeometry(shape, { depth: Math.max(0.5, b.heightM), bevelEnabled: false });
  }, [b.footprint, b.heightM]);
  // Neighbours that take part in shadow analysis are a touch warmer than visual-only ones.
  const color = selected ? '#ffb74d' : b.includedInAnalysis ? '#cfc6b4' : '#b9b9b9';
  const opacity = useMemo(() => {
    const cx = b.footprint.reduce((s, p) => s + p.x, 0) / b.footprint.length;
    const cy = b.footprint.reduce((s, p) => s + p.y, 0) / b.footprint.length;
    if (selected) return 1;
    // Solid 3D volumes standing on the satellite imagery; only far-away ones recede a little so the target stays the focus.
    return 0.97 - 0.3 * Math.min(1, Math.hypot(cx, cy) / visualRadiusM);
  }, [b.footprint, selected, visualRadiusM]);
  return (
    <mesh
      geometry={geometry}
      rotation={[-Math.PI / 2, 0, 0]}
      position={[0, groundY, 0]}
      castShadow
      receiveShadow
      raycast={interactive ? undefined : () => null}
      userData={{ objectKind: 'surrounding-building', buildingId: b.id }}
      onClick={(e) => {
        e.stopPropagation();
        onSelect(selected ? null : b.id);
      }}
    >
      <meshStandardMaterial color={color} roughness={0.9} transparent={opacity < 1} opacity={opacity} clippingPlanes={clipPlanes} />
    </mesh>
  );
}

export default function SurroundingBuildings3D({ buildings, groundY, selectedId, onSelect, debug = false, shadowRadiusM, clipHalfExtentM = 0, visualRadiusM = 400, interactive = true }: Props) {
  // Local clipping is off by default in three.js; the planes below need it.
  const gl = useThree((s) => s.gl);
  useEffect(() => {
    gl.localClippingEnabled = true;
  }, [gl]);
  // World space: X = east, Z = -north (see header). Normals point INTO the kept region.
  const clipPlanes = useMemo(() => {
    if (!(clipHalfExtentM > 0)) return undefined;
    const h = clipHalfExtentM;
    return [
      new THREE.Plane(new THREE.Vector3(1, 0, 0), h),
      new THREE.Plane(new THREE.Vector3(-1, 0, 0), h),
      new THREE.Plane(new THREE.Vector3(0, 0, 1), h),
      new THREE.Plane(new THREE.Vector3(0, 0, -1), h),
    ];
  }, [clipHalfExtentM]);
  // Skip buildings entirely outside the square (no point building their geometry).
  const visible = useMemo(() => {
    if (!(clipHalfExtentM > 0)) return buildings;
    return buildings.filter((b) => {
      const xs = b.footprint.map((p) => p.x), ys = b.footprint.map((p) => p.y);
      return Math.max(...xs) > -clipHalfExtentM && Math.min(...xs) < clipHalfExtentM && Math.max(...ys) > -clipHalfExtentM && Math.min(...ys) < clipHalfExtentM;
    });
  }, [buildings, clipHalfExtentM]);

  const ring = useMemo(() => {
    if (!debug || !shadowRadiusM) return null;
    return Array.from({ length: 97 }, (_, i) => {
      const a = (i / 96) * Math.PI * 2;
      return new THREE.Vector3(Math.cos(a) * shadowRadiusM, groundY + 0.1, Math.sin(a) * shadowRadiusM);
    });
  }, [debug, shadowRadiusM, groundY]);

  return (
    <group>
      {visible.map((b) => (
        <BuildingMesh key={b.id} b={b} groundY={groundY + 0.01} selected={b.id === selectedId} onSelect={onSelect} visualRadiusM={visualRadiusM} clipPlanes={clipPlanes} interactive={interactive} />
      ))}

      {debug && (
        <group>
          {buildings.map((b) => {
            const xs = b.footprint.map((p) => p.x), ys = b.footprint.map((p) => p.y);
            const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
            const top = groundY + b.heightM;
            // shape (x, y) -> world (x, ·, -y)
            const pts = [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]].map(([x, y]) => new THREE.Vector3(x, top, -y));
            return (
              <group key={`dbg-${b.id}`}>
                <Line points={pts} color={b.inShadowRadius ? '#00e5ff' : '#9e9e9e'} lineWidth={1} />
                <Html position={[(x0 + x1) / 2, top + 1, -(y0 + y1) / 2]} center style={{ pointerEvents: 'none' }}>
                  <div style={{ fontSize: 10, color: '#fff', background: 'rgba(0,0,0,0.6)', padding: '1px 4px', borderRadius: 3, whiteSpace: 'nowrap' }}>
                    {b.id} · {b.heightM.toFixed(1)} m
                  </div>
                </Html>
              </group>
            );
          })}
          {ring && <Line points={ring} color="#ff9800" lineWidth={1} dashed dashSize={3} gapSize={3} />}
          {/* Orientation check: red arrow = north (-Z), green = east (+X). */}
          <Line points={[new THREE.Vector3(0, groundY + 0.2, 0), new THREE.Vector3(0, groundY + 0.2, -15)]} color="#f44336" lineWidth={3} />
          <Line points={[new THREE.Vector3(0, groundY + 0.2, 0), new THREE.Vector3(15, groundY + 0.2, 0)]} color="#4caf50" lineWidth={3} />
          <Html position={[0, groundY + 0.5, -16]} center style={{ pointerEvents: 'none' }}><b style={{ color: '#f44336' }}>N</b></Html>
          <Html position={[16, groundY + 0.5, 0]} center style={{ pointerEvents: 'none' }}><b style={{ color: '#4caf50' }}>E</b></Html>
          <Html position={[0, groundY + 0.5, 16]} center style={{ pointerEvents: 'none' }}><b style={{ color: '#fff' }}>S</b></Html>
          <Html position={[-16, groundY + 0.5, 0]} center style={{ pointerEvents: 'none' }}><b style={{ color: '#fff' }}>W</b></Html>
        </group>
      )}
    </group>
  );
}
