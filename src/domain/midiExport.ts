import { canonicalizeNotes, planRemap, type RawNote } from './remapper';
import type { DrumMap } from './types';

export interface MidiExportNote extends RawNote {
  muted?: boolean;
  ownMuted?: boolean;
}

export interface MidiExportOptions {
  notes: readonly MidiExportNote[];
  trackName: string;
  sourceMap: DrumMap;
  targetMap?: DrumMap | null;
  bpm?: number;
  timeSignature?: { numerator: number; denominator: number };
  startAtBar1?: boolean;
  barStartBeats?: (beats: number) => number;
}

export interface MidiExportResult {
  bytes: Uint8Array;
  exportedCount: number;
  unmatchedCount: number;
  targetName: string;
}

const ppq = 480;

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, Math.round(value)));
}

function writeVlq(track: number[], value: number) {
  if (!Number.isInteger(value) || value < 0 || value > 0x0fffffff) {
    throw new RangeError('MIDI variable-length value out of range');
  }
  const bytes = [value & 0x7f];
  while (value >>= 7) bytes.unshift(0x80 | (value & 0x7f));
  track.push(...bytes);
}

export function buildMidiFile(options: MidiExportOptions): MidiExportResult {
  const { sourceMap, targetMap, trackName, bpm = 120 } = options;
  const notes = options.notes.filter(note => !(note.ownMuted ?? note.muted));
  const pitches = new Map<string, number>();
  let unmatchedCount = 0;
  if (targetMap && targetMap.id !== sourceMap.id) {
    const plan = planRemap(canonicalizeNotes(notes, sourceMap), targetMap);
    for (const { noteId, midi } of plan.assignments) pitches.set(noteId, midi);
    unmatchedCount = notes.length - plan.assignments.length;
  }

  const { numerator, denominator } = options.timeSignature ?? { numerator: 4, denominator: 4 };
  const denomExp = Number.isInteger(denominator) && denominator > 0 && (denominator & (denominator - 1)) === 0
    ? Math.log2(denominator) : 2;
  const beatsPerBar = Math.max(1, Math.round(Number.isFinite(numerator) ? numerator : 4)) * 4 / 2 ** denomExp;
  const barStartBeats = options.barStartBeats ?? ((beats: number) => Math.floor(beats / beatsPerBar) * beatsPerBar);

  let offset = 0;
  if (options.startAtBar1 && notes.length) {
    const earliest = notes.reduce((start, note) => Math.min(start, note.startBeats), Infinity);
    offset = Math.max(0, barStartBeats(earliest));
  }

  const targetName = targetMap?.name ?? 'Original';
  const name = new TextEncoder().encode(`${trackName} (${targetName})`);
  const track = [0, 0xff, 0x03];
  writeVlq(track, name.length);
  for (const byte of name) track.push(byte);

  const safeBpm = Number.isFinite(bpm) && bpm > 0 ? bpm : 120;
  const tempo = clamp(60_000_000 / safeBpm, 1, 0xffffff);
  track.push(0, 0xff, 0x51, 3, tempo >> 16, (tempo >> 8) & 255, tempo & 255);
  track.push(0, 0xff, 0x58, 4, clamp(Number.isFinite(numerator) ? numerator : 4, 1, 255), clamp(denomExp, 0, 7), 24, 8);

  const events = notes.flatMap(note => {
    const start = Math.round(Math.max(0, note.startBeats - offset) * ppq);
    const end = start + Math.max(1, Math.round(note.durationBeats * ppq));
    const channel = note.channel & 0x0f;
    const pitch = clamp(pitches.get(note.id) ?? note.pitch, 0, 127);
    return [
      { tick: start, status: 0x90 | channel, pitch, velocity: clamp(note.velocity, 1, 127) },
      { tick: end, status: 0x80 | channel, pitch, velocity: 0 },
    ];
  });
  // At a shared tick, release old notes before retriggering them.
  events.sort((a, b) => a.tick - b.tick || a.status - b.status);
  let previous = 0;
  for (const event of events) {
    writeVlq(track, event.tick - previous);
    track.push(event.status, event.pitch, event.velocity);
    previous = event.tick;
  }
  track.push(0, 0xff, 0x2f, 0);

  const bytes = new Uint8Array(22 + track.length);
  bytes.set([
    0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, ppq >> 8, ppq & 255,
    0x4d, 0x54, 0x72, 0x6b,
  ]);
  new DataView(bytes.buffer).setUint32(18, track.length);
  bytes.set(track, 22);
  return { bytes, exportedCount: notes.length, unmatchedCount, targetName };
}

export function buildMidiExportFilename(trackName: string, targetName: string): string {
  const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return `${slug(trackName) || 'track'}-${slug(targetName) || 'original'}.mid`;
}
