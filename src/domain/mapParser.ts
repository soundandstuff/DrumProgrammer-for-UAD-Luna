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

export function serializeDrumMapJson(map: DrumMap) {
  return JSON.stringify(map, null, 2);
}

export function serializeDrumMapCsv(map: DrumMap) {
  const quote = (value: string) => /[",\r\n]/.test(value) ? '"' + value.replaceAll('"', '""') + '"' : value;
  return ['Name,Note,Midi Value', ...map.entries.map(({ name, note, midi }) =>
    [quote(name), quote(note), midi].join(','))].join('\r\n');
}

export function serializeDrumMapBundle(maps: readonly DrumMap[]) {
  return JSON.stringify({ version: 1, maps }, null, 2);
}

function readJson(text: string): unknown {
  try {
    return JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch (error) {
    throw new Error(`JSON $: ${error}`);
  }
}

export function parseDrumMapBundle(text: string): DrumMap[] {
  let data = readJson(text);
  if (data && typeof data === 'object' && 'maps' in data) {
    if (!('version' in data) || data.version !== 1 || !Array.isArray(data.maps))
      throw new Error('Expected a version 1 drum map bundle');
    data = data.maps;
  }
  if (!Array.isArray(data)) return [parseMap(data)];
  if (!data.length) throw new Error('Empty drum map bundle');
  return data.map(parseMap);
}

export function parseDrumMapJson(text: string) {
  return parseMap(readJson(text));
}

export function normalizeTags(tags: unknown): string[] {
  const unique = new Map<string, string>();
  if (Array.isArray(tags)) {
    for (const value of tags) {
      const tag = typeof value === 'string' ? value.trim() : '';
      if (tag && !unique.has(tag.toLowerCase())) unique.set(tag.toLowerCase(), tag);
    }
  }
  return [...unique.values()];
}

function parseMap(data: unknown): DrumMap {
  const identity = metadata(data, 'JSON');
  if (!data || typeof data !== 'object' || !('entries' in data) ||
      !Array.isArray(data.entries) || !data.entries.length) {
    throw new Error('JSON entries: expected a non-empty array');
  }
  const seen = new Set<number>();
  return {
    ...identity,
    ...('userPreset' in data && data.userPreset === true && { userPreset: true }),
    ...('tags' in data && { tags: normalizeTags(data.tags) }),
    entries: data.entries.map((row, i) => entry(row, `JSON entries[${i}]`, seen)),
  };
}

export function preferredMidi(map: DrumMap, id: ArticulationId): number | undefined {
  const matches = map.entries.filter(entry => entry.articulationId === id);
  return (matches.find(entry => !entry.alternative) ?? matches[0])?.midi;
}

const noteNames = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export function midiToYamahaNote(midi: number): string {
  return noteNames[midi % 12] + (Math.floor(midi / 12) - 2);
}

function mlDrumsName(key: string): string {
  return key.replace(/^Crash3Midi/, 'Crash3')
    .replace(/([a-z])([A-Z]|\d+)/g, '$1 $2')
    .replace(/(\d|[LR])(?=[A-Z])/g, '$1 ')
    .replace(/^Hihat (Tip|Edge)/, 'Hihat Closed $1')
    .replace(/^Hihat/, 'Hi-Hat')
    .replace('Semi Open', 'Semi-Open')
    .replace('EKit', 'E-Kit');
}

function attributes(tag: string) {
  return Object.fromEntries(Array.from(tag.matchAll(/\s([\w:-]+)\s*=\s*(["'])(.*?)\2/gs),
    match => [match[1], match[3]]));
}

function decodeXml(text: string) {
  const entities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
  return text.replace(/&(amp|lt|gt|quot|apos|#\d+|#x[\da-fA-F]+);/g, (_, key: string) =>
    entities[key] ?? String.fromCodePoint(Number(key.slice(1).replace(/^x/, '0x'))));
}

export function parseMlDrumsMpreset(text: string, info: { id: string; name?: string; vendor?: string }): DrumMap {
  const xml = text.replace(/<!--[\s\S]*?-->/g, '').trim();
  const root = /^(?:<\?xml\s[^?]*\?>\s*)?<root(?=\s|>)([^>]*)>([\s\S]*)<\/root\s*>$/.exec(xml);
  if (!root) throw new Error('Expected an ML Drums preset with a <root> element');
  const name = decodeXml(attributes(root[1]).presetName ?? '').trim() || info.name || 'ML Drums';
  const identity = metadata({ id: info.id, name, vendor: info.vendor ?? 'ML Sound Lab' }, 'ML Drums');
  const keys = new Map<number, { name: string; second: boolean }>();
  const primary = new Set<string>();
  for (const [tag] of root[2].matchAll(/<PARAM\s[^>]*>/g)) {
    const { id, value } = attributes(tag);
    const match = /^midikey___0([A-Za-z][A-Za-z0-9]*)([12])Key$/.exec(id);
    if (!match || !/^\d+(?:\.0+)?$/.test(value?.trim())) continue;
    const midi = Number(value);
    if (midi > 127 || keys.has(midi)) continue;
    const name = mlDrumsName(match[1]);
    const second = match[2] === '2';
    if (!second) primary.add(name);
    keys.set(midi, { name, second });
  }
  if (!keys.size) throw new Error('ML Drums preset has no valid midikey___0 entries');
  const entries = Array.from(keys, ([midi, { name, second }]) => {
    const label = second && primary.has(name) ? name + ' Alternative' : name;
    return drumMapEntry(label, midiToYamahaNote(midi), midi);
  });
  return { ...identity, entries };
}
