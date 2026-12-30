import { expect, it } from 'vitest';
import {
  invertSelectionHits, scopedHits, selectAllHits, selectBarHits, selectBeatHits, selectMutedHits,
  selectRowHits, selectVelocityHits,
} from './selection';

const hits = [
  { id: 'a', clipId: '1', pitch: 36, bar: 1, beatInBar: 1, velocity: 80, ownMuted: false, muted: true },
  { id: 'b', clipId: '1', pitch: 38, bar: 1, beatInBar: 2, velocity: 90, ownMuted: true, muted: true },
  { id: 'c', clipId: '2', pitch: 36, bar: 2, beatInBar: 1, velocity: 100, ownMuted: false, muted: false },
];
const selected = new Set(['b', 'c']);
const clips = new Set(['1']);

it('scopes hits and preserves selection outside an inverted clip', () => {
  expect(selectAllHits(scopedHits(hits, 'track', selected, clips))).toEqual(new Set(['a', 'b', 'c']));
  expect(selectAllHits(scopedHits(hits, 'selection', selected, clips))).toEqual(selected);
  const scoped = scopedHits(hits, 'clips', selected, clips);
  expect(selectAllHits(scoped)).toEqual(new Set(['a', 'b']));
  expect(invertSelectionHits(scoped, selected)).toEqual(new Set(['a', 'c']));
});

it('replaces or extends selection across clips by row', () => {
  expect(selectRowHits(hits, 36, selected, false)).toEqual(new Set(['a', 'c']));
  expect(selectRowHits(hits, 36, selected, true)).toEqual(new Set(['a', 'b', 'c']));
  expect(selected).toEqual(new Set(['b', 'c']));
});

it('filters by bar, one-based beats, inclusive velocity and individual mute', () => {
  expect(selectBarHits(hits, 2)).toEqual(new Set(['c']));
  expect(selectBeatHits(hits, new Set([1]))).toEqual(new Set(['a', 'c']));
  expect(selectVelocityHits(hits, 90, 80)).toEqual(new Set(['a', 'b']));
  expect(selectMutedHits(hits)).toEqual(new Set(['b']));
});
