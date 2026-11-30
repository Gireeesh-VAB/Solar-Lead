'use client';
/**
 * Procedural 3D models of a church, a mosque and a temple (gopuram). Shared by the surrounding-building layer (SiteBuildings3D, where
 * they are scaled into the drawn footprint) and by legacy obstacles of the same types (RoofDesigner3D). Each model is authored in its
 * own units and scaled non-uniformly to the requested width x length x height, with its lowest point at y = 0 and its front on -z.
 */
import { useMemo } from 'react';
import * as THREE from 'three';

/**
 * Church: peach hall with a stepped tower, rounded terracotta gable beams, blue arched windows, a dark arched doorway and a cross on
 * top. Authored in its own units (CHURCH_NATIVE) and scaled non-uniformly to the obstacle's width/length/height; front = -z.
 * The shadow engine treats the obstacle as its width x length x height box.
 */
const CHURCH_NATIVE = { w: 13.8, h: 14.2, l: 5.1 };
const CHURCH_WALL = '#F2B185', CHURCH_ROOF = '#95645F', CHURCH_BLUE = '#19BDF2', CHURCH_DOOR = '#30213F';
function churchArchShape(width: number, height: number) {
  const s = new THREE.Shape();
  const r = width / 2;
  const straight = height - r;
  s.moveTo(-r, 0);
  s.lineTo(-r, straight);
  s.absarc(0, straight, r, Math.PI, 0, true);
  s.lineTo(r, 0);
  s.closePath();
  return s;
}
export function ChurchMesh({ width, length, height }: { width: number; length: number; height: number }) {
  const W = 12, D = 4, lowerH = 5.5, upW = 5, upD = 3.2, upH = 4.3;
  const front = -D / 2 - 0.08;
  const upFront = -upD / 2 - 0.08;
  const shapes = useMemo(() => {
    const gable = new THREE.Shape();
    gable.moveTo(-W / 2, 0);
    gable.lineTo(W / 2, 0);
    gable.lineTo(0, 3.2);
    gable.closePath();
    return { gable, upper: churchArchShape(1.7, 2.2), win: churchArchShape(1.35, 2.1), door: churchArchShape(1.8, 3.5) };
  }, []);
  const beam = (key: string, start: [number, number, number], end: [number, number, number], radius: number) => {
    const a = new THREE.Vector3(...start);
    const b = new THREE.Vector3(...end);
    const dir = new THREE.Vector3().subVectors(b, a);
    const mid = new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5);
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
    return (
      <mesh key={key} position={mid} quaternion={q} castShadow>
        <cylinderGeometry args={[radius, radius, dir.length(), 14]} />
        <meshStandardMaterial color={CHURCH_ROOF} roughness={0.65} />
      </mesh>
    );
  };
  const opening = (key: string, shape: THREE.Shape, color: string, pos: [number, number, number]) => (
    <mesh key={key} position={pos} castShadow>
      <extrudeGeometry args={[shape, { depth: 0.12, bevelEnabled: false, curveSegments: 20 }]} />
      <meshStandardMaterial color={color} roughness={0.5} side={THREE.DoubleSide} />
    </mesh>
  );
  return (
    <group scale={[width / CHURCH_NATIVE.w, height / CHURCH_NATIVE.h, length / CHURCH_NATIVE.l]}>
      <mesh position={[0, lowerH / 2 + 0.5, 0]} castShadow receiveShadow>
        <boxGeometry args={[W, lowerH, D]} />
        <meshStandardMaterial color={CHURCH_WALL} roughness={0.8} />
      </mesh>
      <mesh position={[0, lowerH + upH / 2 + 0.5, 0]} castShadow>
        <boxGeometry args={[upW, upH, upD]} />
        <meshStandardMaterial color={CHURCH_WALL} roughness={0.8} />
      </mesh>
      <mesh position={[0, lowerH + 0.5, front - 0.03]} castShadow>
        <extrudeGeometry args={[shapes.gable, { depth: 0.15, bevelEnabled: false }]} />
        <meshStandardMaterial color={CHURCH_WALL} />
      </mesh>
      {beam('l1', [-W / 2 - 0.5, lowerH + 0.6, front - 0.2], [0, lowerH + 3.7, front - 0.2], 0.42)}
      {beam('l2', [0, lowerH + 3.7, front - 0.2], [W / 2 + 0.5, lowerH + 0.6, front - 0.2], 0.42)}
      {beam('r1', [-W / 2 - 0.5, lowerH + 0.6, D / 2], [0, lowerH + 3.7, D / 2], 0.38)}
      {beam('r2', [0, lowerH + 3.7, D / 2], [W / 2 + 0.5, lowerH + 0.6, D / 2], 0.38)}
      {beam('u1', [-upW / 2 - 0.4, lowerH + upH + 0.5, upFront - 0.2], [0, lowerH + upH + 2.5, upFront - 0.2], 0.38)}
      {beam('u2', [0, lowerH + upH + 2.5, upFront - 0.2], [upW / 2 + 0.4, lowerH + upH + 0.5, upFront - 0.2], 0.38)}
      <mesh position={[0, lowerH + upH + 3.6, upFront - 0.2]} castShadow>
        <capsuleGeometry args={[0.23, 1.5, 8, 14]} />
        <meshStandardMaterial color={CHURCH_ROOF} />
      </mesh>
      <mesh position={[0, lowerH + upH + 3.8, upFront - 0.2]} rotation={[0, 0, Math.PI / 2]} castShadow>
        <capsuleGeometry args={[0.22, 0.75, 8, 14]} />
        <meshStandardMaterial color={CHURCH_ROOF} />
      </mesh>
      {opening('uw', shapes.upper, CHURCH_BLUE, [0, lowerH + 0.9, upFront - 0.12])}
      {opening('w1', shapes.win, CHURCH_BLUE, [-3, 0.5, front - 0.12])}
      {opening('w2', shapes.win, CHURCH_BLUE, [3, 0.5, front - 0.12])}
      {opening('dr', shapes.door, CHURCH_DOOR, [0, 0.5, front - 0.15])}
      <mesh position={[0, 0.3, 0]} castShadow receiveShadow>
        <boxGeometry args={[W + 1.2, 0.6, D + 0.8]} />
        <meshStandardMaterial color={CHURCH_ROOF} roughness={0.8} />
      </mesh>
    </group>
  );
}

/**
 * Mosque: ivory prayer hall with pointed-arch doors, a green onion dome on a drum, two small side domes, two minarets with balconies and
 * a gold crescent. Authored in its own units (MOSQUE_NATIVE) and scaled non-uniformly to the obstacle's width/length/height; front = -z.
 * The shadow engine treats the obstacle as its width x length x height box.
 */
const MOSQUE_NATIVE = { w: 18.3, h: 14.6, l: 9.5 };
const MOSQUE_IVORY = '#F2EBDD', MOSQUE_GREEN = '#087F65', MOSQUE_GOLD = '#DCA52E', MOSQUE_DARK = '#392116';
function mosqueArchShape(w: number, h: number) {
  const shape = new THREE.Shape();
  const r = w / 2;
  shape.moveTo(-r, 0);
  shape.lineTo(-r, h - r);
  shape.quadraticCurveTo(-r, h, 0, h);
  shape.quadraticCurveTo(r, h, r, h - r);
  shape.lineTo(r, 0);
  shape.closePath();
  return shape;
}
export function MosqueMesh({ width, length, height }: { width: number; length: number; height: number }) {
  const W = 14, D = 7, wallH = 6, domeR = 3.3, minH = 12;
  const baseY = 0.35, bodyTop = baseY + wallH, frontZ = -D / 2;
  const arch = (key: string, w: number, h: number, color: string, z: number, y = baseY) => (
    <mesh key={key} position={[0, y, z]} castShadow>
      <extrudeGeometry args={[mosqueArchShape(w, h), { depth: 0.12, bevelEnabled: false }]} />
      <meshStandardMaterial color={color} />
    </mesh>
  );
  const dome = (key: string, radius: number, h: number, pos: [number, number, number]) => (
    <group key={key} position={pos}>
      <mesh position={[0, h * 0.38, 0]} scale={[radius, h * 0.62, radius]} castShadow>
        <sphereGeometry args={[1, 40, 28]} />
        <meshStandardMaterial color={MOSQUE_GREEN} roughness={0.3} metalness={0.12} />
      </mesh>
      <mesh position={[0, 0.12, 0]} castShadow>
        <cylinderGeometry args={[radius * 1.02, radius * 1.06, 0.25, 40]} />
        <meshStandardMaterial color={MOSQUE_IVORY} />
      </mesh>
      {Array.from({ length: 20 }, (_, i) => {
        const a = (i / 20) * Math.PI * 2;
        return (
          <mesh key={i} position={[Math.sin(a) * radius * 0.92, 0.13, Math.cos(a) * radius * 0.92]} rotation={[0, a, 0]}>
            <boxGeometry args={[0.12, 0.36, 0.08]} />
            <meshStandardMaterial color={MOSQUE_GREEN} />
          </mesh>
        );
      })}
      <mesh position={[0, h * 1.04, 0]} castShadow>
        <sphereGeometry args={[0.2, 16, 12]} />
        <meshStandardMaterial color={MOSQUE_GOLD} metalness={0.75} roughness={0.2} />
      </mesh>
      <mesh position={[0, h * 1.13, 0]} castShadow>
        <coneGeometry args={[0.13, 0.35, 12]} />
        <meshStandardMaterial color={MOSQUE_GOLD} metalness={0.65} />
      </mesh>
    </group>
  );
  const minaret = (key: string, x: number) => (
    <group key={key} position={[x, 0, 0]}>
      <mesh position={[0, minH / 2, 0]} castShadow receiveShadow>
        <cylinderGeometry args={[0.42, 0.62, minH, 20]} />
        <meshStandardMaterial color={MOSQUE_IVORY} roughness={0.65} />
      </mesh>
      {[0, 0.34, 0.68].map((lv) => {
        const y = minH * lv + 1.3;
        return (
          <group key={lv}>
            <mesh position={[0, y, 0]} castShadow>
              <cylinderGeometry args={[0.83, 0.67, 0.24, 24]} />
              <meshStandardMaterial color={MOSQUE_IVORY} />
            </mesh>
            <mesh position={[0, y + 0.16, 0]}>
              <cylinderGeometry args={[0.73, 0.73, 0.08, 24]} />
              <meshStandardMaterial color={MOSQUE_GOLD} />
            </mesh>
          </group>
        );
      })}
      <mesh position={[0, minH + 0.75, 0]} scale={[0.58, 1.15, 0.58]} castShadow>
        <sphereGeometry args={[1, 24, 18]} />
        <meshStandardMaterial color={MOSQUE_GREEN} roughness={0.3} />
      </mesh>
      <mesh position={[0, minH + 1.8, 0]}>
        <coneGeometry args={[0.16, 0.45, 12]} />
        <meshStandardMaterial color={MOSQUE_GOLD} metalness={0.7} />
      </mesh>
      {[0, 1, 2].map((i) => (
        <mesh key={i} position={[0, 2 + i * 2.4, -0.43]}>
          <boxGeometry args={[0.18, 0.65, 0.04]} />
          <meshStandardMaterial color="#174E42" />
        </mesh>
      ))}
    </group>
  );
  const crescent = useMemo(() => {
    const c = new THREE.Shape();
    c.moveTo(0.45, 0.8);
    c.quadraticCurveTo(-0.85, 0.15, -0.25, -0.85);
    c.quadraticCurveTo(-1.15, -0.15, -0.65, 0.75);
    c.quadraticCurveTo(-0.1, 1.1, 0.45, 0.8);
    return c;
  }, []);
  return (
    <group scale={[width / MOSQUE_NATIVE.w, height / MOSQUE_NATIVE.h, length / MOSQUE_NATIVE.l]}>
      <mesh position={[0, 0.2, 0]} receiveShadow castShadow>
        <boxGeometry args={[W + 2, 0.4, D + 2]} />
        <meshStandardMaterial color="#B9B1A4" />
      </mesh>
      <mesh position={[0, baseY + wallH / 2, 0]} castShadow receiveShadow>
        <boxGeometry args={[W, wallH, D]} />
        <meshStandardMaterial color={MOSQUE_IVORY} roughness={0.75} />
      </mesh>
      {[baseY + 0.3, bodyTop - 0.12].map((y, i) => (
        <mesh key={i} position={[0, y, 0]} castShadow>
          <boxGeometry args={[W + 0.25, 0.2, D + 0.25]} />
          <meshStandardMaterial color="#D9CEB9" />
        </mesh>
      ))}
      <mesh position={[0, bodyTop + 0.65, 0]} castShadow>
        <cylinderGeometry args={[domeR * 0.9, domeR, 1.5, 40]} />
        <meshStandardMaterial color={MOSQUE_IVORY} />
      </mesh>
      {dome('dome', domeR, 3.6, [0, bodyTop + 1.2, 0])}
      {[-1, 1].map((sd) => dome(`sd${sd}`, 1.15, 1.55, [sd * W * 0.31, bodyTop - 0.1, 0]))}
      {[-1, 1].map((sd) => minaret(`mn${sd}`, sd * (W / 2 + 1.3)))}
      {arch('frame', 3.6, 4.2, '#D6C9B3', frontZ - 0.13)}
      {arch('door', 2.3, 3.25, MOSQUE_DARK, frontZ - 0.3)}
      {[-1, 1].map((sd) =>
        [-1, 1].map((o) => (
          <group key={`${sd}${o}`} position={[sd * 4.2, 0, 0]}>
            {arch('f', 1.25, 2.4, '#D7CBB8', frontZ - 0.13)}
            <group position={[o * 0.85, 0, 0]}>{arch('d', 1.05, 2.05, '#593A23', frontZ - 0.2)}</group>
          </group>
        ))
      )}
      <mesh position={[0, baseY + 1.35, frontZ - 0.45]} castShadow>
        <boxGeometry args={[1.45, 2.65, 0.08]} />
        <meshStandardMaterial color="#59351F" />
      </mesh>
      {[-0.22, 0.22].map((x) => (
        <mesh key={x} position={[x, baseY + 1.3, frontZ - 0.51]}>
          <sphereGeometry args={[0.055, 10, 10]} />
          <meshStandardMaterial color={MOSQUE_GOLD} metalness={0.8} />
        </mesh>
      ))}
      <mesh position={[0, bodyTop + 1.2 + 3.6 * 1.13 + 1.8, 0]} castShadow>
        <shapeGeometry args={[crescent]} />
        <meshStandardMaterial color={MOSQUE_GOLD} metalness={0.55} roughness={0.25} side={THREE.DoubleSide} />
      </mesh>
      {[0, 1, 2, 3].map((i) => (
        <mesh key={i} position={[0, 0.4 + i * 0.12, frontZ - 1.2 + i * 0.4]} castShadow receiveShadow>
          <boxGeometry args={[5.4 - i * 0.3, 0.18, 0.55]} />
          <meshStandardMaterial color="#D4CABB" />
        </mesh>
      ))}
    </group>
  );
}

/**
 * Temple / gopuram: a wide stone foundation, a gold entrance block with a dark doorway and pillars, seven tapering tiers (each with
 * cornices, niches and miniature shrines), a crown platform with a dome and kalasha finials, and front steps. Authored in its own units
 * (TEMPLE_NATIVE) and scaled non-uniformly to the obstacle's width/length/height; front = -z. The shadow engine treats the obstacle as
 * its width x length x height box (slightly larger than the stepped shape).
 */
const TEMPLE_NATIVE = { w: 6.2, h: 10.3, l: 4.8 };
const TEMPLE_GOLD = '#c9a52e', TEMPLE_LIGHT = '#e2c45b', TEMPLE_DARK = '#806016', TEMPLE_STONE = '#77776b', TEMPLE_BLACK = '#211a0d';
type V3 = [number, number, number];

function TplBox({ position, size, color }: { position: V3; size: V3; color: string }) {
  return (
    <mesh position={position} castShadow receiveShadow>
      <boxGeometry args={size} />
      <meshStandardMaterial color={color} roughness={0.85} />
    </mesh>
  );
}

function TplPillar({ position, height, radius = 0.09 }: { position: V3; height: number; radius?: number }) {
  return (
    <group position={position}>
      <mesh position={[0, height / 2, 0]} castShadow>
        <cylinderGeometry args={[radius * 0.75, radius, height, 8]} />
        <meshStandardMaterial color={TEMPLE_LIGHT} />
      </mesh>
      <TplBox position={[0, 0.08, 0]} size={[radius * 2.6, 0.12, radius * 2.6]} color={TEMPLE_DARK} />
      <TplBox position={[0, height - 0.05, 0]} size={[radius * 2.8, 0.12, radius * 2.8]} color={TEMPLE_LIGHT} />
    </group>
  );
}

function TplKalasha({ position, scale = 1 }: { position: V3; scale?: number }) {
  return (
    <group position={position} scale={scale}>
      <mesh position={[0, 0.12, 0]} castShadow>
        <cylinderGeometry args={[0.1, 0.17, 0.13, 10]} />
        <meshStandardMaterial color={TEMPLE_DARK} metalness={0.3} />
      </mesh>
      <mesh position={[0, 0.28, 0]} castShadow>
        <sphereGeometry args={[0.13, 12, 10]} />
        <meshStandardMaterial color={TEMPLE_LIGHT} metalness={0.25} />
      </mesh>
      <mesh position={[0, 0.43, 0]} castShadow>
        <coneGeometry args={[0.09, 0.22, 10]} />
        <meshStandardMaterial color={TEMPLE_GOLD} metalness={0.3} />
      </mesh>
      <mesh position={[0, 0.57, 0]}>
        <sphereGeometry args={[0.035, 8, 8]} />
        <meshStandardMaterial color={TEMPLE_LIGHT} />
      </mesh>
    </group>
  );
}

function TplMiniShrine({ position, scale = 1 }: { position: V3; scale?: number }) {
  return (
    <group position={position} scale={scale}>
      <TplBox position={[0, 0.13, 0]} size={[0.34, 0.26, 0.22]} color={TEMPLE_DARK} />
      <TplBox position={[0, 0.29, 0]} size={[0.4, 0.08, 0.27]} color={TEMPLE_LIGHT} />
      <mesh position={[0, 0.43, 0]} castShadow>
        <coneGeometry args={[0.2, 0.3, 4]} />
        <meshStandardMaterial color={TEMPLE_GOLD} />
      </mesh>
      <TplBox position={[0, 0.43, 0.112]} size={[0.09, 0.12, 0.018]} color={TEMPLE_BLACK} />
    </group>
  );
}

export function TempleMesh({ width: targetW, length: targetL, height: targetH }: { width: number; length: number; height: number }) {
  const width = 5, depth = 3, tierCount = 7, tierHeight = 0.85, baseHeight = 3;
  const towerStart = baseHeight;
  const towerHeight = tierCount * tierHeight;
  return (
    // Authored with the doorway on +z; the outer rotation turns it to this app's front (-z).
    <group scale={[targetW / TEMPLE_NATIVE.w, targetH / TEMPLE_NATIVE.h, targetL / TEMPLE_NATIVE.l]}>
      <group rotation={[0, Math.PI, 0]}>
        {/* Wide stone foundation */}
        <TplBox position={[0, 0.25, 0]} size={[width + 1.2, 0.5, depth + 1.2]} color={TEMPLE_STONE} />
        <TplBox position={[0, 0.55, 0]} size={[width + 0.7, 0.16, depth + 0.7]} color={TEMPLE_LIGHT} />

        {/* Entrance structure */}
        <TplBox position={[0, baseHeight / 2, 0]} size={[width, baseHeight, depth]} color={TEMPLE_GOLD} />

        {/* Main dark entrance */}
        <TplBox position={[0, 1.1, depth / 2 + 0.012]} size={[width * 0.27, 1.65, 0.04]} color={TEMPLE_BLACK} />
        <TplBox position={[0, 1.94, depth / 2 + 0.045]} size={[width * 0.34, 0.14, 0.12]} color={TEMPLE_LIGHT} />

        {/* Entrance side pillars */}
        {[-1, 1].map((side) => (
          <TplPillar key={side} position={[side * width * 0.24, 0.65, depth / 2 + 0.1]} height={baseHeight - 0.15} radius={0.12} />
        ))}

        {/* Ornamental entrance cornices */}
        {[0, 1, 2].map((i) => (
          <TplBox
            key={i}
            position={[0, baseHeight - 0.25 + i * 0.2, 0]}
            size={[width + 0.45 - i * 0.08, 0.13, depth + 0.42 - i * 0.06]}
            color={i % 2 === 0 ? TEMPLE_LIGHT : TEMPLE_DARK}
          />
        ))}

        {/* Progressively tapered tower tiers */}
        {Array.from({ length: tierCount }, (_, i) => {
          const t = i / tierCount;
          const tierWidth = width * (1 - t * 0.82);
          const tierDepth = depth * (1 - t * 0.72);
          const y = towerStart + i * tierHeight + tierHeight / 2;
          const columns = Math.max(2, Math.floor(tierWidth / 0.48));
          const shrines = Math.max(2, Math.floor(tierWidth / 1.1));
          return (
            <group key={i}>
              <TplBox position={[0, y, 0]} size={[tierWidth, tierHeight, tierDepth]} color={i % 2 === 0 ? TEMPLE_GOLD : '#b89424'} />
              <TplBox position={[0, y - tierHeight / 2 + 0.05, 0]} size={[tierWidth + 0.22, 0.13, tierDepth + 0.18]} color={TEMPLE_LIGHT} />
              <TplBox position={[0, y + tierHeight / 2 - 0.04, 0]} size={[tierWidth + 0.3, 0.16, tierDepth + 0.24]} color={TEMPLE_DARK} />

              {/* Individual niches and dark recesses */}
              {Array.from({ length: columns }, (_, j) => {
                const x = -tierWidth / 2 + ((j + 0.5) / columns) * tierWidth;
                const nicheWidth = Math.min(0.17, tierWidth / columns / 2);
                return (
                  <group key={j}>
                    <TplBox position={[x, y, tierDepth / 2 + 0.012]} size={[nicheWidth, tierHeight * 0.35, 0.025]} color={TEMPLE_BLACK} />
                    <TplBox position={[x, y + tierHeight * 0.21, tierDepth / 2 + 0.035]} size={[nicheWidth + 0.07, 0.045, 0.04]} color={TEMPLE_LIGHT} />
                    <mesh position={[x, y + tierHeight * 0.31, tierDepth / 2 + 0.045]} castShadow>
                      <coneGeometry args={[nicheWidth * 0.85, tierHeight * 0.2, 4]} />
                      <meshStandardMaterial color={TEMPLE_LIGHT} />
                    </mesh>
                  </group>
                );
              })}

              {/* Miniature shrine figures across each tier */}
              {Array.from({ length: shrines }, (_, j) => {
                const x = -tierWidth / 2 + ((j + 0.5) / shrines) * tierWidth;
                return <TplMiniShrine key={j} position={[x, y + tierHeight * 0.31, tierDepth / 2 + 0.11]} scale={Math.min(0.65, tierWidth / 5)} />;
              })}

              {/* Side-wall details */}
              {[-1, 1].map((side) => (
                <TplBox key={side} position={[side * (tierWidth / 2 + 0.02), y, 0]} size={[0.06, tierHeight * 0.65, tierDepth * 0.6]} color={TEMPLE_LIGHT} />
              ))}
            </group>
          );
        })}

        {/* Crown platform, dome and finials */}
        <TplBox position={[0, towerStart + towerHeight + 0.08, 0]} size={[width * 0.24 + 0.4, 0.2, depth * 0.3 + 0.35]} color={TEMPLE_DARK} />
        <mesh position={[0, towerStart + towerHeight + 0.38, 0]} castShadow>
          <sphereGeometry args={[0.3, 16, 12, 0, Math.PI * 2, 0, Math.PI / 2]} />
          <meshStandardMaterial color={TEMPLE_LIGHT} metalness={0.25} />
        </mesh>
        <TplKalasha position={[0, towerStart + towerHeight + 0.55, 0]} scale={1.25} />
        {[-1, 1].map((side) => (
          <TplKalasha key={side} position={[side * width * 0.11, towerStart + towerHeight + 0.17, 0]} scale={0.55} />
        ))}

        {/* Ground-level front steps */}
        {[0, 1, 2].map((i) => (
          <TplBox key={i} position={[0, 0.12 + i * 0.1, depth / 2 + 0.45 + i * 0.25]} size={[width * 0.65 + i * 0.4, 0.2, 0.45]} color={i === 2 ? TEMPLE_STONE : TEMPLE_DARK} />
        ))}
      </group>
    </group>
  );
}
