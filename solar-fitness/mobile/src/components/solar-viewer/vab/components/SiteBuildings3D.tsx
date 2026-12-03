'use client';
/**
 * User-marked surrounding buildings in the react-three-fiber scene.
 *
 * Each building is its own extruded mesh (footprint x height) standing on the ground plane at
 * `groundY + elevation`, casting/receiving shadows into the scene's existing sun light — so the visual
 * shadow follows sunPosition.ts like everything else, and the SAME footprint+height is what the backend
 * ray-casts for the heat-map (siteBuildings.service.ts). Nothing here computes shading.
 *
 * COORDINATES: footprints arrive in roof-local metres (x east, y north). World = (x, up, -north): a Shape
 * in (x, y) rotated -90° about X lands at world (x, ·, -y) — same convention as ContextRoofMesh/RoofMesh.
 *
 * EDITING (selected building only): corner handles sit on the roof edge line of the building (top face) so
 * they are visible and draggable on a horizontal plane at that height; white midpoint handles insert a
 * corner; right-click removes one (min. 3). The shape updates live while dragging and is committed once on
 * release, so each edit is one save.
 */
import { useEffect, useMemo, useState } from 'react';
import { Html, Line } from '@react-three/drei';
import * as THREE from 'three';
import type { Pt } from '../siteBuildingGeometry';
import { insertMidpoint, removeCorner } from '../siteBuildingGeometry';
import { orientedBoundingRect } from '../planRotate';
import { TempleMesh, MosqueMesh, ChurchMesh } from './ReligiousBuildingMeshes';

export interface SiteBuildingView {
  id: string;
  name: string;
  /** general | temple | church | mosque | other | legacy types. Temple / church / mosque draw their 3D model inside the footprint. */
  buildingType?: string;
  /** Roof-local metres. */
  footprint: Pt[];
  heightM: number;
  elevationM: number;
}

interface Props {
  buildings: SiteBuildingView[];
  groundY: number;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  /** Commit a reshaped footprint (roof-local metres). */
  onFootprintChange: (id: string, footprint: Pt[]) => void;
  /** Lets the scene disable orbit controls while a corner is being dragged. */
  onDragStateChange: (dragging: boolean) => void;
  /** false while drawing a new footprint, so existing buildings don't swallow the clicks. */
  interactive: boolean;
  editable: boolean;
}

const BASE_COLOR = '#9fb4c7';
const RELIGIOUS_TYPES = new Set(['temple', 'church', 'mosque']);

function BuildingBody({ b, groundY, selected, interactive, onSelect }: { b: SiteBuildingView; groundY: number; selected: boolean; interactive: boolean; onSelect: (id: string | null) => void }) {
  const geometry = useMemo(() => {
    const shape = new THREE.Shape(b.footprint.map((p) => new THREE.Vector2(p.x, p.y)));
    return new THREE.ExtrudeGeometry(shape, { depth: Math.max(0.3, b.heightM), bevelEnabled: false });
  }, [b.footprint, b.heightM]);
  const edges = useMemo(() => new THREE.EdgesGeometry(geometry, 25), [geometry]);
  useEffect(() => () => { geometry.dispose(); edges.dispose(); }, [geometry, edges]);
  const y = groundY + 0.02 + b.elevationM;
  const religious = RELIGIOUS_TYPES.has(b.buildingType || '');
  // The model is fitted to the smallest rotated rectangle around the drawn footprint: same centre, orientation and size.
  const rect = useMemo(() => (religious ? orientedBoundingRect(b.footprint) : null), [religious, b.footprint]);
  const outline = useMemo(() => (religious ? [...b.footprint, b.footprint[0]].map((p) => new THREE.Vector3(p.x, y + 0.05, -p.y)) : null), [religious, b.footprint, y]);
  const cx = b.footprint.reduce((s, p) => s + p.x, 0) / b.footprint.length;
  const cy = b.footprint.reduce((s, p) => s + p.y, 0) / b.footprint.length;
  return (
    <group>
      <mesh
        geometry={geometry}
        rotation={[-Math.PI / 2, 0, 0]}
        position={[0, y, 0]}
        castShadow={!religious}
        receiveShadow={!religious}
        raycast={interactive ? undefined : () => null}
        userData={{ objectKind: 'site-building', buildingId: b.id }}
        onClick={(e) => {
          if (e.delta > 4) return; // it was a camera drag, not a click
          e.stopPropagation();
          onSelect(selected ? null : b.id);
        }}
      >
        <meshStandardMaterial color={selected ? '#ffb74d' : BASE_COLOR} roughness={0.85} transparent={religious} opacity={religious ? (selected ? 0.18 : 0) : 1} depthWrite={!religious} />
      </mesh>
      {religious && rect && (
        <group position={[rect.cx, y, -rect.cy]} rotation={[0, (rect.rotationDeg * Math.PI) / 180, 0]} userData={{ objectKind: 'site-building' }}>
          {b.buildingType === 'temple' && <TempleMesh width={rect.width} length={rect.length} height={b.heightM} />}
          {b.buildingType === 'church' && <ChurchMesh width={rect.width} length={rect.length} height={b.heightM} />}
          {b.buildingType === 'mosque' && <MosqueMesh width={rect.width} length={rect.length} height={b.heightM} />}
        </group>
      )}
      {religious && outline ? (
        <Line points={outline} color={selected ? '#ff6f00' : '#546e7a'} lineWidth={selected ? 2.5 : 1.5} raycast={() => null} />
      ) : (
        <lineSegments geometry={edges} rotation={[-Math.PI / 2, 0, 0]} position={[0, y, 0]} raycast={() => null}>
          <lineBasicMaterial color={selected ? '#ff6f00' : '#546e7a'} />
        </lineSegments>
      )}
      <Html position={[cx, y + b.heightM + 1.2, -cy]} center style={{ pointerEvents: 'none' }}>
        <div style={{ fontSize: 10, color: '#fff', background: 'rgba(38,50,56,0.82)', padding: '1px 5px', borderRadius: 3, whiteSpace: 'nowrap' }}>{b.name}</div>
      </Html>
    </group>
  );
}

function EditHandles({ b, groundY, onCommit, onDragStateChange }: { b: SiteBuildingView; groundY: number; onCommit: (pts: Pt[]) => void; onDragStateChange: (d: boolean) => void }) {
  const [live, setLive] = useState<Pt[] | null>(null);
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const pts = live ?? b.footprint;
  const topY = groundY + 0.02 + b.elevationM + (RELIGIOUS_TYPES.has(b.buildingType || '') ? 0.4 : b.heightM + 0.08);

  // Never leave the camera locked if the pointer is released outside the canvas.
  useEffect(() => {
    if (dragIdx === null) return;
    const up = () => finish();
    window.addEventListener('pointerup', up);
    return () => window.removeEventListener('pointerup', up);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dragIdx, live]);

  const finish = () => {
    if (dragIdx !== null && live) onCommit(live);
    setDragIdx(null);
    setLive(null);
    onDragStateChange(false);
  };

  const r = 0.55; // handle size (m)
  return (
    <group>
      {pts.length >= 2 && <Line points={[...pts, pts[0]].map((p) => new THREE.Vector3(p.x, topY, -p.y))} color="#ff6f00" lineWidth={2} raycast={() => null} />}
      {/* midpoints: click to insert a corner */}
      {dragIdx === null &&
        pts.map((p, i) => {
          const q = pts[(i + 1) % pts.length];
          return (
            <mesh
              key={`m${i}`}
              position={[(p.x + q.x) / 2, topY, -(p.y + q.y) / 2]}
              onClick={(e) => {
                e.stopPropagation();
                onCommit(insertMidpoint(pts, i));
              }}
            >
              <sphereGeometry args={[r * 0.55, 12, 12]} />
              <meshBasicMaterial color="#ffffff" depthTest={false} transparent opacity={0.9} />
            </mesh>
          );
        })}
      {pts.map((p, i) => (
        <mesh
          key={`v${i}`}
          position={[p.x, topY, -p.y]}
          renderOrder={20}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            e.stopPropagation();
            setLive(pts);
            setDragIdx(i);
            onDragStateChange(true);
          }}
          onContextMenu={(e) => {
            e.stopPropagation();
            (e.nativeEvent as Event).preventDefault();
            if (pts.length > 3) onCommit(removeCorner(pts, i));
          }}
        >
          <sphereGeometry args={[r, 16, 16]} />
          <meshBasicMaterial color={i === dragIdx ? '#ffeb3b' : '#ff6f00'} depthTest={false} />
        </mesh>
      ))}
      {/* Horizontal drag surface at the handle height — only exists while dragging. */}
      {dragIdx !== null && (
        <mesh
          position={[0, topY, 0]}
          rotation={[-Math.PI / 2, 0, 0]}
          visible={false}
          onPointerMove={(e) => {
            e.stopPropagation();
            setLive((prev) => (prev ? prev.map((p, i) => (i === dragIdx ? { x: e.point.x, y: -e.point.z } : p)) : prev));
          }}
          onPointerUp={(e) => {
            e.stopPropagation();
            finish();
          }}
        >
          <planeGeometry args={[6000, 6000]} />
        </mesh>
      )}
    </group>
  );
}

export default function SiteBuildings3D({ buildings, groundY, selectedId, onSelect, onFootprintChange, onDragStateChange, interactive, editable }: Props) {
  return (
    <group>
      {buildings.map((b) => (
        <BuildingBody key={b.id} b={b} groundY={groundY} selected={b.id === selectedId} interactive={interactive} onSelect={onSelect} />
      ))}
      {editable && interactive && selectedId && (() => {
        const sel = buildings.find((b) => b.id === selectedId);
        return sel ? <EditHandles key={sel.id} b={sel} groundY={groundY} onCommit={(pts) => onFootprintChange(sel.id, pts)} onDragStateChange={onDragStateChange} /> : null;
      })()}
    </group>
  );
}
