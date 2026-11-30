'use client';
/**
 * Renders the automatic facade (windows + balconies) of ONE building level. Geometry comes from
 * buildingFacade.ts (derived from the level's footprint — nothing stored). Each part is a single
 * InstancedMesh of unit boxes, so a whole building is 7 draw calls however many windows it has.
 *
 * Mounted inside StackedBuildingMesh's per-level group, which already sits at the level's bottom with the
 * building's own coordinates, so floor elevations and footprints are reused rather than recomputed. The group
 * below applies the same -90° X rotation the level mesh uses, so footprint (x, y) + z-up map to the scene.
 * Meshes are tagged objectKind 'roof' (fade with the building in X-ray) and never raycast (they must not
 * swallow clicks meant for the wall, e.g. inverter placement on a side wall). They cast no shadow: the
 * backend heat-map doesn't model them, and they sit below the roof so they can't shade panels anyway.
 */
import { useLayoutEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import type { FacadeBox, FacadePart, FacadePlan } from '../buildingFacade';

const STYLE: Record<FacadePart, { color: string; opacity: number; roughness: number; metalness?: number }> = {
  frame: { color: '#eeeae0', opacity: 1, roughness: 0.6 },
  mullion: { color: '#eeeae0', opacity: 1, roughness: 0.6 },
  glass: { color: '#6fa8cc', opacity: 0.6, roughness: 0.1, metalness: 0.3 },
  slab: { color: '#bdb6a6', opacity: 1, roughness: 0.9 },
  railGlass: { color: '#a9d6ee', opacity: 0.35, roughness: 0.1 },
  railTop: { color: '#3b4048', opacity: 1, roughness: 0.5, metalness: 0.4 },
  post: { color: '#3b4048', opacity: 1, roughness: 0.5, metalness: 0.4 },
};
const PARTS = Object.keys(STYLE) as FacadePart[];

const unitBox = new THREE.BoxGeometry(1, 1, 1);

function PartInstances({ part, boxes }: { part: FacadePart; boxes: FacadeBox[] }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const material = useMemo(() => {
    const s = STYLE[part];
    return new THREE.MeshStandardMaterial({
      color: s.color,
      roughness: s.roughness,
      metalness: s.metalness ?? 0,
      transparent: s.opacity < 1,
      opacity: s.opacity,
      depthWrite: s.opacity >= 1,
    });
  }, [part]);
  useLayoutEffect(() => () => material.dispose(), [material]);

  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 0, 1);
    boxes.forEach((b, i) => {
      q.setFromAxisAngle(up, b.angle);
      m.compose(new THREE.Vector3(b.cx, b.cy, b.cz), q, new THREE.Vector3(b.sx, b.sy, b.sz));
      mesh.setMatrixAt(i, m);
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [boxes]);

  if (boxes.length === 0) return null;
  return <instancedMesh key={boxes.length} ref={ref} args={[unitBox, material, boxes.length]} raycast={() => null} userData={{ objectKind: 'roof' }} frustumCulled={false} />;
}

export default function BuildingFacade3D({ plan }: { plan: FacadePlan }) {
  return (
    <group rotation={[-Math.PI / 2, 0, 0]}>
      {PARTS.map((p) => (
        <PartInstances key={p} part={p} boxes={plan.boxes[p]} />
      ))}
    </group>
  );
}
