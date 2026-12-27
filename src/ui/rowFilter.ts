import type { DrumMap } from '../domain/types';

const names = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export function visibleRows(map: DrumMap, notes: readonly { pitch: number }[],
                            hideUnmapped = true, hideUnused = true) {
  const mapped = new Map(map.entries.map(entry => [entry.midi, entry.name]));
  const used = new Set(notes.map(note => note.pitch));
  const rows = [];
  for (let pitch = 127; pitch >= 0; pitch--) {
    const label = mapped.get(pitch);
    if (label ? hideUnused && !used.has(pitch) : hideUnmapped) continue;
    const name = label ?? names[pitch % 12] + (Math.floor(pitch / 12) - 2);
    rows.push({ pitch, name });
  }
  return rows;
}
