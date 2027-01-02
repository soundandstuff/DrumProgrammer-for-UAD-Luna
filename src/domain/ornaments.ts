import { editable, inClip, position, type Bounds, type Hit } from './noteEditing';
import type { Shift } from './noteLength';
import { LUNA_TICKS_PER_BEAT as beat } from './transform';
import type { CanonicalNote, DrumMap } from './types';

export type OrnamentOptions =
  | { kind: 'flam'; offsetMs: number; velocityPercent: number }
  | { kind: 'drag'; count: 2 | 3; spacingMs: number; startVelocityPercent: number; endVelocityPercent: number }
  | { kind: 'ghost'; velocity: number }
  | { kind: 'remove' }
  | { kind: 'resetVelocityShape' };
export type OrnamentEdit = { kind: 'ornament'; noteIds: string[]; options: OrnamentOptions };
export type OrnamentPreview = {
  added: { beat: number; pitch: number; velocity: number; durationBeats: number }[];
  velocities: Map<string, number>;
};
type Child = Omit<CanonicalNote, 'id'> & { userMuted: boolean };
const ticks = (beats: number) => Math.round(beats * beat);

function validate(options: OrnamentOptions, shift?: Shift) {
  if (options.kind === 'ghost') {
    if (!Number.isInteger(options.velocity) || options.velocity < 1 || options.velocity > 127)
      throw new Error('Enter a whole velocity from 1 to 127');
  }
  if (options.kind !== 'flam' && options.kind !== 'drag') return;
  if (!shift) throw new Error('Tempo map unavailable');
  if (options.kind === 'drag' && options.count !== 2 && options.count !== 3)
    throw new Error('Choose 2 or 3 strokes');
  const ms = options.kind === 'flam' ? options.offsetMs : options.spacingMs;
  if (!(ms >= 5 && ms <= 250)) throw new Error('Enter 5–250 ms');
  const levels = options.kind === 'flam' ? [options.velocityPercent]
    : [options.startVelocityPercent, options.endVelocityPercent];
  if (!levels.every(v => v >= 1 && v <= 100)) throw new Error('Enter 1–100% velocity');
}

export function prepareOrnament(notes: readonly Hit[], _map: DrumMap, noteIds: string[], bounds: Bounds) {
  const byId = new Map(notes.map(n => [n.id, n]));
  const ids = new Set(noteIds), children = new Map<string, Hit[]>();
  const occupied = new Map<string, Hit[]>();
  for (const n of notes) {
    const key = position(n.clipId, n.pitch, n.tick);
    if (!occupied.has(key)) occupied.set(key, []);
    occupied.get(key)!.push(n);
    if (n.link?.kind !== 'ornament') continue;
    const id = n.link.parentId;
    if (!children.has(id)) children.set(id, []);
    children.get(id)!.push(n);
  }
  return (options: OrnamentOptions, shift?: Shift) => {
    validate(options, shift);
    const added: Child[] = [], removed = new Set<string>();
    const parents = new Map<string, CanonicalNote['ornament'] | null>();
    const velocityShapes = new Map<string, CanonicalNote['velocityShape'] | null>();
    const preview: OrnamentPreview = { added: [], velocities: new Map() };
    const reasons = new Map<string, number>();
    let skipped = 0;
    function skip(reason: string) {
      reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
      skipped++;
    }
    const reserved = new Set<string>();
    const planned = new Map<Hit, { tick: number; ms: number; velocity: number; key: string }[]>();
    for (const id of ids) {
      const n = byId.get(id);
      if (options.kind === 'resetVelocityShape') {
        if (n?.velocityShape) velocityShapes.set(id, null);
        continue;
      }
      if (options.kind === 'ghost') {
        if (!n || !inClip(n, bounds)) { skip('Hidden'); continue; }
        if (n.velocityShape?.velocity !== options.velocity) velocityShapes.set(id, options);
        preview.velocities.set(id, options.velocity);
        continue;
      }
      const prior = children.get(id) ?? [];
      if (options.kind === 'remove') {
        const lone = n?.link?.kind === 'ornament' && !ids.has(n.link.parentId);
        for (const child of lone ? [n] : prior) {
          if (editable(child, bounds)) removed.add(child.id);
          else skip('Hidden or incomplete');
        }
        if (n?.ornament && prior.every(c => removed.has(c.id))) parents.set(id, null);
        continue;
      }
      if (!n || !editable(n, bounds) || prior.some(c => !editable(c, bounds))) {
        skip('Hidden or incomplete'); continue;
      }
      if (n.link) { skip('Linked child note'); continue; }
      const clip = bounds.get(n.clipId)!;
      const count = options.kind === 'flam' ? 1 : options.count;
      const strokes = Array.from({ length: count }, (_, i) => {
        const ms = options.kind === 'flam' ? -options.offsetMs : -(count - i) * options.spacingMs;
        const percent = options.kind === 'flam' ? options.velocityPercent : options.startVelocityPercent +
          (options.endVelocityPercent - options.startVelocityPercent) * i / (count - 1);
        const velocity = Math.max(1, Math.min(127, Math.round(n.velocity * percent / 100)));
        const tick = n.tick + ticks(shift!(clip.absoluteStart + n.tick / beat, ms));
        return { tick, ms, velocity, key: position(n.clipId, n.pitch, tick) };
      });
      if (strokes.some(s => !Number.isSafeInteger(s.tick) || s.tick < 0 || s.tick >= ticks(clip.lengthBeats))) {
        skip('Outside clip'); continue;
      }
      if (new Set(strokes.map(s => s.tick)).size !== count || strokes.some(s =>
          s.tick === n.tick || reserved.has(s.key) || occupied.get(s.key)?.some(hit =>
            hit.link?.kind !== 'ornament' || !ids.has(hit.link.parentId)))) {
        skip('Collision'); continue;
      }
      // Same-pitch notes that sustain into a stroke overlap it even when no start coincides.
      const ends = strokes.map((s, i) => {
        const next = strokes[i + 1]?.tick ?? n.tick;
        return s.tick + Math.max(1, Math.min(ticks(n.durationBeats), next - s.tick));
      });
      const sustained = notes.some(hit => hit.clipId === n.clipId && hit.pitch === n.pitch &&
        hit.channel === n.channel && hit.durationBeats > 0 && hit.id !== n.id &&
        !(hit.link?.kind === 'ornament' && (ids.has(hit.link.parentId) || removed.has(hit.id))) &&
        strokes.some((s, i) => hit.tick < ends[i] && s.tick < hit.tick + ticks(hit.durationBeats)));
      if (sustained) { skip('Collision'); continue; }
      strokes.forEach(s => reserved.add(s.key));
      planned.set(n, strokes);
      prior.forEach(c => removed.add(c.id));
    }
    // A skipped parent keeps its old strokes. Reject any replacements that now overlap them.
    for (let changed = true; changed;) {
      changed = false;
      for (const [n, strokes] of planned) {
        if (!strokes.some(s => occupied.get(s.key)?.some(c => !removed.has(c.id)))) continue;
        planned.delete(n);
        children.get(n.id)?.forEach(c => removed.delete(c.id));
        skip('Collision');
        changed = true;
      }
    }
    for (const [n, strokes] of planned) {
      if (added.length + strokes.length > 2000) throw new Error('Limit of 2000 generated notes exceeded');
      parents.set(n.id, { kind: options.kind === 'flam' ? 'flam' : 'drag' });
      strokes.forEach(({ tick, ms, velocity }, i) => {
        const next = strokes[i + 1]?.tick ?? n.tick;
        const durationBeats = Math.max(1, Math.min(ticks(n.durationBeats), next - tick)) / beat;
        added.push({ clipId: n.clipId, channel: n.channel, originalMidi: n.pitch, articulationId: n.articulationId,
          baseStartBeats: tick / beat, durationBeats, baseVelocity: velocity, userMuted: false,
          manualTiming: true, manualVelocity: true,
          link: { parentId: n.id, kind: 'ornament', offsetBeats: (tick - n.tick) / beat, offsetMs: ms } });
        preview.added.push({ beat: bounds.get(n.clipId)!.absoluteStart + tick / beat, pitch: n.pitch, velocity, durationBeats });
      });
    }
    const count = added.length || velocityShapes.size || removed.size;
    const action = { flam: 'Flam strokes', drag: 'Drag strokes', ghost: 'Ghost notes',
      remove: 'Strokes removed', resetVelocityShape: 'Velocity shapes reset' }[options.kind];
    const message = [action + ': ' + count, ...[...reasons].map(([r, c]) => r + ' skipped: ' + c)].join('. ');
    return { added, removed, parents, velocityShapes, preview, skipped, reasons, message };
  };
}
