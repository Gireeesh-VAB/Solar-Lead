/**
 * Drag-and-drop plumbing for the obstacle palette: chips in the studio set the
 * dragged obstacle type under this MIME; the 2D maps and the 3D view read it on
 * drop and report the drop position (the studio then opens the existing
 * "Add Obstacle" dialog pre-set to that type, so dimensions/config are unchanged).
 */
export const OBSTACLE_DND_MIME = 'application/x-vab-obstacle';

type DragLike = { dataTransfer: DataTransfer | null };

/** True while a palette chip (not a file/text/etc.) is being dragged — lets dragover accept only obstacles. */
export function isObstacleDrag(e: DragLike): boolean {
  return !!e.dataTransfer && Array.from(e.dataTransfer.types || []).includes(OBSTACLE_DND_MIME);
}

export function readDroppedObstacleType(e: DragLike): string | null {
  const v = e.dataTransfer?.getData(OBSTACLE_DND_MIME);
  return v || null;
}

/** A mouse resize of an obstacle. Sizes are metres; `center` is only sent by 2D edits that move an edge (the 3D handles resize symmetrically around the centre). */
export interface ObstacleResizePatch {
  width?: number;
  length?: number;
  height?: number;
  center?: { lat: number; lng: number };
}
