import { clipAt, planInsert, type Bounds, type ClipDraft, type Hit, type PasteHit } from './noteEditing';
import { canonicalizeNotes, initialDecision, planRemap, sourceKey, type RawNote } from './remapper';
import { LUNA_TICKS_PER_BEAT as beat } from './transform';
import type { DrumMap, TrackDocument } from './types';

export const MAX_MIDI_IMPORT_BYTES = 5 * 1024 * 1024;
export type ParsedMidiNote = Omit<RawNote, 'id' | 'clipId'>;
export type MidiImportStream = {
  key: string; trackIndex: number; channel: number; name: string; notes: ParsedMidiNote[];
};
export type ParsedMidiFile = {
  name: string; format: number; ppq: number; ignoredEventCount: number; streams: MidiImportStream[];
};

function trackName(bytes: Uint8Array) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { return new TextDecoder('latin1').decode(bytes); }
}

export function parseMidiFile(bytes: Uint8Array, name = ''): ParsedMidiFile {
  if (bytes.length > MAX_MIDI_IMPORT_BYTES) throw new Error('MIDI file exceeds the 5 MB limit');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  let offset = 0, limit = bytes.length;
  function take(size: number) {
    if (offset + size > limit) throw new Error('Truncated MIDI file');
    offset += size;
    return offset - size;
  }
  const byte = () => bytes[take(1)];
  const word = () => view.getUint16(take(2));
  function chunk(tag: string) {
    if (String.fromCharCode(byte(), byte(), byte(), byte()) !== tag) throw new Error('Expected MIDI ' + tag);
    const size = view.getUint32(take(4));
    if (offset + size > bytes.length) throw new Error('Truncated MIDI ' + tag);
    return offset + size;
  }
  function vlq() {
    let value = 0;
    for (let i = 0; i < 4; i++) {
      const b = byte();
      value = value * 128 + (b & 127);
      if (b < 128) return value;
    }
    throw new Error('Invalid MIDI variable-length value');
  }

  const headerEnd = chunk('MThd');
  if (headerEnd - offset < 6) throw new Error('Invalid MIDI header length');
  const format = word(), tracks = word(), ppq = word();
  if (format > 1) throw new Error(`MIDI format ${format} is not supported; use Type 0 or Type 1`);
  if (!ppq || (ppq & 0x8000)) throw new Error('SMPTE MIDI timing is not supported; use PPQ timing');
  offset = headerEnd;
  const streams: MidiImportStream[] = [];
  let ignoredEventCount = 0;
  for (let trackIndex = 0; trackIndex < tracks; trackIndex++) {
    limit = chunk('MTrk');
    const channels = new Map<number, ParsedMidiNote[]>();
    const pending = new Map<number, { notes: ParsedMidiNote[]; head: number }>();
    let tick = 0, running = 0, label = '';
    function finish(note: ParsedMidiNote, unclosed = false) {
      const length = tick - Math.round(note.startBeats * ppq);
      note.durationBeats = unclosed && !length ? 0.25 : Math.max(1, length) / ppq;
    }
    while (offset < limit) {
      tick += vlq();
      if (offset >= limit) throw new Error('Truncated MIDI track');
      const status = bytes[offset] >= 128 ? byte() : running;
      running = status < 0xf0 ? status : 0;
      if (status === 0xff || status === 0xf0 || status === 0xf7) {
        const type = status === 0xff ? byte() : -1;
        const start = take(vlq());
        if (type === 0x2f) break;
        if (type === 3) label = trackName(bytes.subarray(start, offset));
        else ignoredEventCount++;
        continue;
      }
      if (!running) throw new Error('Invalid MIDI status');
      const kind = status >> 4, channel = status & 15;
      const pitch = byte(), velocity = kind === 12 || kind === 13 ? 0 : byte();
      if (pitch > 127 || velocity > 127) throw new Error('Invalid MIDI data byte');
      const key = channel * 128 + pitch;
      const queue = pending.get(key);
      if (kind === 9 && velocity) {
        const note = { pitch, velocity, channel, startBeats: tick / ppq, durationBeats: 0 };
        if (!channels.has(channel)) channels.set(channel, []);
        channels.get(channel)!.push(note);
        if (queue) queue.notes.push(note);
        else pending.set(key, { notes: [note], head: 0 });
      } else if (kind === 8 || kind === 9) {
        if (queue) {
          finish(queue.notes[queue.head++]);
          if (queue.head === queue.notes.length) pending.delete(key);
        }
      } else ignoredEventCount++;
    }
    for (const { notes, head } of pending.values()) {
      for (let i = head; i < notes.length; i++) finish(notes[i], true);
    }
    for (const [channel, notes] of channels)
      streams.push({ key: `${trackIndex}:${channel}`, trackIndex, channel, name: label, notes });
    offset = limit;
    limit = bytes.length;
  }
  if (!streams.length) throw new Error('MIDI file contains no notes');
  return { name, format, ppq, streams, ignoredEventCount };
}

export function defaultStreamKeys(streams: readonly MidiImportStream[]) {
  const drums = streams.filter(s => s.channel === 9);
  return (drums.length ? drums : streams).map(s => s.key);
}

type ImportInput = {
  notes: readonly ParsedMidiNote[]; sourceMap: DrumMap; targetMap: DrumMap; startTick: number;
  channelMode: 'track' | 'file'; trackChannel: number; existing: readonly Hit[]; bounds: Bounds;
  draft?: ClipDraft; resolveGap?: (fromBeats: number, toBeats: number) => ClipDraft;
  decisions?: TrackDocument['decisions'];
};

export function planMidiImport(input: ImportInput) {
  const { notes, sourceMap, targetMap, startTick, existing, bounds, draft } = input;
  const canonical = canonicalizeNotes(notes.map((n, i) => ({ ...n, id: String(i), clipId: '' })), sourceMap);
  const { assignments, unmatched } = planRemap(canonical, targetMap);
  const rows = new Map(targetMap.entries.map(row => [row.midi, row.articulationId]));
  const hits: PasteHit[] = canonical.map(n => ({
    absoluteTick: startTick + Math.round(n.baseStartBeats * beat),
    pitch: n.originalMidi, articulationId: n.articulationId, userMuted: false,
    durationBeats: n.durationBeats, velocity: n.baseVelocity,
    channel: input.channelMode === 'track' ? input.trackChannel : n.channel,
  }));
  function assign(hit: PasteHit, midi: number) {
    hit.pitch = midi;
    hit.articulationId = rows.get(midi) ?? null;
  }
  for (const { noteId, midi } of assignments) assign(hits[Number(noteId)], midi);
  const choices = new Map(input.decisions?.filter(d => d.targetMapId === targetMap.id)
    .map(d => [sourceKey(d.source), d.decision]));
  for (const group of unmatched) {
    const choice = choices.get(sourceKey(group.source)) ?? initialDecision(group);
    for (const id of group.noteIds) {
      const hit = hits[Number(id)];
      if (choice.kind === 'redirect') assign(hit, choice.midi);
      hit.userMuted = choice.kind === 'mute';
      hit.exactPitch = hit.pitch;
    }
  }

  const summary = { canonical, unmatched, totalCount: hits.length, matchedCount: assignments.length,
    unmatchedCount: hits.length - assignments.length };
  try {
    let from = Infinity, to = -Infinity, end = -Infinity;
    for (const { absoluteTick, durationBeats } of hits) {
      if (!clipAt(bounds, absoluteTick / beat)) {
        from = Math.min(from, absoluteTick);
        to = Math.max(to, absoluteTick);
        end = Math.max(end, absoluteTick + Math.max(1, Math.round(durationBeats * beat)) - 1);
      }
    }
    let gap: ClipDraft | undefined;
    if (from <= to) {
      if (draft && (from < draft.startTick || to >= draft.stopTick))
        throw new Error('Import falls outside the draft. Cancel the draft first');
      gap = draft ?? input.resolveGap?.(from / beat, end / beat);
      if (!gap) throw new Error('Import needs one free range of whole bars');
    }
    const edit = { kind: 'paste' as const, hits, draft: gap };
    const { fresh } = planInsert(edit, existing, bounds);
    return { ...summary, collisionCount: hits.length - fresh.length, edit, error: undefined };
  } catch (error) {
    return { ...summary, collisionCount: 0, edit: undefined, error: error instanceof Error ? error.message : String(error) };
  }
}
