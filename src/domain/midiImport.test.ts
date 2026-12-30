import { expect, it } from 'vitest';
import { smf } from '../../tests/smf';
import { getBuiltInMap } from './builtInMaps';
import { defaultStreamKeys, MAX_MIDI_IMPORT_BYTES, parseMidiFile, planMidiImport } from './midiImport';
import { LUNA_TICKS_PER_BEAT as beat } from './transform';

it('preserves Type 0 silence and pairs overlapping running-status notes FIFO', () => {
  const file = parseMidiFile(smf(0, [
    0, 255, 3, 3, 75, 105, 116, 0, 0xc0, 4, 0, 0xb0, 1, 2, 0, 0xf0, 1, 247,
    0x81, 72, 0x92, 36, 90, 10, 36, 80, 10, 36, 0, 20, 0x82, 36, 64,
  ]));
  expect(file).toMatchObject({ format: 0, ppq: 100, ignoredEventCount: 3, streams: [
    { name: 'Kit', channel: 2, notes: [
      { startBeats: 2, durationBeats: 0.2, velocity: 90 },
      { startBeats: 2.1, durationBeats: 0.3, velocity: 80 },
    ] },
  ] });
});

it('selects only Channel 10 across Type 1 tracks and closes dangling notes', () => {
  const { streams } = parseMidiFile(smf(1, [0, 0x90, 40, 70, 50, 0x99, 38, 90], [0, 0x99, 36, 90]));
  expect(defaultStreamKeys(streams)).toEqual([streams[1].key, streams[2].key]);
  expect(streams.map(s => s.notes[0].durationBeats)).toEqual([0.5, 0.25, 0.25]);
});

it('rejects unsupported, oversized and empty files', () => {
  const smpte = smf(0, []);
  smpte[12] = 128;
  expect(() => parseMidiFile(smf(2, []))).toThrow(/format 2/);
  expect(() => parseMidiFile(smpte)).toThrow(/SMPTE/);
  expect(() => parseMidiFile(new Uint8Array(MAX_MIDI_IMPORT_BYTES + 1))).toThrow(/5 MB/);
  expect(() => parseMidiFile(smf(0, []))).toThrow(/no notes/);
  expect(() => parseMidiFile(new Uint8Array())).toThrow(/Truncated/);
});

it('maps to target rows, previews collisions and applies local choices with either channel mode', () => {
  const sourceMap = getBuiltInMap('gm')!;
  const targetMap = { ...sourceMap, entries: sourceMap.entries.filter(e => [36, 38].includes(e.midi)) };
  const notes = [35, 37, 120, 121, 122].map(pitch =>
    ({ pitch, channel: 4, velocity: 80, startBeats: 0.5, durationBeats: 0.1 }));
  const bounds = new Map([['c', { id: 'c', absoluteStart: 0, lengthBeats: 4, active: true, layer: 0 }]]);
  const input = { sourceMap, targetMap, notes, bounds, existing: [], startTick: beat, trackChannel: 9 };
  const first = planMidiImport({ ...input, channelMode: 'track' });
  expect(first).toMatchObject({ matchedCount: 1, unmatchedCount: 4 });
  expect(first.edit!.hits[1]).toMatchObject({ pitch: 38, exactPitch: 38, channel: 9 });
  const choices = [{ kind: 'redirect', midi: 36 }, { kind: 'mute' }, { kind: 'keep' }] as const;
  const plan = planMidiImport({ ...input, channelMode: 'file', decisions: choices.map((decision, i) =>
    ({ decision, source: first.unmatched[i + 1].source, targetMapId: targetMap.id })) });
  expect(plan.collisionCount).toBe(1);
  expect(plan.edit!.hits).toMatchObject([
    { pitch: 36, articulationId: 'kick', absoluteTick: 1.5 * beat, channel: 4 }, { pitch: 38 },
    { pitch: 36, exactPitch: 36, articulationId: 'kick' }, { userMuted: true, exactPitch: 121 },
    { userMuted: false, exactPitch: 122 },
  ]);
  expect(planMidiImport({ ...input, channelMode: 'file', bounds: new Map(),
    resolveGap: () => { throw new Error('Overlap'); } }).error).toBe('Overlap');
});

it('sizes a new clip range to cover notes crossing the final bar boundary', () => {
  const map = getBuiltInMap('gm')!;
  const ranges: number[][] = [];
  planMidiImport({ sourceMap: map, targetMap: map, startTick: 0, channelMode: 'track', trackChannel: 9,
    existing: [], bounds: new Map(), notes: [{ pitch: 36, channel: 9, velocity: 90, startBeats: 3, durationBeats: 2 }],
    resolveGap: (from, to) => { ranges.push([from, to]); throw new Error('stop'); } });
  expect(ranges).toEqual([[3, 5 - 1 / beat]]);
});
