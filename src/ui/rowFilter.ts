import type { DrumMap } from '../domain/types';

const names = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export function visibleRows(map: DrumMap, notes: readonly { pitch: number }[],
                            hideUnmapped = true, hideUnused = true) {
  const mapped = new Map(map.entries.map(entry => [entry.midi, entry]));
  const used = new Set(notes.map(note => note.pitch));
  const rows = [];
  for (let pitch = 127; pitch >= 0; pitch--) {
    const entry = mapped.get(pitch);
    if (entry ? hideUnused && !used.has(pitch) : hideUnmapped) continue;
    const name = entry?.name ?? names[pitch % 12] + (Math.floor(pitch / 12) - 2);
    const key = entry
      ? `articulation:${entry.articulationId}${entry.alternative ? ':alternative' : ''}`
      : `pitch:${pitch}`;
    rows.push({ pitch, name, key });
  }
  return rows;
}
