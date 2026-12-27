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
