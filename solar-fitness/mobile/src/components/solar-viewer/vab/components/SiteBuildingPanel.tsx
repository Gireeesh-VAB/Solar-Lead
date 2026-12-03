'use client';
/**
 * Properties panel for a user-marked surrounding building (and the "new building" dialog).
 *
 * Every numeric field commits on Enter / blur (not per keystroke) so half-typed values never reach the server,
 * then the parent persists the change and the 3D mesh + shadow input update together. Length / Width /
 * Orientation / Position are DERIVED from the footprint (see siteBuildingGeometry.ts) and edit it by
 * resizing, rotating or translating the footprint — there is no second source of truth.
 */
import { useEffect, useMemo, useState } from 'react';
import { Button, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, IconButton, MenuItem, Radio, RadioGroup, Stack, TextField, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import { Box } from '../Box';
import { Delete, Close, ArrowUpward, ArrowDownward, ArrowBack, ArrowForward } from '../icons';
import type { SiteBuilding, SiteBuildingType, LatLng } from '../types';
import { SITE_BUILDING_TYPES } from '../types';
import { toLocalMeters, toLatLng } from '../geo';
import { footprintDims, resizeTo, rotateClockwise, translate, ftToM, mToFt } from '../siteBuildingGeometry';

export type Unit = 'ft' | 'm';
const toDisplay = (m: number, u: Unit) => (u === 'ft' ? mToFt(m) : m);
const fromDisplay = (v: number, u: Unit) => (u === 'ft' ? ftToM(v) : v);
const fmt = (n: number) => String(Math.round(n * 100) / 100);
/** Surrounding buildings are entered as a number of floors; every floor counts as this many metres. The stored value stays height_m. */
export const FLOOR_HEIGHT_M = 4;
const floorsOf = (heightM: number) => Math.round((heightM / FLOOR_HEIGHT_M) * 10) / 10;
const heightText = (floors: number) => `${fmt(floors * FLOOR_HEIGHT_M)} m (${fmt(mToFt(floors * FLOOR_HEIGHT_M))} ft)`;

function UnitToggle({ unit, onChange }: { unit: Unit; onChange: (u: Unit) => void }) {
  return (
    <ToggleButtonGroup size="small" exclusive value={unit} onChange={(_, v) => v && onChange(v)} sx={{ height: 24 }}>
      <ToggleButton value="ft" sx={{ px: 1, py: 0, fontSize: 11 }}>ft</ToggleButton>
      <ToggleButton value="m" sx={{ px: 1, py: 0, fontSize: 11 }}>m</ToggleButton>
    </ToggleButtonGroup>
  );
}

/** A number field that commits on Enter/blur and re-syncs when the underlying value changes. */
function NumField({ label, value, onCommit, min, suffix, width = 96 }: { label: string; value: number; onCommit: (v: number) => void; min?: number; suffix?: string; width?: number }) {
  const [draft, setDraft] = useState(fmt(value));
  useEffect(() => setDraft(fmt(value)), [value]);
  const commit = () => {
    const n = Number(draft);
    if (!Number.isFinite(n) || (min !== undefined && n < min)) return setDraft(fmt(value));
    if (Math.abs(n - value) > 1e-6) onCommit(n);
  };
  return (
    <TextField
      size="small"
      label={label}
      type="number"
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
      InputProps={{ endAdornment: suffix ? <Typography variant="caption" sx={{ color: '#bbb', ml: 0.5 }}>{suffix}</Typography> : undefined }}
      InputLabelProps={{ sx: { color: '#bbb' } }}
      inputProps={{ style: { color: '#fff', padding: '4px 6px', width: width - 40 } }}
      sx={{ width, '& fieldset': { borderColor: 'rgba(255,255,255,0.3)' } }}
    />
  );
}

interface PanelProps {
  building: SiteBuilding;
  /** Roof centroid the 3D scene is built around — footprints are converted through it (same as every other object). */
  origin: LatLng;
  index: number;
  onChange: (id: string, patch: Partial<Omit<SiteBuilding, 'id' | 'design_id'>>) => void;
  onDelete: (id: string) => void;
  onClose: () => void;
  locked?: boolean;
}

export default function SiteBuildingPanel({ building, origin, index, onChange, onDelete, onClose, locked }: PanelProps) {
  const [unit, setUnit] = useState<Unit>('ft');
  const local = useMemo(() => toLocalMeters(building.footprint, origin), [building.footprint, origin]);
  const dims = useMemo(() => footprintDims(local), [local]);
  const setFootprint = (pts: { x: number; y: number }[]) => onChange(building.id, { footprint: toLatLng(pts, origin) });
  const nudge = (dx: number, dy: number) => setFootprint(translate(local, dx, dy));
  const disabled = !!locked;

  return (
    <Box sx={{ position: 'absolute', left: 8, bottom: 104, width: 292, maxHeight: '70%', overflowY: 'auto', bgcolor: 'rgba(0,0,0,0.88)', color: '#fff', borderRadius: 1, p: 1.25, fontSize: 12, zIndex: 7 }}>
      <Stack direction="row" alignItems="center" justifyContent="space-between">
        <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>Surrounding Building {String(index + 1).padStart(2, '0')}</Typography>
        <IconButton size="small" onClick={onClose} sx={{ color: '#fff' }}><Close fontSize="small" /></IconButton>
      </Stack>
      <Stack spacing={1} sx={{ mt: 1 }}>
        <Stack direction="row" spacing={1}>
          <NameField value={building.name} disabled={disabled} onCommit={(name) => onChange(building.id, { name })} />
        </Stack>
        <TextField
          select size="small" label="Building type" value={building.building_type} disabled={disabled}
          onChange={(e) => onChange(building.id, { building_type: e.target.value as SiteBuildingType })}
          InputLabelProps={{ sx: { color: '#bbb' } }} SelectProps={{ MenuProps: { disablePortal: false } }}
          sx={{ '& .MuiSelect-select': { color: '#fff', py: 0.5 }, '& fieldset': { borderColor: 'rgba(255,255,255,0.3)' } }}
        >
          {SITE_BUILDING_TYPES.map((t) => <MenuItem key={t.value} value={t.value}>{t.label}</MenuItem>)}
        </TextField>

        <Stack direction="row" alignItems="center" justifyContent="space-between">
          <Typography variant="caption" sx={{ color: '#bbb' }}>Dimensions</Typography>
          <UnitToggle unit={unit} onChange={setUnit} />
        </Stack>
        <Stack direction="row" spacing={1}>
          <NumField label="Floors" value={floorsOf(building.height_m)} min={1} onCommit={(v) => !disabled && onChange(building.id, { height_m: Math.max(1, Math.round(v)) * FLOOR_HEIGHT_M })} />
          <NumField label="Elevation" value={toDisplay(building.elevation_m, unit)} suffix={unit} onCommit={(v) => !disabled && onChange(building.id, { elevation_m: fromDisplay(v, unit) })} />
        </Stack>
        <Typography variant="caption" sx={{ color: '#999', lineHeight: 1.2 }}>
          Height = floors × {FLOOR_HEIGHT_M} m → {heightText(floorsOf(building.height_m))}
        </Typography>
        <Stack direction="row" spacing={1}>
          <NumField label="Length" value={toDisplay(dims.lengthM, unit)} min={0.1} suffix={unit} onCommit={(v) => !disabled && setFootprint(resizeTo(local, fromDisplay(v, unit), dims.widthM))} />
          <NumField label="Width" value={toDisplay(dims.widthM, unit)} min={0.1} suffix={unit} onCommit={(v) => !disabled && setFootprint(resizeTo(local, dims.lengthM, fromDisplay(v, unit)))} />
        </Stack>
        <Stack direction="row" spacing={1} alignItems="center">
          <NumField
            label="Orientation" value={dims.orientationDeg} suffix="°"
            onCommit={(v) => !disabled && setFootprint(rotateClockwise(local, (((v - dims.orientationDeg) % 180) + 180) % 180, dims.center))}
          />
          <Typography variant="caption" sx={{ color: '#999', lineHeight: 1.2 }}>length axis, clockwise from north</Typography>
        </Stack>

        <Typography variant="caption" sx={{ color: '#bbb' }}>Position (m from roof centre: east / north)</Typography>
        <Stack direction="row" spacing={1} alignItems="center">
          <NumField label="East" value={dims.center.x} suffix="m" onCommit={(v) => !disabled && nudge(v - dims.center.x, 0)} />
          <NumField label="North" value={dims.center.y} suffix="m" onCommit={(v) => !disabled && nudge(0, v - dims.center.y)} />
        </Stack>
        <Stack direction="row" spacing={0.5} alignItems="center">
          <Typography variant="caption" sx={{ color: '#999', mr: 0.5 }}>Move 1 m</Typography>
          <IconButton size="small" disabled={disabled} onClick={() => nudge(-1, 0)} sx={{ color: '#fff' }}><ArrowBack fontSize="small" /></IconButton>
          <IconButton size="small" disabled={disabled} onClick={() => nudge(0, 1)} sx={{ color: '#fff' }}><ArrowUpward fontSize="small" /></IconButton>
          <IconButton size="small" disabled={disabled} onClick={() => nudge(0, -1)} sx={{ color: '#fff' }}><ArrowDownward fontSize="small" /></IconButton>
          <IconButton size="small" disabled={disabled} onClick={() => nudge(1, 0)} sx={{ color: '#fff' }}><ArrowForward fontSize="small" /></IconButton>
        </Stack>

        <Typography variant="caption" sx={{ color: '#999', lineHeight: 1.3 }}>
          {building.footprint.length} corners · drag a corner to reshape, click a white midpoint to add a corner, right-click a corner to remove it.
        </Typography>
        <Button size="small" color="error" variant="outlined" startIcon={<Delete fontSize="small" />} disabled={disabled} onClick={() => onDelete(building.id)}>
          Delete building
        </Button>
      </Stack>
    </Box>
  );
}

function NameField({ value, onCommit, disabled }: { value: string; onCommit: (v: string) => void; disabled?: boolean }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => {
    const v = draft.trim();
    if (!v) return setDraft(value);
    if (v !== value) onCommit(v);
  };
  return (
    <TextField
      size="small" fullWidth label="Name / ID" value={draft} disabled={disabled}
      onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
      InputLabelProps={{ sx: { color: '#bbb' } }} inputProps={{ maxLength: 120, style: { color: '#fff', padding: '4px 6px' } }}
      sx={{ '& fieldset': { borderColor: 'rgba(255,255,255,0.3)' } }}
    />
  );
}

// ── "New building" dialog: which kind of surrounding building was just drawn, then its number of floors ──

interface DialogProps {
  open: boolean;
  defaultName: string;
  cornerCount: number;
  onCancel: () => void;
  onCreate: (v: { name: string; building_type: SiteBuildingType; height_m: number }) => void;
}

/** The kinds offered right after a footprint is drawn, with a sensible default number of floors for each. */
const NEW_BUILDING_KINDS: Array<{ value: SiteBuildingType; label: string; floors: number }> = [
  { value: 'general', label: 'General Building', floors: 3 },
  { value: 'temple', label: 'Temple', floors: 2 },
  { value: 'church', label: 'Church', floors: 2 },
  { value: 'mosque', label: 'Mosque', floors: 2 },
  { value: 'other', label: 'Other Building', floors: 3 },
];

export function SiteBuildingDialog({ open, defaultName, cornerCount, onCancel, onCreate }: DialogProps) {
  const [name, setName] = useState(defaultName);
  const [type, setType] = useState<SiteBuildingType>('general');
  const [floors, setFloors] = useState('3');
  useEffect(() => { if (open) { setName(defaultName); setType('general'); setFloors('3'); } }, [open, defaultName]);
  const pick = (t: SiteBuildingType) => {
    setType(t);
    setFloors(String(NEW_BUILDING_KINDS.find((k) => k.value === t)?.floors ?? 3));
  };
  const fl = Number(floors);
  const heightM = fl * FLOOR_HEIGHT_M;
  const valid = Number.isInteger(fl) && fl >= 1 && heightM <= 500 && name.trim().length > 0;
  const submit = () => valid && onCreate({ name: name.trim(), building_type: type, height_m: heightM });
  return (
    <Dialog open={open} onClose={onCancel} maxWidth="xs" fullWidth>
      <DialogTitle>Select the type of surrounding building</DialogTitle>
      <DialogContent>
        <Typography variant="body2" sx={{ mb: 1, color: 'text.secondary' }}>
          Footprint closed with {cornerCount} corners. The building is placed on the ground inside it and is used for shading.
        </Typography>
        <RadioGroup value={type} onChange={(e) => pick(e.target.value as SiteBuildingType)} aria-label="Surrounding building type">
          {NEW_BUILDING_KINDS.map((k) => (
            <FormControlLabel key={k.value} value={k.value} control={<Radio size="small" />} label={k.label} />
          ))}
        </RadioGroup>
        <Stack spacing={2} sx={{ mt: 1.5 }}>
          <TextField size="small" label="Name / ID" value={name} onChange={(e) => setName(e.target.value)} inputProps={{ maxLength: 120 }} />
          <TextField
            size="small" type="number" label="Number of floors" value={floors}
            onChange={(e) => setFloors(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && submit()}
            error={!valid} helperText={!valid ? 'Whole number from 1 to 125 floors' : `Height = ${heightText(fl)}`}
            inputProps={{ min: 1, max: 125, step: 1 }}
          />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onCancel}>Discard</Button>
        <Button variant="contained" disabled={!valid} onClick={submit}>
          Create 3D building
        </Button>
      </DialogActions>
    </Dialog>
  );
}
