/**
 * Series order of the panels in one string. In a real array the modules of a
 * string are wired plus-to-minus one after another, so the string has a first
 * panel (its + terminal) and a last panel (its - terminal), and those two
 * terminals are where the home-run cables to the inverter start.
 *
 * - Panels with row/col indices: row by row, snaking (left-to-right, then
 *   right-to-left on the next row) so consecutive panels are always adjacent
 *   and the jumper cables stay short.
 * - Otherwise: greedy nearest-neighbour from the south-west-most panel.
 *
 * The frontend has a copy of this (stringChain.ts) so the 3D view draws the
 * same chain the router uses for its terminals — keep them identical.
 */
export interface ChainPanel {
  id: string;
  x: number;
  y: number;
  row_index?: number | null;
  col_index?: number | null;
  /** Mounting group (table structure) the panel belongs to; panels of different groups are chained group by group. */
  structure_id?: string | null;
}

/** One group: row by row, snaking, so consecutive panels are always adjacent. */
function snakeRows<T extends ChainPanel>(panels: T[]): T[] {
  const rows = new Map<number, T[]>();
  for (const p of panels) {
    const r = Number(p.row_index);
    if (!rows.has(r)) rows.set(r, []);
    rows.get(r)!.push(p);
  }
  const out: T[] = [];
  [...rows.keys()].sort((a, b) => a - b).forEach((r, i) => {
    const row = rows.get(r)!.sort((a, b) => Number(a.col_index) - Number(b.col_index));
    out.push(...(i % 2 === 0 ? row : row.reverse()));
  });
  return out;
}

/**
 * True when `panels`, IN THE GIVEN ORDER, already form a sensible series chain: every mounting group appears as one run and, inside a group,
 * consecutive panels are neighbours (no jump back along a row). A string dealt by dealPanelsIntoStrings / chainToward is stored like that, and
 * must be wired in that order (its + / - ends were chosen to sit at the DCDB); anything else (hand-made, old creation-order strings) is re-chained.
 */
export function isStoredChain<T extends ChainPanel>(panels: T[]): boolean {
  if (panels.length <= 2) return false;
  const seenGroups = new Set<string>();
  let prev = '';
  panels.forEach((p, i) => {
    const g = String(p.structure_id ?? '');
    if (i === 0 || g !== prev) { if (seenGroups.has(g)) prev = '\u0000broken'; else { seenGroups.add(g); prev = g; } }
  });
  if (prev === '\u0000broken') return false;
  // Re-check contiguity properly (the loop above only flags a group that restarts).
  const order: string[] = [];
  for (const p of panels) { const g = String(p.structure_id ?? ''); if (order[order.length - 1] !== g) order.push(g); }
  if (new Set(order).size !== order.length) return false;
  // Grid pitch: how far apart neighbouring panels of a table are (the farther of the two spacings: along the row / along the column).
  let pitch = 0;
  for (const p of panels) {
    const ds = panels.filter((q) => q !== p && String(q.structure_id ?? '') === String(p.structure_id ?? '')).map((q) => Math.hypot(p.x - q.x, p.y - q.y)).sort((a, b) => a - b);
    if (ds.length > 0) pitch = Math.max(pitch, ds[Math.min(2, ds.length - 1)]);
  }
  if (pitch === 0) return false;
  const limit = pitch * 1.06; // a step to a neighbour passes; the diagonal jump back to the start of the next row (a row-major list) does not
  for (let i = 1; i < panels.length; i++) {
    if (String(panels[i].structure_id ?? '') === String(panels[i - 1].structure_id ?? '') && Math.hypot(panels[i].x - panels[i - 1].x, panels[i].y - panels[i - 1].y) > limit) return false;
  }
  return true;
}

export function orderStringPanels<T extends ChainPanel>(panels: T[], opts: { respectStoredOrder?: boolean } = {}): T[] {
  if (panels.length <= 2) return [...panels];
  // The given order is the stored wiring order (see chainToward) when it is a valid chain; otherwise the chain is rebuilt from the positions.
  if (opts.respectStoredOrder && isStoredChain(panels)) return [...panels];

  const indexed = panels.every((p) => p.row_index != null && p.col_index != null);
  if (indexed) {
    // Row / column indexes only mean something inside ONE mounting group — two groups both have a "row 0", and snaking across them
    // makes the jumper zig-zag between the groups. Each group is chained on its own, then the groups are joined end to end.
    const groups = new Map<string, T[]>();
    for (const p of panels) {
      const k = String(p.structure_id ?? '');
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k)!.push(p);
    }
    if (groups.size === 1) return snakeRows(panels);
    const blocks = [...groups.values()].map(snakeRows);
    const dist = (a: T, b: T) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
    // Start at the south-west-most panel (as the unindexed chain does), then always continue with the block whose nearer end is closest.
    let startBlock = 0, startAtEnd = false, best = { x: Infinity, y: Infinity };
    blocks.forEach((b, i) => {
      for (const [panel, atEnd] of [[b[0], false], [b[b.length - 1], true]] as Array<[T, boolean]>) {
        if (panel.x < best.x || (panel.x === best.x && panel.y < best.y)) { best = { x: panel.x, y: panel.y }; startBlock = i; startAtEnd = atEnd; }
      }
    });
    const rest = blocks.map((b, i) => ({ b, i })).filter(({ i }) => i !== startBlock);
    const out: T[] = startAtEnd ? [...blocks[startBlock]].reverse() : [...blocks[startBlock]];
    while (rest.length) {
      const last = out[out.length - 1];
      let bi = 0, reverse = false, bd = Infinity;
      rest.forEach(({ b }, i) => {
        const dh = dist(last, b[0]), dt = dist(last, b[b.length - 1]);
        if (dh < bd) { bd = dh; bi = i; reverse = false; }
        if (dt < bd) { bd = dt; bi = i; reverse = true; }
      });
      const { b } = rest.splice(bi, 1)[0];
      out.push(...(reverse ? [...b].reverse() : b));
    }
    return out;
  }

  const remaining = [...panels];
  remaining.sort((a, b) => a.x - b.x || a.y - b.y);
  const out: T[] = [remaining.shift()!];
  while (remaining.length) {
    const last = out[out.length - 1];
    let bi = 0, bd = Infinity;
    remaining.forEach((p, i) => {
      const d = (p.x - last.x) ** 2 + (p.y - last.y) ** 2;
      if (d < bd) { bd = d; bi = i; }
    });
    out.push(remaining.splice(bi, 1)[0]);
  }
  return out;
}

type Blk<T> = { ordered: T[]; cx: number; cy: number; roof: string };
interface BlockerBox { x: number; y: number; halfW: number; halfH: number }
export type StringBlocker = BlockerBox;

/** True when the straight hop a -> b passes through the box (inflated by `pad`). Liang-Barsky against the axis-aligned box. */
function hopHitsBox(a: { x: number; y: number }, b: { x: number; y: number }, blockers: BlockerBox[], pad = 0.3): boolean {
  for (const k of blockers) {
    const hx = k.halfW + pad, hy = k.halfH + pad;
    let t0 = 0, t1 = 1;
    const dx = b.x - a.x, dy = b.y - a.y;
    const clip = (p: number, q: number) => { if (Math.abs(p) < 1e-12) return q >= 0; const r = q / p; if (p < 0) { if (r > t1) return false; if (r > t0) t0 = r; } else { if (r < t0) return false; if (r < t1) t1 = r; } return true; };
    if (clip(-dx, a.x - (k.x - hx)) && clip(dx, k.x + hx - a.x) && clip(-dy, a.y - (k.y - hy)) && clip(dy, k.y + hy - a.y) && t1 - t0 > 1e-9) return true;
  }
  return false;
}

/** Tables (mounting groups) of the panels, each in snake order, in a short walk across each roof; a table on the far side of a solid thing is a last resort. */
function walkTables<T extends { x: number; y: number; roof_id?: string | null; structure_id?: string | null; row_index?: number | null; col_index?: number | null }>(
  panels: T[],
  near: { x: number; y: number } | null | undefined,
  blockers: BlockerBox[]
): Blk<T>[] {
  const byRoof = new Map<string, T[]>();
  for (const p of panels) {
    const k = String(p.roof_id ?? '');
    if (!byRoof.has(k)) byRoof.set(k, []);
    byRoof.get(k)!.push(p);
  }
  const out: Blk<T>[] = [];
  for (const k of [...byRoof.keys()].sort()) {
    const roofPanels = byRoof.get(k)!;
    const groups = new Map<string, T[]>();
    roofPanels.forEach((p, i) => {
      const gk = p.structure_id ? `s:${p.structure_id}` : `p:${i}`;
      if (!groups.has(gk)) groups.set(gk, []);
      groups.get(gk)!.push(p);
    });
    const blocks: Blk<T>[] = [...groups.values()].map((g) => {
      // Row by row, alternating direction, so consecutive panels are always neighbours.
      const rows = new Map<number, T[]>();
      for (const p of g) {
        const r = p.row_index ?? 0;
        if (!rows.has(r)) rows.set(r, []);
        rows.get(r)!.push(p);
      }
      const ordered: T[] = [];
      [...rows.keys()].sort((a, b) => a - b).forEach((r, i) => {
        const row = rows.get(r)!.sort((a, b) => (a.col_index ?? 0) - (b.col_index ?? 0) || a.x - b.x || a.y - b.y);
        ordered.push(...(i % 2 === 0 ? row : row.reverse()));
      });
      return { ordered, cx: g.reduce((s, p) => s + p.x, 0) / g.length, cy: g.reduce((s, p) => s + p.y, 0) / g.length, roof: k };
    });
    let cur = near
      ? blocks.reduce((best, b) => (Math.hypot(b.cx - near.x, b.cy - near.y) > Math.hypot(best.cx - near.x, best.cy - near.y) ? b : best), blocks[0])
      : blocks.reduce((best, b) => (b.cx + b.cy < best.cx + best.cy ? b : best), blocks[0]);
    const left = blocks.filter((b) => b !== cur);
    const walk = [cur];
    while (left.length) {
      let bi = 0, bd = Infinity;
      left.forEach((b, i) => {
        const d = Math.hypot(cur.cx - b.cx, cur.cy - b.cy) + (blockers.length && hopHitsBox({ x: cur.cx, y: cur.cy }, { x: b.cx, y: b.cy }, blockers) ? 1e4 : 0);
        if (d < bd) { bd = d; bi = i; }
      });
      cur = left.splice(bi, 1)[0];
      walk.push(cur);
    }
    out.push(...walk);
  }
  return out;
}

/**
 * The order panels are dealt into strings: table by table, tables in a short walk across the roof, panels of a table row by row (snaking), so a
 * string of N consecutive panels is one table or two NEIGHBOURING tables — never panels on opposite sides of the roof joined by a long jumper.
 * `near` is where the strings end up (inverter / DCDB, same frame): the walk starts at the table farthest from it.
 */
export function orderPanelsForStrings<T extends { x: number; y: number; roof_id?: string | null; structure_id?: string | null; row_index?: number | null; col_index?: number | null }>(
  panels: T[],
  near?: { x: number; y: number } | null,
  blockers: StringBlocker[] = []
): T[] {
  return walkTables(panels, near, blockers).flatMap((b) => b.ordered);
}

/**
 * Panels -> strings, the way an installer lays them out: a string is one table or neighbouring tables, panels stay in a series run, and a string
 * is never joined ACROSS something solid (a water tank, a lift room): the jumper would pass through it, so the run is cut between those tables and
 * each side is dealt into its own strings. `blockers` are in the same frame as the panels.
 */
export function dealPanelsIntoStrings<T extends { id: string; x: number; y: number; roof_id?: string | null; structure_id?: string | null; row_index?: number | null; col_index?: number | null }>(
  panels: T[],
  perString: number,
  opts: { near?: { x: number; y: number } | null; blockers?: StringBlocker[] } = {}
): string[][] {
  const blockers = opts.blockers ?? [];
  const max = Math.max(1, Math.floor(perString) || 10);
  const tables = walkTables(panels, opts.near ?? null, blockers);
  const parts: T[][] = [];
  let cur: T[] = [];
  tables.forEach((b, i) => {
    const prev = tables[i - 1];
    if (i > 0 && (prev.roof !== b.roof || hopHitsBox({ x: prev.cx, y: prev.cy }, { x: b.cx, y: b.cy }, blockers))) { parts.push(cur); cur = []; }
    cur.push(...b.ordered);
  });
  if (cur.length) parts.push(cur);
  const strings: string[][] = [];
  for (const part of parts) {
    if (part.length === 0) continue;
    // Cut the run into strings of balanced size, preferring cuts AT a table edge (a string that is whole tables has the shortest jumpers) and never
    // letting a string join two tables across a solid thing. Small dynamic program over the panel sequence.
    const n = part.length;
    const minS = Math.min(n, Math.max(1, Math.ceil(max * 0.5)));
    const kBest = Math.ceil(n / max);
    const target = n / kBest;
    const tableOf = part.map((p) => (p.structure_id ? `s:${p.structure_id}` : `p:${p.id}`));
    const hopBad = part.map((p, a) => a > 0 && blockers.length > 0 && tableOf[a] !== tableOf[a - 1] && hopHitsBox(part[a - 1], p, blockers));
    const cost = (a: number, b: number): number => {
      const sz = b - a;
      let c = Math.abs(sz - target) * 0.5 + (sz < minS ? 50 : 0);
      for (let q = a + 1; q < b; q++) {
        if (hopBad[q]) c += 1000;
        else if (tableOf[q] !== tableOf[q - 1]) c += 2; // straddles two neighbouring tables
      }
      return c;
    };
    const best: number[] = new Array(n + 1).fill(Infinity);
    const from: number[] = new Array(n + 1).fill(0);
    best[0] = 0;
    for (let b = 1; b <= n; b++) {
      for (let sz = 1; sz <= max && sz <= b; sz++) {
        const a = b - sz;
        const c = best[a] + cost(a, b);
        if (c < best[b]) { best[b] = c; from[b] = a; }
      }
    }
    const cuts: Array<[number, number]> = [];
    for (let b = n; b > 0; b = from[b]) cuts.unshift([from[b], b]);
    for (const [a, b] of cuts) strings.push(part.slice(a, b).map((p) => p.id));
  }
  return strings;
}


/** All the ways to chain one table's panels as a snake: along rows or along columns, from either end, starting either direction. */
function snakeVariants<T extends ChainPanel>(g: T[]): T[][] {
  if (g.some((p) => p.row_index == null || p.col_index == null)) {
    const a = [...g].sort((p, q) => p.x - q.x || p.y - q.y);
    return [a, [...a].reverse()];
  }
  const out: T[][] = [];
  for (const axis of ['row', 'col'] as const) {
    const key = (p: T) => Number(axis === 'row' ? p.row_index : p.col_index);
    const sub = (p: T) => Number(axis === 'row' ? p.col_index : p.row_index);
    const keys = [...new Set(g.map(key))].sort((a, b) => a - b);
    for (const primRev of [false, true]) {
      for (const dirRev of [false, true]) {
        const ks = primRev ? [...keys].reverse() : keys;
        const list: T[] = [];
        ks.forEach((k, i) => {
          const line = g.filter((p) => key(p) === k).sort((a, b) => sub(a) - sub(b));
          const rev = (i % 2 === 0) === dirRev; // alternate direction
          list.push(...(rev ? line.reverse() : line));
        });
        out.push(list);
      }
    }
  }
  return out;
}

/**
 * The series order of one string's panels that needs the least cable when the string's two home-run cables go to `near` (its DCDB / inverter):
 * for each table it picks rows or columns and the starting corner — a snake with an even number of lines (a "U") comes back to where it
 * began, so BOTH ends sit at the near side — and orders the tables to match. Returns the panels in wiring order (first = + terminal).
 */
export function chainToward<T extends ChainPanel>(panels: T[], near: { x: number; y: number }): T[] {
  if (panels.length <= 2) return [...panels];
  const groups = new Map<string, T[]>();
  panels.forEach((p, i) => { const k = p.structure_id ? `s:${p.structure_id}` : `p:${i}`; if (!groups.has(k)) groups.set(k, []); groups.get(k)!.push(p); });
  const blocks = [...groups.values()].map(snakeVariants);
  const d = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);
  const inner = (o: T[]) => { let n = 0; for (let i = 1; i < o.length; i++) n += d(o[i], o[i - 1]); return n; };
  const innerCache = blocks.map((vs) => vs.map(inner));
  let best: { cost: number; order: T[] } | null = null;
  const consider = (seq: Array<{ b: number; v: number }>) => {
    let cost = 0;
    seq.forEach((c, i) => {
      const o = blocks[c.b][c.v];
      cost += innerCache[c.b][c.v];
      if (i === 0) cost += d(o[0], near);
      if (i === seq.length - 1) cost += d(o[o.length - 1], near);
      if (i > 0) { const po = blocks[seq[i - 1].b][seq[i - 1].v]; cost += d(po[po.length - 1], o[0]); }
    });
    if (!best || cost < best.cost) best = { cost, order: seq.flatMap((c) => blocks[c.b][c.v]) };
  };
  if (blocks.length <= 3) {
    const idx = blocks.map((_, i) => i);
    const perms = (a: number[]): number[][] => (a.length <= 1 ? [a] : a.flatMap((x, i) => perms([...a.slice(0, i), ...a.slice(i + 1)]).map((r) => [x, ...r])));
    const rec = (perm: number[], k: number, acc: Array<{ b: number; v: number }>) => {
      if (k === perm.length) { consider(acc); return; }
      for (let v = 0; v < blocks[perm[k]].length; v++) rec(perm, k + 1, [...acc, { b: perm[k], v }]);
    };
    for (const perm of perms(idx)) rec(perm, 0, []);
  } else {
    // Many tables: walk them from the one nearest `near` outward, picking each table's variant that joins best.
    const left = new Set(blocks.keys());
    const seq: Array<{ b: number; v: number }> = [];
    let prevEnd: { x: number; y: number } = near;
    while (left.size) {
      let pick = { b: -1, v: 0, c: Infinity };
      for (const b of left) blocks[b].forEach((o, v) => { const c = d(prevEnd, o[0]) + innerCache[b][v]; if (c < pick.c) pick = { b, v, c }; });
      seq.push({ b: pick.b, v: pick.v });
      left.delete(pick.b);
      const o = blocks[pick.b][pick.v];
      prevEnd = o[o.length - 1];
    }
    consider(seq);
  }
  return best ? (best as { cost: number; order: T[] }).order : [...panels];
}


/** The string's panels in the order they are STORED (panel_ids): that order is the wiring order for a string dealt by chainToward. */
export function inStoredOrder<T extends { id: string }>(panels: T[], panelIds: string[]): T[] {
  const at = new Map(panelIds.map((id, i) => [id, i]));
  return [...panels].sort((a, b) => (at.get(a.id) ?? 1e9) - (at.get(b.id) ?? 1e9));
}
