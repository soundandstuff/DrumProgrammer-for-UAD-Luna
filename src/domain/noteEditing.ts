import { LUNA_TICKS_PER_BEAT as beat, prepareTransform, type RenderedNote } from './transform';
import type { TrackDocument } from './types';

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

export type NoteEdit =
  | { kind: 'insert'; draft?: ClipDraft; beats: number[]; pitch: number; velocity: number; durationBeats: number }
  | { kind: 'delete'; noteIds: string[] }
  | { kind: 'nudge'; noteIds: string[]; deltaBeats: number };

type Hit = RenderedNote & { pitch: number };
const ticks = (beats: number) => Math.round(beats * beat);
const position = (clipId: string, pitch: number, tick: number) => [clipId, pitch, tick].join(':');

export function editable(note: RenderedNote, bounds: Bounds) {
  const clip = bounds.get(note.clipId);
  return !!clip && note.durationBeats > 0 && note.tick >= 0 && note.tick < ticks(clip.lengthBeats);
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

export function planInsert(edit: Extract<NoteEdit, { kind: 'insert' }>, notes: Hit[], bounds: Bounds) {
  const { pitch, velocity, durationBeats } = edit;
  if (!Number.isInteger(velocity) || velocity < 1 || velocity > 127)
    throw new RangeError('Velocity must be an integer from 1 to 127');
  if (!Number.isInteger(pitch) || pitch < 0 || pitch > 127 || !Number.isFinite(durationBeats))
    throw new RangeError('Invalid hit pitch or duration');
  const channels = Array<number>(16).fill(0);
  const occupied = new Map<string, Hit>();
  for (const note of notes) {
    channels[note.channel]++;
    occupied.set(position(note.clipId, note.pitch, note.tick), note);
  }
  const channel = channels.indexOf(Math.max(...channels));
  const existing = new Set<string>();
  const added = new Map<string, { clipId: string; baseStartBeats: number; durationBeats: number }>();
  for (const absolute of edit.beats) {
    const clip = clipAt(bounds, absolute);
    if (!clip) continue;
    const tick = ticks(absolute) - ticks(clip.absoluteStart);
    const key = position(clip.id, pitch, tick);
    const hit = occupied.get(key);
    if (hit) {
      if (editable(hit, bounds)) existing.add(hit.id);
      continue;
    }
    const length = Math.min(ticks(clip.lengthBeats) - tick, Math.max(1, ticks(durationBeats)));
    added.set(key, { clipId: clip.id, baseStartBeats: tick / beat, durationBeats: length / beat });
  }
  return { existing, added: [...added.values()], channel, velocity };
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
