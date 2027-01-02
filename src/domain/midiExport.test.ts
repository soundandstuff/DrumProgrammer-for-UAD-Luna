import { expect, it } from 'vitest';
import { buildMidiExportFilename, buildMidiFile, type MidiExportNote } from './midiExport';

const kick = { name: 'Kick', note: 'C1', midi: 36, articulationId: 'kick', alternative: false };
const sourceMap = { id: 'kit', name: 'Kit', entries: [kick] };
const note: MidiExportNote = {
  id: 'a', clipId: 'clip', pitch: 36, channel: 9, startBeats: 0, durationBeats: 1, velocity: 90,
};
const options = { sourceMap, trackName: 'Drüms', notes: [note] };

function noteEvents(bytes: Uint8Array) {
  // These short track names use one length byte, followed by tempo and meter.
  const nameEnd = 26 + bytes[25];
  return [...bytes.slice(nameEnd + 7 + 8, -4)];
}

it('writes one Type 0 track at 480 PPQ with a UTF-8 name and end marker', () => {
  const { bytes } = buildMidiFile({ ...options, notes: [] });
  expect([...bytes.slice(0, 18)]).toEqual([
    77, 84, 104, 100, 0, 0, 0, 6, 0, 0, 0, 1, 1, 224, 77, 84, 114, 107,
  ]);
  expect(new DataView(bytes.buffer).getUint32(18)).toBe(bytes.length - 22);
  const name = new TextEncoder().encode('Drüms (Original)');
  expect([...bytes.slice(22, 26 + name.length)]).toEqual([0, 255, 3, name.length, ...name]);
  expect([...bytes.slice(-4)]).toEqual([0, 255, 47, 0]);
});

it('encodes tempo in microseconds and the meter denominator as an exponent', () => {
  const { bytes } = buildMidiFile({
    ...options, notes: [], bpm: 100, timeSignature: { numerator: 7, denominator: 8 },
  });
  expect([...bytes.slice(-19, -4)]).toEqual([
    0, 255, 81, 3, 0x09, 0x27, 0xc0, 0, 255, 88, 4, 7, 3, 24, 8,
  ]);
});

it('uses VLQ deltas and releases before retriggering at the same tick', () => {
  const { bytes } = buildMidiFile({ ...options, notes: [{ ...note, id: 'b', startBeats: 1 }, note] });
  expect(noteEvents(bytes)).toEqual([
    0, 0x99, 36, 90, 0x83, 0x60, 0x89, 36, 0,
    0, 0x99, 36, 90, 0x83, 0x60, 0x89, 36, 0,
  ]);
});

it('skips muted notes and clamps pitch, velocity, channel and duration', () => {
  const { bytes, exportedCount } = buildMidiFile({ ...options, notes: [
    { ...note, muted: true }, { ...note, id: 'b', pitch: 130, channel: 17, velocity: 0, durationBeats: 0 },
  ] });
  expect(exportedCount).toBe(1);
  expect(noteEvents(bytes)).toEqual([0, 0x91, 127, 1, 1, 0x81, 127, 0]);
});

it('shifts the first audible bar to bar 1 and preserves the pickup within it', () => {
  const { bytes } = buildMidiFile({
    ...options, notes: [{ ...note, muted: true }, { ...note, id: 'b', startBeats: 9.25 }],
    startAtBar1: true, barStartBeats: beats => Math.floor(beats / 4) * 4,
  });
  expect(noteEvents(bytes).slice(0, 2)).toEqual([0x84, 0x58]); // 600 ticks
});

it('derives the bar start from the time signature without a callback', () => {
  const shifted = (timeSignature?: { numerator: number; denominator: number }) => noteEvents(buildMidiFile({
    ...options, notes: [{ ...note, startBeats: 9.25 }], startAtBar1: true, timeSignature,
  }).bytes).slice(0, 2);
  expect(shifted()).toEqual([0x84, 0x58]); // 4/4: bar at beat 8, 600 ticks
  expect(shifted({ numerator: 6, denominator: 8 })).toEqual([0x78, 0x99]); // 6/8: bar at beat 9, 120 ticks
});

it('remaps only matched pitches and preserves edited pitches for the current map', () => {
  const targetMap = { id: 'other', name: 'Other', entries: [{ ...kick, midi: 40 }] };
  const notes = [note, { ...note, id: 'b', pitch: 77 }];
  const result = buildMidiFile({ ...options, notes, targetMap });
  expect(result.unmatchedCount).toBe(1);
  expect(noteEvents(result.bytes).slice(0, 8)).toEqual([0, 0x99, 40, 90, 0, 0x99, 77, 90]);
  const current = buildMidiFile({ ...options, notes, targetMap: sourceMap });
  expect(current.unmatchedCount).toBe(0);
  expect(noteEvents(current.bytes).slice(0, 8)).toEqual([0, 0x99, 36, 90, 0, 0x99, 77, 90]);
});

it('builds a safe filename from both names', () => {
  expect(buildMidiExportFilename(' Drums / A: ', 'Kit #2!')).toBe('drums-a-kit-2.mid');
});

function timedEvents(bytes: Uint8Array) {
  const raw = noteEvents(bytes);
  const out: { tick: number; off: boolean; pitch: number }[] = [];
  let tick = 0;
  for (let i = 0; i < raw.length;) {
    let delta = 0;
    while (raw[i] & 0x80) delta = (delta << 7) | (raw[i++] & 0x7f);
    delta = (delta << 7) | raw[i++];
    tick += delta;
    out.push({ tick, off: (raw[i] & 0xf0) === 0x80, pitch: raw[i + 1] });
    i += 3;
  }
  return out;
}

it.each([2, 3] as const)('ends exported %i-stroke drag notes before the next stroke at 120 BPM', count => {
  // 35 ms at 120 BPM is 0.07 beats, which is 33.6 ticks at 480 PPQ.
  const parent = 360 / 480;
  const strokes = Array.from({ length: count }, (_, i) => ({
    ...note, id: 'g' + i, pitch: 49, startBeats: parent - (count - i) * 0.07, durationBeats: 0.07,
  }));
  const { bytes } = buildMidiFile({ ...options, notes: [...strokes,
    { ...note, id: 'p', pitch: 49, startBeats: parent, durationBeats: 0.25 }] });
  const events = timedEvents(bytes);
  const open = new Map<number, number>();
  for (const e of events) {
    if (!e.off) {
      expect(open.get(e.pitch) ?? 0).toBe(0);
      open.set(e.pitch, 1);
    } else open.set(e.pitch, (open.get(e.pitch) ?? 0) - 1);
  }
  const ons = events.filter(e => !e.off).map(e => e.tick);
  const offs = events.filter(e => e.off).map(e => e.tick);
  expect(ons).toEqual(count === 2 ? [293, 326, 360] : [259, 293, 326, 360]);
  expect(offs.slice(0, count)).toEqual(ons.slice(1));
  for (let i = 1; i < events.length; i++)
    if (events[i].tick === events[i - 1].tick) expect(events[i - 1].off || !events[i].off).toBe(true);
});
