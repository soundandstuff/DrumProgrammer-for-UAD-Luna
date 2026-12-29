import { clipAt, editable, type ClipDraft, type PasteHit } from '../domain/noteEditing';
import { planRemap } from '../domain/remapper';
import { LUNA_TICKS_PER_BEAT as beat } from '../domain/transform';
import type { TrackDocument } from '../domain/types';
import type { LunaAdapter } from '../luna/lunaAdapter';
import { loopBeat, type LoopSnap } from './gridMath';

const key = 'drum-programmer.hit-clipboard';
type Copied = Omit<PasteHit, 'absoluteTick' | 'exactPitch'> & {
  offset: number; barOffset: number; barIndex: number; mapId: string; trackId: string;
};
export type Placement = 'Paste' | 'Paste at Next Beat' | 'Paste at Next Bar' | 'Duplicate' | 'Duplicate to Next Bar';

export function readClipboard(): Copied[] {
  try {
    const data = JSON.parse(localStorage.getItem(key) ?? 'null');
    const integer = (n: number, max = Number.MAX_SAFE_INTEGER) => Number.isSafeInteger(n) && n >= 0 && n <= max;
    const name = (s: string) => typeof s === 'string' && s.length > 0;
    if (Array.isArray(data) && data[0]?.offset === 0 && data[0]?.barIndex === 0 &&
        data.every(h => h && integer(h.offset) && integer(h.barIndex) && integer(h.barOffset) &&
          integer(h.channel, 15) && integer(h.pitch, 127) && integer(h.velocity, 127) && h.velocity > 0 &&
          Number.isFinite(h.durationBeats) && h.durationBeats > 0 && name(h.mapId) && name(h.trackId) &&
          (h.articulationId === null || name(h.articulationId)) && typeof h.userMuted === 'boolean')) return data;
  } catch { /* Unavailable storage or invalid JSON. */ }
  return [];
}

export function captureHits(adapter: LunaAdapter, selected: Set<string>, save: boolean) {
  const { engine, clipBounds } = adapter;
  const { notes, trackId, map } = engine.document;
  const source = engine.getRenderedNotes().flatMap((n, i) =>
    selected.has(n.id) && editable(n, clipBounds) ? [{
      ...n, userMuted: notes[i].userMuted, absolute: Math.round(clipBounds.get(n.clipId)!.absoluteStart * beat) + n.tick,
    }] : []).sort((a, b) => a.absolute - b.absolute);
  if (!source.length) throw new Error('Select editable hits first');
  const first = source[0].absolute;
  const bar = adapter.barNumber(first / beat);
  const hits = source.map(({ absolute, durationBeats, velocity, channel, articulationId, pitch, userMuted }) => ({
    offset: absolute - first, barIndex: adapter.barNumber(absolute / beat) - bar,
    barOffset: absolute - Math.round(adapter.barStartBeats(absolute / beat) * beat),
    durationBeats, velocity, channel, articulationId, pitch, userMuted, mapId: map.id, trackId,
  }));
  if (save) localStorage.setItem(key, JSON.stringify(hits));
  return { hits, first, noteIds: source.map(n => n.id) };
}

export function preparePaste(adapter: LunaAdapter, action: Placement, copied: Copied[], first: number,
                             step: number, snap?: LoopSnap, draft?: ClipDraft) {
  const { engine, clipBounds, playheadBeats } = adapter;
  const map = engine.activeMap;
  const nextBar = action.endsWith('Next Bar');
  const anchor = action.startsWith('Duplicate') ? first / beat : playheadBeats;
  const bar = adapter.barNumber(anchor) + 1;
  const span = copied.at(-1)!.offset + Math.round(step * beat);
  const start = action === 'Duplicate' ? first + Math.max(1, Math.ceil(span / beat)) * beat
    : action === 'Paste at Next Beat' ? (Math.floor(anchor) + 1) * beat
    : Math.round(loopBeat(anchor, nextBar ? undefined : snap) * beat);
  const hits: PasteHit[] = copied.map(h => ({
    absoluteTick: nextBar ? adapter.barTick(bar + h.barIndex) + h.barOffset : start + h.offset,
    durationBeats: h.durationBeats, channel: h.channel, velocity: h.velocity,
    pitch: h.pitch, articulationId: h.articulationId, userMuted: h.userMuted,
  }));
  let gap: ClipDraft | undefined;
  const missing = hits.filter(h => !clipAt(clipBounds, h.absoluteTick / beat)).map(h => h.absoluteTick);
  if (missing.length) {
    if (draft) {
      if (missing.some(t => t < draft.startTick || t >= draft.stopTick))
        throw new Error('Paste falls outside the draft. Cancel the draft first');
      gap = draft;
    } else {
      const from = Math.min(...missing) / beat, to = Math.max(...missing) / beat;
      try {
        gap = adapter.draftRange(adapter.barNumber(to) - adapter.barNumber(from) + 1, from);
      } catch (error) {
        throw new Error('Paste needs one free range of whole bars. ' + (error instanceof Error ? error.message : error));
      }
    }
  }
  const notes = copied.flatMap((h, i) => h.mapId === map.id && h.trackId === adapter.trackId ? [] : [{
    id: String(i), originalMidi: h.pitch, articulationId: h.articulationId, channel: h.channel,
    clipId: '', baseStartBeats: 0, baseVelocity: h.velocity, durationBeats: h.durationBeats,
  }]);
  const { assignments, unmatched } = planRemap(notes, map);
  for (const { noteId, midi } of assignments) hits[Number(noteId)].pitch = midi;
  function resolve(choices: TrackDocument['decisions']) {
    unmatched.forEach(({ noteIds }, i) => {
      const { decision } = choices[i];
      for (const id of noteIds) {
        const hit = hits[Number(id)];
        if (decision.kind === 'redirect') hit.pitch = decision.midi;
        if (decision.kind === 'mute') hit.userMuted = true;
        hit.exactPitch = hit.pitch;
      }
    });
    return { kind: 'paste' as const, hits, draft: gap };
  }
  return { resolve, unmatched, notes, map, playlistId: adapter.playlistId };
}
