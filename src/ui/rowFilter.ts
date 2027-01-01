import { instrumentOf } from '../domain/instruments';
import type { RowLayout } from '../domain/rowLayout';
import type { DrumMap } from '../domain/types';

const names = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export function visibleRows(map: DrumMap, notes: readonly { pitch: number }[],
                            hideUnmapped = true, hideUnused = true) {
  // Assign keys in map order before filtering so hidden rows keep their place.
  const occurrences = new Map<string, number>();
  const mapped = new Map(map.entries.map(({ midi, name, articulationId, alternative }) => {
    const base = `articulation:${articulationId}${alternative ? ':alternative' : ''}`;
    const count = (occurrences.get(base) ?? 0) + 1;
    occurrences.set(base, count);
    const key = count === 1 ? base : `occurrence:${count}:${base}`;
    return [midi, { name, key }];
  }));
  const used = new Set(notes.map(note => note.pitch));
  const rows = [];
  for (let pitch = 127; pitch >= 0; pitch--) {
    const entry = mapped.get(pitch);
    if (entry ? hideUnused && !used.has(pitch) : hideUnmapped) continue;
    const name = entry?.name ?? names[pitch % 12] + (Math.floor(pitch / 12) - 2);
    const key = entry?.key ?? `pitch:${pitch}`;
    rows.push({ pitch, name, key });
  }
  return rows;
}

type Articulation = ReturnType<typeof visibleRows>[number];
export type GroupRow = { key: string; name: string; children: Articulation[]; collapsed: boolean; pitch?: undefined };
export type GridRow = (Articulation & { children?: undefined; collapsed?: undefined }) | GroupRow;

function ordered<T extends { key: string }>(rows: T[], order: string[] = []) {
  if (!order.length) return rows;
  const rank = new Map(order.map((key, i) => [key, i]));
  const index = (row: T) => rank.get(row.key) ?? order.length;
  return [...rows].sort((a, b) => index(a) - index(b));
}

export function layoutRows(map: DrumMap, visible: Articulation[], layout: RowLayout): GridRow[] {
  if (!layout.grouped) return ordered(visible, layout.flatOrder);
  const entries = new Map(map.entries.map(entry => [entry.midi, entry]));
  // First occurrence is the highest visible pitch, even when its siblings are hidden.
  const groups = new Map<string, GroupRow>();
  for (const row of visible) {
    const { id, name } = instrumentOf(entries.get(row.pitch));
    let group = groups.get(id);
    if (!group) {
      group = { key: id, name, children: [], collapsed: layout.collapsed.includes(id) };
      groups.set(id, group);
    }
    group.children.push(row);
  }
  const rows: GridRow[] = [];
  for (const group of ordered([...groups.values()], layout.groupOrder)) {
    rows.push(group);
    if (!group.collapsed) rows.push(...ordered(group.children, layout.childOrder[group.key]));
  }
  return rows;
}
