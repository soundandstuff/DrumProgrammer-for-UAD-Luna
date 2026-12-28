import { CsvError, parse } from 'csv-parse/browser/esm/sync';
import type { ArticulationId, DrumMap, DrumMapEntry } from './types';

const pitch: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

function yamahaMidi(note: string): number | null {
  const match = /^([A-Ga-g])([#b]?)(-?\d)$/.exec(note.trim());
  if (!match) return null;
  const [, letter, accidental, octave] = match;
  const offset = accidental === '#' ? 1 : accidental ? -1 : 0;
  return (Number(octave) + 2) * 12 + pitch[letter.toUpperCase()] + offset;
}

function entry(row: unknown, path: string, seen: Set<number>): DrumMapEntry {
  if (!row || typeof row !== 'object' || Array.isArray(row)) {
    throw new Error(`${path}: expected an entry object`);
  }
  const { name, note, midi } = row as Record<string, unknown>;
  if (typeof name !== 'string' || !name.trim()) {
    throw new Error(`${path}.name: expected a non-empty label`);
  }
  if (typeof midi !== 'number' || !Number.isInteger(midi) || midi < 0 || midi > 127) {
    throw new Error(`${path}.midi: expected an integer from 0 to 127`);
  }
  if (typeof note !== 'string' || yamahaMidi(note) !== midi) {
    throw new Error(`${path}.note: expected a Yamaha note matching MIDI ${midi} (C3 = 60)`);
  }
  if (seen.has(midi)) throw new Error(`${path}.midi: duplicate MIDI value ${midi}`);
  seen.add(midi);

  return drumMapEntry(name, note, midi);
}

export function drumMapEntry(name: string, note: string, midi: number): DrumMapEntry {
  const label = name.trim();
  const base = label.replace(/\s+Alternative$/, '');
  const articulationId = base.toLowerCase().replace(/\s+/g, ' ');
  return { name, note, midi, articulationId, alternative: base !== label };
}

type MapMetadata = Pick<DrumMap, 'id' | 'name' | 'vendor'>;

function metadata(value: unknown, path: string): MapMetadata {
  const { id, name, vendor } = (value ?? {}) as Record<string, unknown>;
  if (typeof id !== 'string' || !id.trim()) throw new Error(`${path}.id: expected a non-empty string`);
  if (typeof name !== 'string' || !name.trim()) throw new Error(`${path}.name: expected a non-empty string`);
  return typeof vendor === 'string' && vendor.trim() ? { id, name, vendor } : { id, name };
}

export function parseDrumMapCsv(text: string, info: MapMetadata): DrumMap {
  const identity = metadata(info, 'CSV metadata');
  let hasHeader = false;
  const lines = text.split('\n');
  const entries: DrumMapEntry[] = [];
  const seen = new Set<number>();
  let line = 1;
  try {
    parse(text, {
      bom: true,
      record_delimiter: ['\r\n', '\n'],
      relax_column_count: true,
      on_record(row: string[]) {
        const start = line;
        // Count embedded newlines before skipping blank records.
        line += row.join('').split('\n').length;
        if (row.length === 1 && !lines[start - 1].trim()) return null;
        if (!hasHeader) {
          if (row.length !== 3 || row.join(',') !== 'Name,Note,Midi Value') {
            throw new Error(`CSV line ${start}: expected Name,Note,Midi Value`);
          }
          hasHeader = true;
        } else {
          if (row.length !== 3) throw new Error(`CSV line ${start}: expected three fields`);
          const [name, note, value] = row;
          const midi = /^\d+$/.test(value.trim()) ? Number(value) : NaN;
          entries.push(entry({ name, note, midi }, `CSV line ${start}`, seen));
        }
        return null;
      },
    });
  } catch (error) {
    if (!(error instanceof CsvError)) throw error;
    throw new Error(`CSV line ${line}: invalid CSV quoting`, { cause: error });
  }
  if (!entries.length) throw new Error(`CSV line ${line}: expected at least one entry`);
  return { ...identity, entries };
}

export function parseDrumMapJson(text: string): DrumMap {
  let data: unknown;
  try {
    data = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch (error) {
    throw new Error(`JSON $: ${error}`);
  }
  const identity = metadata(data, 'JSON');
  if (!data || typeof data !== 'object' || !('entries' in data) ||
      !Array.isArray(data.entries) || !data.entries.length) {
    throw new Error('JSON entries: expected a non-empty array');
  }
  const seen = new Set<number>();
  return {
    ...identity,
    entries: data.entries.map((row, i) => entry(row, `JSON entries[${i}]`, seen)),
  };
}

export function preferredMidi(map: DrumMap, id: ArticulationId): number | undefined {
  const matches = map.entries.filter(entry => entry.articulationId === id);
  return (matches.find(entry => !entry.alternative) ?? matches[0])?.midi;
}
