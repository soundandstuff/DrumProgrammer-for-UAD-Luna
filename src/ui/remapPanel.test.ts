import { expect, it, vi } from 'vitest';
import { getBuiltInMap } from '../domain/builtInMaps';
import { TrackEngine } from '../engine/trackEngine';
import { initialDecision, panelChoice, unmatchedLabel } from './remapPanel';

it('cancels without writing and keeps redirect, mute and keep available after a failed Apply', async () => {
  const commit = vi.fn().mockRejectedValueOnce(new Error('Save failed')).mockResolvedValue(undefined);
  const engine = new TrackEngine(commit);
  const target = getBuiltInMap('ml-drums')!;
  engine.loadFromClips('kit', [59, 39, 39, 120, 42].map((pitch, i) => ({
    id: String(i), clipId: 'clip', pitch, channel: 9, muted: false,
    startBeats: i, velocity: 80, durationBeats: 0.1,
  })), getBuiltInMap('gm')!);
  await engine.requestMapSwitch(target);
  engine.preview();
  expect(engine.pendingPlan).toBeUndefined();
  expect(commit).not.toHaveBeenCalled();

  const groups = await engine.requestMapSwitch(target);
  expect(groups.map(g => g.noteIds.length)).toEqual([1, 2, 1]);
  expect(groups.map(initialDecision)).toEqual([{ kind: 'redirect', midi: 52 }, { kind: 'keep' }, { kind: 'keep' }]);
  const choices = groups.map((g, i) => panelChoice(target.id, g.source, ['redirect', 'mute', 'keep'][i], '60'));
  await expect(engine.applyUnmatchedDecisions(choices)).rejects.toThrow('Save failed');
  expect(engine.pendingPlan?.unmatched).toEqual(groups);
  await engine.applyUnmatchedDecisions(choices);
  expect(engine.pendingPlan).toBeUndefined();
  expect(engine.getRenderedNotes()).toMatchObject([
    { pitch: 60 }, { muted: true }, { muted: true }, { pitch: 120 }, { pitch: 66 },
  ]);
});

it('labels unknown pitches with Yamaha names, MIDI numbers and note counts', () => {
  const map = getBuiltInMap('gm')!;
  const source = { articulationId: null, originalMidi: 66, channel: 9 };
  const group = { source, suggestion: null, noteIds: ['a'] };
  expect(unmatchedLabel(map, group)).toBe('F#3 (66) · 1 note');
  expect(unmatchedLabel(map, { ...group, noteIds: ['a', 'b'] })).toBe('F#3 (66) · 2 notes');
});
