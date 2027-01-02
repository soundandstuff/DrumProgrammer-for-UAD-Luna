import { LUNA_TICKS_PER_BEAT as beat, prepareTransform, type RenderedNote } from './transform';
import type { CanonicalNote, TrackDocument } from './types';

export type ClipBounds = {
  id: string;
  absoluteStart: number;
  lengthBeats: number;
  active: boolean;
  layer: number;
};
export type Bounds = ReadonlyMap<string, ClipBounds>;
export type ClipDraft = {
  id: string;
  trackId: string;
  playlistId: string;
  startTick: number;
  stopTick: number;
};

export function draftBounds(draft: ClipDraft): Bounds {
  const { startTick, stopTick } = draft;
  return new Map([[draft.id, {
    id: draft.id, absoluteStart: startTick / beat, lengthBeats: (stopTick - startTick) / beat,
    active: true, layer: 0,
  }]]);
}

export type PasteHit = {
  sourceId?: string; link?: CanonicalNote['link'];
  absoluteTick: number; pitch: number; articulationId: string | null; velocity: number;
  durationBeats: number; channel: number; userMuted: boolean; exactPitch?: number;
};

export type NoteEdit =
  | { kind: 'paste'; hits: PasteHit[]; draft?: ClipDraft }
  | { kind: 'move'; pitches: Map<string, number>; deltaBeats: number }
  | { kind: 'articulation'; pitches: Map<string, number> }
  | { kind: 'insert'; draft?: ClipDraft; beats: number[]; pitch: number; velocity: number; durationBeats: number }
  | { kind: 'delete'; noteIds: string[] }
  | { kind: 'nudge'; noteIds: string[]; deltaBeats: number };

export type Hit = RenderedNote & { pitch: number };
const ticks = (beats: number) => Math.round(beats * beat);
export const position = (clipId: string, pitch: number, tick: number) => [clipId, pitch, tick].join(':');

export function inClip(note: RenderedNote, bounds: Bounds) {
  const clip = bounds.get(note.clipId);
  return !!clip && note.tick >= 0 && note.tick < ticks(clip.lengthBeats);
}

export function editable(note: RenderedNote, bounds: Bounds) {
  return note.durationBeats > 0 && inClip(note, bounds);
}

export function clipAt(bounds: Bounds, absoluteBeat: number) {
  if (!Number.isFinite(absoluteBeat)) return;
  let best: ClipBounds | undefined;
  for (const clip of bounds.values()) {
    const tick = ticks(absoluteBeat) - ticks(clip.absoluteStart);
    if (!clip.active || tick < 0 || tick >= ticks(clip.lengthBeats)) continue;
    if (!best || clip.layer > best.layer ||
        (clip.layer === best.layer && clip.lengthBeats < best.lengthBeats)) best = clip;
  }
  return best;
}

export function editTransforms(doc: TrackDocument, removed?: Set<string>) {
  const transforms = structuredClone(doc.transforms);
  for (const entry of transforms) {
    if ((entry.humanize?.maxVelocityChange ?? 0) < 0)
      entry.meanVelocity ??= prepareTransform(entry, doc.notes).humanize!.meanVelocity;
    if (removed && entry.scope.kind === 'selection')
      entry.scope.noteIds = entry.scope.noteIds.filter(id => !removed.has(id));
  }
  const retained = transforms.filter(({ scope }) => scope.kind !== 'selection' || scope.noteIds.length);
  if (!removed) return retained;
  // Deletion can make different selections identical. Keep the latest setting
  // at its own position to preserve precedence over intervening transforms.
  const seen = new Set<string>();
  const result: typeof retained = [];
  for (let i = retained.length - 1; i >= 0; i--) {
    const entry = retained[i];
    if (entry.scope.kind === 'selection') {
      const key = JSON.stringify([!!entry.quantize, [...new Set(entry.scope.noteIds)].sort()]);
      if (seen.has(key)) continue;
      seen.add(key);
    }
    result.push(entry);
  }
  return result.reverse();
}

export function trackChannel(notes: readonly Hit[], bounds: Bounds) {
  const channels = Array<number>(16).fill(0);
  for (const note of notes) if (editable(note, bounds)) channels[note.channel]++;
  return channels.indexOf(Math.max(...channels));
}

export function planInsert(edit: Extract<NoteEdit, { kind: 'insert' | 'paste' }>, notes: readonly Hit[], bounds: Bounds) {
  const occupied = new Map(notes.map(note => [position(note.clipId, note.pitch, note.tick), note]));
  const channel = edit.kind === 'insert' ? trackChannel(notes, bounds) : 0;
  const hits: PasteHit[] = edit.kind === 'paste' ? edit.hits : edit.beats.map(absolute => ({
    absoluteTick: ticks(absolute), channel, articulationId: null, userMuted: false, pitch: edit.pitch,
    velocity: edit.velocity, durationBeats: edit.durationBeats,
  }));
  const existing = new Set<string>();
  const added = new Set<string>();
  const fresh = [];
  const sources: PasteHit[] = [];
  const targets = edit.draft ? new Map([...(edit.kind === 'paste' ? bounds : []), ...draftBounds(edit.draft)]) : bounds;
  for (const hit of hits) {
    const { pitch, velocity, durationBeats, absoluteTick } = hit;
    if (!Number.isInteger(velocity) || velocity < 1 || velocity > 127)
      throw new RangeError('Velocity must be an integer from 1 to 127');
    if (!Number.isInteger(pitch) || pitch < 0 || pitch > 127 || !Number.isFinite(durationBeats))
      throw new RangeError('Invalid hit pitch or duration');
    const clip = clipAt(targets, absoluteTick / beat);
    if (!clip) {
      if (edit.kind === 'paste') throw new Error('Paste needs a clip at every target position');
      continue;
    }
    const tick = absoluteTick - ticks(clip.absoluteStart);
    const key = position(clip.id, pitch, tick);
    const other = occupied.get(key);
    if (other && editable(other, bounds)) existing.add(other.id);
    if (other || added.has(key)) continue;
    added.add(key);
    const requested = Math.max(1, ticks(durationBeats));
    const length = edit.kind === 'paste' ? requested : Math.min(ticks(clip.lengthBeats) - tick, requested);
    sources.push(hit);
    fresh.push({ clipId: clip.id, baseStartBeats: tick / beat, durationBeats: length / beat,
      originalMidi: pitch, channel: hit.channel, baseVelocity: velocity, userMuted: hit.userMuted,
      articulationId: hit.articulationId, ...(hit.exactPitch != null && { exactPitch: pitch }) });
  }
  return { existing, fresh, sources };
}

export function planNudge(notes: Hit[], ids: Set<string>, deltaBeats: number, bounds: Bounds) {
  let delta = ticks(deltaBeats);
  if (!Number.isSafeInteger(delta)) throw new RangeError('Invalid nudge distance');
  const occupied = new Set<string>();
  for (const note of notes) {
    if (!ids.has(note.id)) {
      occupied.add(position(note.clipId, note.pitch, note.tick));
      continue;
    }
    const last = ticks(bounds.get(note.clipId)!.lengthBeats) - 1;
    delta = Math.max(-note.tick, Math.min(delta, last - note.tick));
  }
  const starts = new Map<string, number>();
  if (!delta) return starts;
  for (const note of notes) {
    if (!ids.has(note.id)) continue;
    const tick = note.tick + delta;
    const key = position(note.clipId, note.pitch, tick);
    if (occupied.has(key)) throw new Error('Nudge would overlap another hit');
    occupied.add(key);
    starts.set(note.id, tick / beat);
  }
  return starts;
}

type Span = { id: string; clipId: string; channel: number; pitch: number; tick: number; durationBeats: number };

function overlaps(notes: readonly Span[]) {
  const pairs = new Set<string>();
  const lanes = new Map<string, Span[]>();
  for (const n of notes) {
    if (!(n.durationBeats > 0)) continue;
    const key = [n.clipId, n.channel, n.pitch].join(':');
    if (!lanes.has(key)) lanes.set(key, []);
    lanes.get(key)!.push(n);
  }
  for (const lane of lanes.values()) {
    lane.sort((a, b) => a.tick - b.tick);
    for (let i = 0; i < lane.length; i++) {
      const end = lane[i].tick + Math.max(1, ticks(lane[i].durationBeats));
      // Hits starting together are simultaneous, not overlapping; existing rules handle them.
      for (let j = i + 1; j < lane.length && lane[j].tick < end; j++)
        if (lane[j].tick !== lane[i].tick) pairs.add([lane[i].id, lane[j].id].sort().join(':'));
    }
  }
  return pairs;
}

// True when the edit creates a same-pitch overlap that did not exist before it.
export function introducesOverlap(before: readonly Span[], after: readonly Span[]) {
  const existing = overlaps(before);
  return [...overlaps(after)].some(pair => !existing.has(pair));
}
