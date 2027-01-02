import type { DrumMap } from './types';

export interface RowLayout {
  grouped: boolean;
  showLengths?: boolean;
  lengthRows?: string[]; // Exceptions to showLengths
  flatOrder: string[];
  groupOrder: string[];
  childOrder: Record<string, string[]>;
  collapsed: string[];
}

export function parseRowLayout(raw: unknown): RowLayout {
  const keys = (value: unknown) => Array.isArray(value) && value.every(key => typeof key === 'string');
  if (typeof raw === 'string') {
    try {
      const layout = JSON.parse(raw);
      if (typeof layout?.grouped === 'boolean' && keys(layout.flatOrder) && keys(layout.groupOrder)
          && (layout.showLengths === undefined || typeof layout.showLengths === 'boolean')
          && (layout.lengthRows === undefined || keys(layout.lengthRows))
          && keys(layout.collapsed) && layout.childOrder && typeof layout.childOrder === 'object'
          && !Array.isArray(layout.childOrder) && Object.values(layout.childOrder).every(keys)) return layout;
    } catch { /* Ignore malformed session data. */ }
  }
  return { grouped: false, flatOrder: [], groupOrder: [], childOrder: {}, collapsed: [] };
}

export function mappedRows(map: DrumMap) {
  // Assign keys in map order before filtering so hidden rows keep their place.
  const occurrences = new Map<string, number>();
  return new Map(map.entries.map(({ midi, name, articulationId, alternative }) => {
    const base = `articulation:${articulationId}${alternative ? ':alternative' : ''}`;
    const count = (occurrences.get(base) ?? 0) + 1;
    occurrences.set(base, count);
    const key = count === 1 ? base : `occurrence:${count}:${base}`;
    return [midi, { name, key }];
  }));
}
