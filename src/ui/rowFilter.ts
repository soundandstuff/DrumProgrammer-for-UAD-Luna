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

// Boundaries are grid indices. A header and all its expanded children occupy one slot.
export function rowMove(rows: GridRow[], index: number) {
  const item = rows[index];
  const boundaries: number[] = [];
  let parent: string | undefined;
  if (item.children) {
    rows.forEach((row, i) => { if (row.children) boundaries.push(i); });
    boundaries.push(rows.length);
  } else {
    let first = index;
    while (first > 0 && !rows[first - 1].children) first--;
    parent = rows[first - 1]?.key;
    let end = first;
    while (end < rows.length && !rows[end].children) boundaries.push(end++);
    boundaries.push(end);
  }

  const from = boundaries.indexOf(index);
  const last = boundaries.length - 2;
  const keys = boundaries.slice(0, -1).map(i => rows[i].key);

  function move(layout: RowLayout, to: number) {
    if (to === from || to < 0 || to > last) return layout;
    const stored = parent ? layout.childOrder[parent] ?? [] : item.children ? layout.groupOrder : layout.flatOrder;
    // Append unseen keys in display order, then replace only visible slots.
    const full = new Set([...stored, ...keys]);
    const visible = new Set(keys);
    const moved = [...keys];
    moved.splice(from, 1);
    moved.splice(to, 0, item.key);
    let next = 0;
    const order = [...full].map(key => visible.has(key) ? moved[next++] : key);
    if (parent) return { ...layout, childOrder: { ...layout.childOrder, [parent]: order } };
    return item.children ? { ...layout, groupOrder: order } : { ...layout, flatOrder: order };
  }

  return { boundaries, from, last, move };
}

export type MoveCommand = 'Move Up' | 'Move Down' | 'Move to Top' | 'Move to Bottom' | { before?: string };

export function applyRowMove(layout: RowLayout, rows: GridRow[], source: GridRow, command: MoveCommand): RowLayout {
  const index = rows.findIndex(row => row.key === source.key && !!row.children === !!source.children);
  if (index < 0) return layout;
  const { boundaries, from, last, move } = rowMove(rows, index);
  if (typeof command === 'object') {
    if (command.before === undefined) return move(layout, last);
    const anchor = boundaries.slice(0, -1).findIndex(i => rows[i].key === command.before);
    if (anchor < 0 || anchor === from) return layout;
    return move(layout, anchor > from ? anchor - 1 : anchor);
  }
  const to = { 'Move Up': from - 1, 'Move Down': from + 1, 'Move to Top': 0, 'Move to Bottom': last }[command];
  return move(layout, to);
}

export function resetRowOrder(layout: RowLayout) {
  if (layout.grouped) {
    if (!layout.groupOrder.length && !Object.keys(layout.childOrder).length) return layout;
    return { ...layout, groupOrder: [], childOrder: {} };
  }
  return layout.flatOrder.length ? { ...layout, flatOrder: [] } : layout;
}
