import { preferredMidi } from './mapParser';
import type { CanonicalNote, DrumMap, RemapPlan, TrackDocument, UnmatchedDecision, UnmatchedGroup } from './types';

const coreMapIds = new Set(['gm', 'ml-drums', 'sd3', 'ggd-mm2']);

export function detectBestSourceMap(pitches: readonly number[], maps: readonly DrumMap[], hint?: string) {
  const distinct = new Set(pitches);
  if (!distinct.size) return [];
  return maps.map(map => {
    const supported = new Set(map.entries.map(entry => entry.midi));
    let matched = 0;
    for (const pitch of distinct) if (supported.has(pitch)) matched++;
    return { map, matched, percent: Math.round(100 * matched / distinct.size), unused: supported.size - matched };
  }).sort((a, b) => b.matched - a.matched
    || Number(b.map.id === hint) - Number(a.map.id === hint)
    || a.unused - b.unused
    || Number(coreMapIds.has(b.map.id)) - Number(coreMapIds.has(a.map.id))
    || a.map.name.localeCompare(b.map.name));
}

export interface RawNote {
  id: string;
  clipId: string;
  pitch: number;
  channel: number;
  startBeats: number;
  durationBeats: number;
  velocity: number;
}

export function canonicalizeNotes(notes: readonly RawNote[], sourceMap: DrumMap): CanonicalNote[] {
  const ids = new Map(sourceMap.entries.map(entry => [entry.midi, entry.articulationId]));
  return notes.map(note => ({
    id: note.id,
    clipId: note.clipId,
    originalMidi: note.pitch,
    channel: note.channel,
    articulationId: ids.get(note.pitch) ?? null,
    baseStartBeats: note.startBeats,
    durationBeats: note.durationBeats,
    baseVelocity: note.velocity,
  }));
}

function normalize(id: string): string {
  return id.replace(/^hi[ -]?hat /, 'hi-hat ')
    .replace(/^(hi-hat (?:closed|tight)) tip$/, '$1')
    .replace(/^(hi-hat open \d+) (?:edge|tip)$/, '$1')
    .replace(/^hi-hat pedal close foot$/, 'hi-hat pedal')
    .replace(/^snare hit$/, 'snare')
    .replace(/^(rack|floor)tom (\d+) hit$/, '$1 tom $2')
    .replace(/^cymbal stack 1 hit$/, 'stack')
    .replace(/^cymbal bell 1 hit$/, 'cymbal bell')
    .replace(/^cymbal ((?:crash|china|splash|stack) \d+) hit$/, '$1')
    .replace(/^cymbal ((?:crash|china|splash) \d+) mute\/choke$/, '$1 choke')
    .replace(/^ride 1(?: bow(?: tip)?)?$/, 'ride')
    .replace(/^ride 1 (bell|edge)$/, 'ride $1')
    .replace(/^ride 1 mute\/choke$/, 'ride choke');
}

const toms = ['rack tom 1', 'rack tom 2', 'rack tom 3', 'rack tom 4', 'floor tom 1', 'floor tom 2'];

function nearest(id: string, family: string[]): string[] {
  const position = family.indexOf(id);
  const distance = (other: string) => Math.abs(family.indexOf(other) - position);
  return [...family].sort((a, b) => distance(a) - distance(b));
}

function suggestions(id: string): string[] {
  if (toms.includes(id)) return nearest(id, toms);
  if (/^hi-hat open [1-4]$/.test(id)) {
    return nearest(id, ['hi-hat open 1', 'hi-hat open 2', 'hi-hat open 3', 'hi-hat open 4']);
  }
  if (/^hi-hat (closed|tight|pedal)( edge| splash)?$/.test(id)) {
    const closed = ['hi-hat closed', 'hi-hat closed edge', 'hi-hat tight', 'hi-hat tight edge'];
    if (id === 'hi-hat tight edge') return ['hi-hat tight', 'hi-hat closed', 'hi-hat closed edge'];
    return id.startsWith('hi-hat pedal') ? ['hi-hat pedal', ...closed] : closed;
  }

  const cymbal = /^(crash|china|splash) ([1-3])( choke)?$/.exec(id);
  if (cymbal) {
    const hits = nearest(id.replace(/ choke$/, ''), [1, 2, 3].map(n => cymbal[1] + ' ' + n));
    return cymbal[3] ? [...hits.map(hit => hit + ' choke'), ...hits] : hits;
  }
  switch (id) {
    case 'kick open': return ['kick'];
    case 'snare rimshot':
    case 'snare off':
    case 'snare sidestick': return ['snare'];
    case 'ride 2':
    case 'ride edge':
    case 'ride bell':
    case 'ride choke': return ['ride'];
    default: return [];
  }
}

type Source = UnmatchedGroup['source'];

export function initialDecision({ suggestion }: UnmatchedGroup): UnmatchedDecision {
  return suggestion ? { kind: 'redirect', midi: suggestion.midi } : { kind: 'keep' };
}

export function sourceKey(source: Source): string {
  return source.articulationId === null
    ? `unknown:${source.originalMidi}:${source.channel}`
    : `id:${source.articulationId}`;
}

export function planRemap(notes: readonly CanonicalNote[], targetMap: DrumMap): RemapPlan {
  const targets = new Map<string, { articulationId: string; midi: number }>();
  for (const { articulationId: id } of targetMap.entries) {
    if (targets.has(id)) continue;
    targets.set(id, { articulationId: id, midi: preferredMidi(targetMap, id)! });
  }
  const aliases = new Map(targets);
  for (const [id, target] of targets) {
    const base = normalize(id);
    if (!aliases.has(base)) aliases.set(base, target);
  }

  const assignments: RemapPlan['assignments'] = [];
  const groups = new Map<string, UnmatchedGroup>();
  for (const { id, articulationId, originalMidi, channel } of notes) {
    if (articulationId !== null) {
      const target = targets.get(articulationId) ?? aliases.get(normalize(articulationId));
      if (target) {
        assignments.push({ noteId: id, midi: target.midi });
        continue;
      }
    }

    const source = articulationId === null ? { articulationId, originalMidi, channel } : { articulationId };
    const key = sourceKey(source);
    let group = groups.get(key);
    if (!group) {
      const candidates = articulationId === null ? [] : suggestions(normalize(articulationId));
      const suggestion = candidates.map(name => aliases.get(name)).find(Boolean) ?? null;
      group = { source, suggestion, noteIds: [] };
      groups.set(key, group);
    }
    group.noteIds.push(id);
  }
  return { targetMapId: targetMap.id, assignments, mutedNoteIds: [], unmatched: [...groups.values()] };
}

export function applyRemapDecisions(
  notes: readonly CanonicalNote[],
  targetMap: DrumMap,
  decisions: TrackDocument['decisions'],
): RemapPlan {
  const plan = planRemap(notes, targetMap);
  const choices = new Map(decisions
    .filter(item => item.targetMapId === targetMap.id)
    .map(item => [sourceKey(item.source), item.decision]));
  const original = new Map(notes.map(note => [note.id, note.originalMidi]));

  const unmatched: UnmatchedGroup[] = [];
  for (const group of plan.unmatched) {
    const choice = choices.get(sourceKey(group.source));
    if (!choice) {
      unmatched.push(group);
      continue;
    }
    if (choice.kind === 'redirect' &&
        (!Number.isInteger(choice.midi) || choice.midi < 0 || choice.midi > 127)) {
      throw new RangeError('Redirect MIDI pitch must be an integer from 0 to 127');
    }
    for (const noteId of group.noteIds) {
      if (choice.kind === 'mute') {
        plan.mutedNoteIds.push(noteId);
      } else {
        const midi = choice.kind === 'keep' ? original.get(noteId)! : choice.midi;
        plan.assignments.push({ noteId, midi });
      }
    }
  }
  return { ...plan, unmatched };
}
