import { instrumentOf } from './instruments';
import { editable, position, type Bounds, type Hit } from './noteEditing';
import { nextStarts, type Shift } from './noteLength';
import { LUNA_TICKS_PER_BEAT as beat } from './transform';
import type { CanonicalNote, DrumMap, DrumMapEntry } from './types';

export type ChokeOptions = {
  method: 'auto' | 'articulation' | 'length';
  unit: 'ms' | 'grid'; value: number; by?: number;
};
export type ChokeEdit = { kind: 'choke'; noteIds: string[]; options: ChokeOptions | null };
type Child = Omit<CanonicalNote, 'id'> & { userMuted: boolean };
const ticks = (beats: number) => Math.round(beats * beat);
const isChoke = (row?: DrumMapEntry) => row?.articulationId.endsWith(' choke');
function instrument(row?: DrumMapEntry) {
  const id = instrumentOf(row).id;
  if (id === 'custom:cymbal bell') return 'bell 1';
  return id.replace(/^custom:(bell|gong)( \d+)?(?: .*)?$/, '$1$2');
}

export function chokeRow(map: DrumMap, pitch: number) {
  const row = map.entries.find(e => e.midi === pitch);
  if (!row || isChoke(row)) return;
  const id = instrument(row);
  const matches = map.entries.filter(e => isChoke(e) && instrument(e) === id);
  return matches.find(e => !e.alternative) ?? matches[0];
}

export function linkedPitch(map: DrumMap, child: { pitch: number; link?: CanonicalNote['link'] },
                            oldPitch: number, newPitch: number) {
  if (child.link?.kind === 'ornament') return newPitch;
  if (child.link?.explicit || newPitch === oldPitch) return child.pitch;
  const row = chokeRow(map, newPitch);
  if (!row) throw new Error('No matching choke articulation. Remove the choke first.');
  return row.midi;
}

export function prepareChoke(notes: readonly Hit[], map: DrumMap, noteIds: string[], bounds: Bounds) {
  const rows = new Map(map.entries.map(e => [e.midi, e]));
  const byId = new Map(notes.map(n => [n.id, n]));
  const children = new Map(notes.flatMap(n => n.link?.kind === 'choke' ? [[n.link.parentId, n] as const] : []));
  const occupied = new Map(notes.map(n => [position(n.clipId, n.pitch, n.tick), n.id]));
  const absolute = (n: Hit) => ticks(bounds.get(n.clipId)!.absoluteStart) + n.tick;
  const group = (n: Hit) => (rows.has(n.pitch) ? instrument(rows.get(n.pitch)) : n.pitch) + ':' + n.channel;
  const following = nextStarts(notes.filter(n => !n.link), bounds, group, absolute);
  const ids = new Set(noteIds);
  const matches = new Map(map.entries.map(e => [e.midi, chokeRow(map, e.midi)]));

  return (options: ChokeOptions | null, shift?: Shift) => {
    if (options?.unit === 'ms') {
      if (!shift) throw new Error('Tempo map unavailable');
      if (!(options.value >= 10 && options.value <= 10000)) throw new Error('Enter 10–10000 ms');
    }
    const restore = new Set<string>(), reserved = new Set<string>();
    const changes = new Map<string, number>(), removed = new Set<string>(), added: Child[] = [];
    const preview = new Map<string, number>(), methods = new Set<string>();
    const reasons = new Map<string, number>();
    let skipped = 0;
    function skip(reason: string) {
      reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
      skipped++;
    }
    for (const id of ids) {
      const n = byId.get(id), child = children.get(id);
      if (!n || !editable(n, bounds) || (child && !editable(child, bounds))) {
        skip('Hidden or incomplete'); continue;
      }
      if (n.link) {
        if (!options && n.link.kind === 'choke' && !ids.has(n.link.parentId)) removed.add(id);
        continue;
      }
      function restoreLength() {
        if (!n?.chokedByLength || !n.lengthEdit) return;
        changes.set(id, n.lengthEdit.originalBeats);
        restore.add(id);
      }
      if (!options) {
        if (child) removed.add(child.id);
        restoreLength();
        continue;
      }
      const { method, by, value, unit } = options;
      const row = rows.get(n.pitch);
      if (method !== 'length' && by == null && (isChoke(row) ||
          !/^(crash|ride|splash|china|stack|hi-hat|bell|gong)\b/.test(instrument(row)))) {
        skip('No cymbal'); continue;
      }
      const target = method === 'length' ? undefined : by != null ? rows.get(by) : matches.get(n.pitch);
      if (!target && (method === 'articulation' || by != null)) { skip('No choke articulation'); continue; }
      const start = absolute(n);
      const offset = ticks(unit === 'ms' ? shift!(start / beat, value) : value);
      const end = n.tick + offset, remaining = ticks(bounds.get(n.clipId)!.lengthBeats) - end;
      if (!Number.isSafeInteger(offset) || offset < 1 || remaining <= 0) { skip('Outside clip'); continue; }
      if (start + offset >= (following.get(id) ?? Infinity)) { skip('Next hit conflict'); continue; }
      const offsetBeats = offset / beat;
      const description = target ? 'Choke Articulation (' + target.name + ')' : 'Note Length';
      methods.add((row?.name ?? 'MIDI ' + n.pitch) + ' → ' + description);
      if (target) {
        const key = position(n.clipId, target.midi, end);
        if (reserved.has(key) || (occupied.has(key) && occupied.get(key) !== child?.id)) {
          skip('Occupied position'); continue;
        }
        // Grid edits without a tempo map use the adapter's 120 BPM fallback.
        const duration = shift?.((start + offset) / beat, 30) ?? 0.06;
        const durationBeats = Math.min(remaining, Math.max(1, ticks(duration))) / beat;
        preview.set(id, offsetBeats);
        if (child?.pitch === target.midi && child.tick === end && child.durationBeats === durationBeats &&
            child.velocity === 100 && !!child.link?.explicit === (by != null) &&
            child.link?.offsetMs === (unit === 'ms' ? value : undefined)) continue;
        reserved.add(key);
        added.push({ clipId: n.clipId, channel: n.channel, baseStartBeats: end / beat, durationBeats,
          originalMidi: target.midi, articulationId: target.articulationId, baseVelocity: 100,
          manualTiming: true, manualVelocity: true, userMuted: false,
          link: { parentId: id, kind: 'choke', offsetBeats, ...(unit === 'ms' && { offsetMs: value }),
            ...(by != null && { explicit: true }) } });
        restoreLength();
      } else {
        if (offset >= ticks(n.durationBeats)) {
          if (!child) { skip('Already short enough'); continue; }
          preview.set(id, n.durationBeats);
        } else {
          changes.set(id, offsetBeats);
          preview.set(id, offsetBeats);
        }
      }
      if (child) removed.add(child.id);
    }
    const message = [...reasons].map(([reason, count]) => reason + ' skipped: ' + count).join('. ');
    return { changes, restore, removed, added, preview, methods, skipped, message };
  };
}
