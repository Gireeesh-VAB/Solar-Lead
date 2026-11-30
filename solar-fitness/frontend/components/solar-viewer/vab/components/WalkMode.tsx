'use client';
/**
 * Walk (first-person) camera mode for the Design Studio 3D view — an ADDITIONAL
 * mode next to OrbitControls, camera-only: it never reads or edits design data.
 *
 *  - WalkController (inside the r3f <Canvas>): per-frame look + movement with
 *    roof-outline / obstacle / panel / inverter collision (walkNavigation.ts),
 *    eye height 1.7 m above the roof deck. On enter it remembers the orbit pose
 *    (camera position, controls target, fov) and on exit puts it back, so the
 *    user's orbit view and the per-roof camera persistence are untouched.
 *  - WalkOverlay (plain DOM above the canvas): captures keyboard / pointer-lock
 *    mouse-look / touch input, shows the instruction card, a crosshair, an exit
 *    button and, on touch devices, a drag-to-look + on-screen joystick
 *    alternative. While it is mounted the canvas below receives no pointer
 *    events, so a click or drag can never select or edit a design object.
 *
 * Both talk through a shared ref (WalkInputState) so no input state lives in
 * React state (no re-render per mouse move).
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { IconButton, Typography } from '@mui/material';
import { Box } from '../Box';
import { Close } from '../icons';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import {
  WALK_EYE_HEIGHT_M,
  clampPitch,
  findSpawn,
  stepWalk,
  type WalkArea,
  type WalkInputState,
  type WalkStepState,
} from '../walkNavigation';

const MOUSE_SENS = 0.0022;
const TOUCH_SENS = 0.0045;
const WALK_FOV = 70;
/** Keys the walker consumes (kept from reaching page-level shortcuts such as arrow-key panel nudging). */
const HANDLED_KEYS = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ShiftLeft', 'ShiftRight']);

// ───────────────────────── in-canvas controller ─────────────────────────

export function WalkController({
  active,
  inputRef,
  areaRef,
  deckYRef,
  respawnKey,
}: {
  active: boolean;
  inputRef: React.MutableRefObject<WalkInputState>;
  /** Roof outline + blockers in world x/z, kept current by the parent every render. */
  areaRef: React.MutableRefObject<WalkArea>;
  /** World y of the walkable deck. */
  deckYRef: React.MutableRefObject<number>;
  /** Changes when the active roof/floor changes → walker is re-spawned on the new deck. */
  respawnKey: string;
}) {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const controls = useThree((s) => s.controls) as unknown as { target: THREE.Vector3; update: () => void } | null;
  const saved = useRef<{ pos: THREE.Vector3; target: THREE.Vector3; fov: number } | null>(null);
  const state = useRef<WalkStepState>({ pos: { x: 0, z: 0 }, vel: { x: 0, z: 0 } });
  const look = useRef({ yaw: 0, pitch: 0 });

  const applyPose = useCallback(() => {
    camera.position.set(state.current.pos.x, deckYRef.current + WALK_EYE_HEIGHT_M, state.current.pos.z);
    camera.rotation.set(look.current.pitch, look.current.yaw, 0, 'YXZ');
  }, [camera, deckYRef]);

  useEffect(() => {
    if (!active) return;
    saved.current = {
      pos: camera.position.clone(),
      target: controls?.target ? controls.target.clone() : new THREE.Vector3(),
      fov: camera.fov,
    };
    // Start facing the way the orbit camera was looking (horizontal heading), so entering feels continuous.
    const dx = saved.current.target.x - camera.position.x;
    const dz = saved.current.target.z - camera.position.z;
    look.current = { yaw: Math.hypot(dx, dz) > 0.05 ? Math.atan2(-dx, -dz) : 0, pitch: 0 };
    const spawn = findSpawn(areaRef.current) ?? { x: 0, z: 0 };
    state.current = { pos: spawn, vel: { x: 0, z: 0 } };
    camera.fov = WALK_FOV;
    camera.updateProjectionMatrix();
    applyPose();
    return () => {
      const s = saved.current;
      if (!s) return;
      camera.rotation.order = 'XYZ';
      camera.fov = s.fov;
      camera.updateProjectionMatrix();
      camera.position.copy(s.pos);
      if (controls?.target) {
        controls.target.copy(s.target);
        controls.update(); // re-aims the camera at the restored target
      }
      saved.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, respawnKey]);

  useFrame((_, dt) => {
    if (!active) return;
    const inp = inputRef.current;
    look.current.yaw -= inp.lookDX * (inp.locked ? MOUSE_SENS : TOUCH_SENS);
    look.current.pitch = clampPitch(look.current.pitch - inp.lookDY * (inp.locked ? MOUSE_SENS : TOUCH_SENS));
    inp.lookDX = 0;
    inp.lookDY = 0;

    const k = inp.keys;
    const forward = (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0) + inp.joyY;
    const strafe = (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0) + inp.joyX;
    state.current = stepWalk(
      state.current,
      { forward, strafe, run: k.has('ShiftLeft') || k.has('ShiftRight') },
      look.current.yaw,
      dt,
      areaRef.current
    );
    applyPose();
  });

  return null;
}

// ───────────────────────── DOM overlay ─────────────────────────

const HINT_DISMISSED_KEY = 'vab.walkHint.dismissed';
const HINT_AUTO_HIDE_MS = 12000;

const isTypingTarget = (t: EventTarget | null) => {
  const el = t as HTMLElement | null;
  if (!el || !el.tagName) return false;
  return el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable;
};

const detectTouch = () => {
  try {
    return window.matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
  } catch {
    return false;
  }
};

function Joystick({ inputRef }: { inputRef: React.MutableRefObject<WalkInputState> }) {
  const pad = useRef<HTMLDivElement>(null);
  const pid = useRef<number | null>(null);
  const [knob, setKnob] = useState({ x: 0, y: 0 });
  const R = 44;

  const update = (e: React.PointerEvent) => {
    const r = pad.current!.getBoundingClientRect();
    let dx = e.clientX - (r.left + r.width / 2);
    let dy = e.clientY - (r.top + r.height / 2);
    const m = Math.hypot(dx, dy);
    if (m > R) { dx = (dx / m) * R; dy = (dy / m) * R; }
    setKnob({ x: dx, y: dy });
    inputRef.current.joyX = dx / R;
    inputRef.current.joyY = -dy / R;
  };
  const end = () => {
    pid.current = null;
    setKnob({ x: 0, y: 0 });
    inputRef.current.joyX = 0;
    inputRef.current.joyY = 0;
  };

  return (
    <Box
      ref={pad}
      data-walk="joystick"
      onPointerDown={(e) => {
        e.stopPropagation();
        pid.current = e.pointerId;
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        update(e);
      }}
      onPointerMove={(e) => { if (pid.current === e.pointerId) update(e); }}
      onPointerUp={end}
      onPointerCancel={end}
      sx={{
        position: 'absolute', left: 20, bottom: 70, width: 2 * R + 28, height: 2 * R + 28, borderRadius: '50%',
        bgcolor: 'rgba(0,0,0,0.35)', border: '2px solid rgba(255,255,255,0.55)', touchAction: 'none', zIndex: 2,
      }}
    >
      <Box
        sx={{
          position: 'absolute', left: '50%', top: '50%', width: 44, height: 44, borderRadius: '50%',
          bgcolor: 'rgba(255,255,255,0.75)', transform: `translate(calc(-50% + ${knob.x}px), calc(-50% + ${knob.y}px))`,
        }}
      />
    </Box>
  );
}

export function WalkOverlay({ inputRef, onExit }: { inputRef: React.MutableRefObject<WalkInputState>; onExit: () => void }) {
  const root = useRef<HTMLDivElement>(null);
  const [locked, setLocked] = useState(false);
  const [lockFailed, setLockFailed] = useState(false);
  const [touch] = useState(detectTouch);
  const [hintVisible, setHintVisible] = useState(() => {
    try { return localStorage.getItem(HINT_DISMISSED_KEY) !== '1'; } catch { return true; }
  });
  const dragPointer = useRef<number | null>(null);
  const pointerLockSupported = typeof Element !== 'undefined' && typeof Element.prototype.requestPointerLock === 'function';
  // Desktop without usable pointer lock (or the browser refused it): drag-to-look instead.
  const dragLook = touch || !pointerLockSupported || lockFailed;

  const dismissHint = () => {
    setHintVisible(false);
    try { localStorage.setItem(HINT_DISMISSED_KEY, '1'); } catch { /* storage unavailable — hint just reappears next time */ }
  };

  const requestLock = () => {
    if (touch || !pointerLockSupported || !root.current) return;
    try {
      const r = root.current.requestPointerLock() as unknown as Promise<void> | undefined;
      if (r && typeof r.catch === 'function') r.catch(() => setLockFailed(true));
    } catch {
      setLockFailed(true);
    }
  };

  // keyboard (capture phase: arrow keys / WASD must not reach page-level shortcuts like panel nudging)
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (isTypingTarget(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
      if (!HANDLED_KEYS.has(e.code)) return;
      inputRef.current.keys.add(e.code);
      e.preventDefault();
      e.stopPropagation();
    };
    const up = (e: KeyboardEvent) => {
      if (!HANDLED_KEYS.has(e.code)) return;
      inputRef.current.keys.delete(e.code);
      e.stopPropagation();
    };
    const clear = () => inputRef.current.keys.clear();
    window.addEventListener('keydown', down, true);
    window.addEventListener('keyup', up, true);
    window.addEventListener('blur', clear);
    return () => {
      window.removeEventListener('keydown', down, true);
      window.removeEventListener('keyup', up, true);
      window.removeEventListener('blur', clear);
      clear();
    };
  }, [inputRef]);

  // pointer lock state + mouse-look
  useEffect(() => {
    const el = root.current;
    const inp = inputRef.current; // one stable state object for the whole walk session
    const onChange = () => {
      const isLocked = document.pointerLockElement === el;
      inp.locked = isLocked;
      setLocked(isLocked);
      if (!isLocked) inp.keys.clear();
    };
    const onError = () => setLockFailed(true);
    const onMove = (e: MouseEvent) => {
      if (document.pointerLockElement !== el) return;
      inp.lookDX += e.movementX;
      inp.lookDY += e.movementY;
    };
    document.addEventListener('pointerlockchange', onChange);
    document.addEventListener('pointerlockerror', onError);
    document.addEventListener('mousemove', onMove);
    // Wheel/touchpad scroll means the user wants the page, not the camera:
    // release the captured mouse so the cursor is free again and let the wheel through.
    const onWheel = () => { if (document.pointerLockElement === el) document.exitPointerLock(); };
    el?.addEventListener('wheel', onWheel, { passive: true });
    // Entering Walk came from a click, so the browser still allows locking right away.
    requestLock();
    return () => {
      document.removeEventListener('pointerlockchange', onChange);
      document.removeEventListener('pointerlockerror', onError);
      document.removeEventListener('mousemove', onMove);
      el?.removeEventListener('wheel', onWheel);
      if (document.pointerLockElement === el) document.exitPointerLock();
      inp.locked = false;
      inp.lookDX = 0;
      inp.lookDY = 0;
      inp.joyX = 0;
      inp.joyY = 0;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // instruction card auto-hides once the user is actually navigating
  useEffect(() => {
    if (!hintVisible || (!locked && !touch)) return;
    const t = window.setTimeout(() => setHintVisible(false), HINT_AUTO_HIDE_MS);
    return () => window.clearTimeout(t);
  }, [hintVisible, locked, touch]);

  const lookActive = locked || dragLook;
  return (
    <Box
      ref={root}
      data-walk="overlay"
      onClick={() => { if (!dragLook && !locked) requestLock(); }}
      onContextMenu={(e) => e.preventDefault()}
      onPointerDown={(e) => {
        if (!dragLook) return;
        dragPointer.current = e.pointerId;
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        if (!dragLook || dragPointer.current !== e.pointerId) return;
        inputRef.current.lookDX += e.movementX;
        inputRef.current.lookDY += e.movementY;
      }}
      onPointerUp={() => { dragPointer.current = null; }}
      onPointerCancel={() => { dragPointer.current = null; }}
      sx={{
        position: 'absolute', inset: 0, userSelect: 'none', touchAction: 'none',
        cursor: locked ? 'none' : dragLook ? 'grab' : 'pointer',
      }}
    >
      {/* crosshair */}
      {lookActive && (
        <Box sx={{ position: 'absolute', left: '50%', top: '50%', width: 6, height: 6, ml: '-3px', mt: '-3px', borderRadius: '50%', bgcolor: 'rgba(255,255,255,0.85)', boxShadow: '0 0 0 1px rgba(0,0,0,0.6)', pointerEvents: 'none' }} />
      )}

      {/* desktop: mouse not captured (first entry, or after ESC) */}
      {!dragLook && !locked && (
        <Box sx={{ position: 'absolute', left: '50%', top: '50%', transform: 'translate(-50%, -50%)', bgcolor: 'rgba(0,0,0,0.6)', color: '#fff', px: 2, py: 1, borderRadius: 1, textAlign: 'center', pointerEvents: 'none' }}>
          <Typography variant="body2" fontWeight={700}>Click to look around</Typography>
          <Typography variant="caption">WASD / arrow keys still move you</Typography>
        </Box>
      )}

      {/* exit */}
      <Box
        onClick={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
        sx={{ position: 'absolute', top: 8, left: '50%', transform: 'translateX(-50%)', display: 'flex', alignItems: 'center', gap: 0.5, bgcolor: 'rgba(0,0,0,0.6)', color: '#fff', borderRadius: 1, pl: 1.5, pr: 0.5, zIndex: 2 }}
      >
        <Typography variant="caption" fontWeight={700}>Walk mode</Typography>
        <IconButton data-walk="exit" size="small" onClick={onExit} title="Exit Walk mode (back to Orbit)" sx={{ color: '#fff' }}>
          <Close fontSize="small" />
        </IconButton>
      </Box>

      {/* instruction card */}
      {hintVisible && (
        <Box
          data-walk="hint"
          onClick={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
          sx={{ position: 'absolute', left: '50%', bottom: 64, transform: 'translateX(-50%)', bgcolor: 'rgba(0,0,0,0.7)', color: '#fff', borderRadius: 1, px: 2, py: 1, pr: 4, zIndex: 2, minWidth: 230 }}
        >
          <IconButton size="small" onClick={dismissHint} title="Dismiss" sx={{ position: 'absolute', top: 2, right: 2, color: '#fff' }}>
            <Close sx={{ fontSize: 16 }} />
          </IconButton>
          {touch ? (
            <>
              <Typography variant="caption" display="block">Left pad — Move</Typography>
              <Typography variant="caption" display="block">Drag — Look</Typography>
            </>
          ) : (
            <>
              <Typography variant="caption" display="block">WASD / Arrow Keys — Move (Shift = faster)</Typography>
              <Typography variant="caption" display="block">{dragLook ? 'Drag mouse — Look' : 'Mouse — Look'}</Typography>
              {!dragLook && <Typography variant="caption" display="block">ESC — Release Mouse</Typography>}
            </>
          )}
        </Box>
      )}

      {touch && <Joystick inputRef={inputRef} />}
    </Box>
  );
}
