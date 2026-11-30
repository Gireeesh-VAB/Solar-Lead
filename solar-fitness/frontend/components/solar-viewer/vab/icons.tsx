'use client';
// Solar-Lead file (not copied from VAB). The copied viewer asks for a few
// Material icons by name; these draw them with lucide-react instead.
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Pause as PauseGlyph,
  Play,
  RotateCcw,
  Sun,
  Trash2,
  X,
  type LucideIcon,
} from 'lucide-react';

interface IconProps {
  fontSize?: 'small' | 'medium';
  color?: 'warning';
  sx?: { fontSize?: number; transform?: string };
}

function materialStyle(Glyph: LucideIcon) {
  return function Icon({ fontSize, color, sx }: IconProps) {
    return (
      <Glyph
        size={sx?.fontSize ?? (fontSize === 'small' ? 20 : 24)}
        style={{ transform: sx?.transform, color: color === 'warning' ? '#ed6c02' : undefined }}
        aria-hidden="true"
      />
    );
  };
}

export const ArrowBack = materialStyle(ArrowLeft);
export const ArrowDownward = materialStyle(ArrowDown);
export const ArrowForward = materialStyle(ArrowRight);
export const ArrowUpward = materialStyle(ArrowUp);
export const Close = materialStyle(X);
export const Delete = materialStyle(Trash2);
export const Pause = materialStyle(PauseGlyph);
export const PlayArrow = materialStyle(Play);
export const Replay = materialStyle(RotateCcw);
export const WbSunny = materialStyle(Sun);
