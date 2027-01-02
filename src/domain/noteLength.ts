import type { OrnamentEdit } from './ornaments';
import type { ChokeEdit } from './choke';
import { editable, type Bounds, type Hit } from './noteEditing';
import { LUNA_TICKS_PER_BEAT as beat } from './transform';

export type LengthInput =
  | { kind: 'set'; unit: 'beats' | 'ms'; value: number; saveDefault?: boolean }
  | { kind: 'scale'; percent: number }
  | { kind: 'drag'; deltaBeats: number }
  | { kind: 'legato' | 'reset' };

type LengthEdit = { kind: 'length'; noteIds: string[]; length: LengthInput };
export type ExpressionEdit = ChokeEdit | LengthEdit | OrnamentEdit;
export type Shift = (absoluteBeat: number, ms: number) => number;
const ticks = (beats: number) => Math.round(beats * beat);

// Include incomplete note-ons as obstacles, even though they cannot be resized.
export function nextStarts(notes: readonly Hit[], bounds: Bounds,
                           group = (n: Hit) => [n.clipId, n.pitch, n.channel].join(':'),
                           start = (n: Hit) => n.tick) {
  const following = new Map<string, number>();
  const starts = new Map<string, { tick: number; next?: number }>();
  const visible = notes.filter(n => {
    const clip = bounds.get(n.clipId);
    return clip && n.tick >= 0 && n.tick < ticks(clip.lengthBeats);
  });
  for (const n of visible.sort((a, b) => start(b) - start(a))) {
    const key = group(n), tick = start(n);
    const later = starts.get(key);
    const next = later?.tick === tick ? later.next : later?.tick;
    if (next !== undefined) following.set(n.id, next);
    starts.set(key, { tick, next });
  }
  return following;
}

export function planLength(notes: readonly Hit[], { noteIds, length }: LengthEdit, bounds: Bounds, shift?: Shift) {
  return prepareLength(notes, noteIds, bounds)(length, shift);
}

// Cache the rendered order and selection for the lifetime of one preview.
export function prepareLength(notes: readonly Hit[], noteIds: string[], bounds: Bounds) {
  const ids = new Set(noteIds);
  const byId = new Map(notes.map(n => [n.id, n]));
  const targets = [...ids].map(id => byId.get(id)).filter((n): n is Hit => !!n && editable(n, bounds));
  const skipped = ids.size - targets.length;
  const following = nextStarts(notes, bounds);
  const remaining = (n: Hit) => ticks(bounds.get(n.clipId)!.lengthBeats) - n.tick;
  return (length: LengthInput, shift?: Shift) => {
    const changes = new Map<string, number>();
    let last = 0, delta = 0;
    let defaultLength: { pitch: number; beats: number } | undefined;
    if (length.kind === 'drag') {
      let min = -Infinity, max = Infinity;
      for (const n of targets) {
        min = Math.max(min, 1 - ticks(n.durationBeats));
        max = Math.min(max, remaining(n) - ticks(n.durationBeats));
      }
      if (min > max) throw new Error('No shared length adjustment fits these clips');
      delta = Math.max(min, Math.min(max, ticks(length.deltaBeats)));
    }
    if (length.kind === 'scale' && !(length.percent >= 10 && length.percent <= 400))
      throw new Error('Scale must be between 10 and 400%');

    for (const n of targets) {
      const old = ticks(n.durationBeats);
      const next = following.get(n.id);
      let size: number;
      switch (length.kind) {
        case 'drag': size = old + delta; break;
        case 'scale': size = Math.max(1, Math.round(old * length.percent / 100)); break;
        case 'reset':
          if (!n.lengthEdit) continue;
          size = ticks(n.lengthEdit.originalBeats);
          break;
        case 'legato':
          if (next === undefined) { last++; continue; }
          size = next - n.tick;
          break;
        case 'set': {
          const start = bounds.get(n.clipId)!.absoluteStart + n.tick / beat;
          if (!(length.value > 0 && Number.isFinite(length.value))) throw new Error('Enter a positive length');
          if (length.unit === 'ms' && !shift) throw new Error('Tempo map unavailable');
          size = ticks(length.unit === 'ms' ? shift!(start, length.value) : length.value);
          if (length.saveDefault) {
            if (defaultLength && defaultLength.pitch !== n.pitch) throw new Error('Select a single row');
            defaultLength ??= { pitch: n.pitch, beats: size / beat };
          }
          break;
        }
      }
      if (!Number.isSafeInteger(size) || size < 1) throw new Error('Length must be at least one tick');
      if (size === old) continue;
      if (size > remaining(n)) throw new Error('Note would end past the clip');
      if (size > old && next !== undefined && n.tick + size > next)
        throw new Error('Note would extend across the next hit');
      changes.set(n.id, size / beat);
    }
    const message = [skipped && `Hidden or incomplete hits skipped: ${skipped}`,
      last && `Hits left unchanged because there is no next hit: ${last}`].filter(Boolean).join('. ');
    return { changes, defaultLength, skipped, last, message };
  };
}
