'use client';
/**
 * Solar-Lead keeps only the facing marker the 3D view draws on its compass;
 * VAB's 2D map badge is not used here.
 */
import React from 'react';

/** Yellow "facing" marker (line + dot) drawn inside a 52×52 compass svg at the given compass bearing (0=N, 90=E). Shared by the 2D badge and the rotating 3D compass. */
export const FacingMarker: React.FC<{ deg: number }> = ({ deg }) => (
  <g transform={`rotate(${deg} 26 26)`}>
    <title>{`Facing ${Math.round(deg)}°`}</title>
    <line x1="26" y1="26" x2="26" y2="15" stroke="#ffeb3b" strokeWidth="2" />
    <circle cx="26" cy="14" r="3" fill="#ffeb3b" stroke="#000" strokeWidth="0.5" />
  </g>
);
