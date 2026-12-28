import { expect, it } from 'vitest';
import {
  applyScopedTransforms, applyTransforms, gridBeats, gridTicks,
} from './transform';
import type { CanonicalNote, TransformScope } from './types';

function note(id: string, baseStartBeats = 1.25, clipId = 'verse'): CanonicalNote {
  return {
    id, clipId, originalMidi: 38, channel: 9, articulationId: 'snare',
    baseStartBeats, durationBeats: 0.125, baseVelocity: 64,
  };
}

const straight = Object.freeze({ gridBeats: 1, strength: 1, swing: 0 });
const jitter = Object.freeze({ seed: 42, maxOffsetBeats: 0.1, maxVelocityChange: 20 });

it('converts note divisions to quarter-note beats and ticks', () => {
  const divisions = ['1_1', '1_2', '1_4', '1_8', '1_16', '1_32', '1_64', '1_128'] as const;
  expect(divisions.map(d => gridBeats(d))).toEqual([4, 2, 1, 0.5, 0.25, 0.125, 0.0625, 0.03125]);
  expect(gridTicks('1_4')).toBe(96_000_000_000);
  expect(gridTicks('1_8', 'triplet')).toBe(32_000_000_000);
  expect(gridTicks('1_16', 'dotted', 480)).toBe(180);
});

it('isolates both transforms by track, clip or note without reordering', () => {
  const notes = [note('a'), note('b', 1.25, 'chorus'), note('c')];
  const base = applyTransforms(notes, null, null);
  const all = applyTransforms(notes, straight, jitter);
  const render = (scope: TransformScope) => applyTransforms(notes, straight, jitter, { scope });

  expect(all.every(n => n.startBeats < 1.11)).toBe(true);
  expect(render({ kind: 'track' })).toEqual(all);
  expect(render({ kind: 'clips', clipIds: ['verse'] })).toEqual([all[0], base[1], all[2]]);
  expect(render({ kind: 'selection', noteIds: ['c'] })).toEqual([base[0], base[1], all[2]]);
});

it('interpolates from base timing to the nearest grid point', () => {
  const notes = [note('a', 0.75), note('b', 1.25)];
  const ticks = (strength: number) =>
    applyTransforms(notes, { ...straight, strength }, null, { ticksPerBeat: 480 })
      .map(n => n.tick);

  expect(ticks(0)).toEqual([360, 600]);
  expect(ticks(0.5)).toEqual([420, 540]);
  expect(ticks(1)).toEqual([480, 480]);
});

it('preserves off-beat offsets at zero strength and snaps to the swung grid at full strength', () => {
  const notes = [0, 0.4375, 0.5625, 1, 1.5].map((start, i) => note(String(i), start));
  const starts = (strength: number) =>
    applyTransforms(notes, { gridBeats: 0.5, strength, swing: 0.5 }, null).map(n => n.startBeats);

  expect(starts(0)).toEqual([0, 0.5625, 0.6875, 1, 1.625]);
  expect(starts(1)).toEqual([0, 0.625, 0.625, 1, 1.625]);
});

it('selects the nearest swung point on both sides of the delayed subdivision', () => {
  const notes = [0.6, 0.9, 1.6, 1.9, 3.1].map((start, i) => note(String(i), start));
  const swung = applyTransforms(notes, { ...straight, swing: 1 }, null);
  expect(swung.map(n => n.startBeats)).toEqual([0, 1.5, 1.5, 2, 3.5]);
});

it('humanizes each ID reproducibly regardless of order or other notes', () => {
  const notes = [note('a'), note('b')];
  const rendered = applyTransforms(notes, null, jitter);
  const [a, b] = rendered;
  expect(applyTransforms(rendered, null, jitter)).toEqual(rendered);
  expect(applyTransforms([notes[1], note('extra'), notes[0]], null, jitter))
    .toMatchObject([b, { id: 'extra' }, a]);
  expect(a.tick).not.toBe(b.tick);
  expect(applyTransforms(notes, null, { ...jitter, seed: 43 })).not.toEqual(rendered);

  for (const n of rendered) {
    expect(Math.abs(n.startBeats - n.baseStartBeats)).toBeLessThanOrEqual(jitter.maxOffsetBeats);
    expect(Math.abs(n.velocity - n.baseVelocity)).toBeLessThanOrEqual(jitter.maxVelocityChange);
    expect(Number.isInteger(n.velocity)).toBe(true);
  }
});

it('keeps timing and velocity amounts independent and adds jitter after snapping', () => {
  const notes = [note('b')];
  const [both] = applyTransforms(notes, straight, jitter);
  const [timing] = applyTransforms(notes, straight, { ...jitter, maxVelocityChange: 0 });
  const [velocity] = applyTransforms(notes, straight, { ...jitter, maxOffsetBeats: 0 });

  const [afterSnap] = applyTransforms([note('b', 1)], null, jitter);
  expect(both.startBeats).toBe(afterSnap.startBeats);
  expect(both.startBeats).not.toBe(1);
  expect(both.velocity).not.toBe(64);
  expect(timing).toMatchObject({ tick: both.tick, velocity: 64 });
  expect(velocity).toMatchObject({ startBeats: 1, velocity: both.velocity });
});

it('clamps early hits at zero and velocity at both MIDI limits', () => {
  const notes = [note('a', 0), note('b', 0)];
  const rendered = applyTransforms(notes, null, { ...jitter, maxVelocityChange: 1000 });
  expect(rendered).toMatchObject([{ tick: 0, startBeats: 0, velocity: 1 }, { velocity: 127 }]);
});

it('restores exact canonical values even between ticks and after repeated renders', () => {
  const original = Object.freeze(note('a', 1.23456789));
  const options = { ticksPerBeat: 10 };
  const changed = applyTransforms([original], straight, jitter, options);
  const expected = [{ ...original, tick: 12, startBeats: 1.23456789, velocity: 64 }];

  expect(changed[0]).toMatchObject(original);
  expect(applyTransforms(changed, null, null, options)).toEqual(expected);
  expect(applyTransforms(changed, { ...straight, strength: 0 },
    { ...jitter, maxOffsetBeats: 0, maxVelocityChange: 0 }, options)).toEqual(expected);
});

it('resolves the last matching setting of each type before rendering once', () => {
  const notes = [note('a'), note('b')];
  const half = { ...straight, strength: 0.5 };
  const result = applyScopedTransforms(notes, [
    { scope: { kind: 'track' }, quantize: straight, humanize: jitter },
    { scope: { kind: 'clips', clipIds: ['verse'] }, quantize: half, humanize: null },
    { scope: { kind: 'selection', noteIds: ['b'] }, quantize: null, humanize: { ...jitter, seed: 7 } },
  ]);
  expect(result).toEqual([
    ...applyTransforms([notes[0]], half, jitter),
    ...applyTransforms([notes[1]], half, { ...jitter, seed: 7 }),
  ]);
});

it('rejects invalid settings and unsafe ticks', () => {
  for (const invalid of [{ strength: 2 }, { swing: -1 }, { gridBeats: 0 }]) {
    expect(() => applyTransforms([], { ...straight, ...invalid }, null)).toThrow(RangeError);
  }
  expect(() => applyTransforms([], null, { ...jitter, maxOffsetBeats: -1 })).toThrow(RangeError);
  expect(() => gridTicks('1_4', 'normal', 0)).toThrow(RangeError);
  expect(() => gridTicks('1_1', 'normal', Number.MAX_SAFE_INTEGER)).toThrow(/safe integer/);
  expect(() => applyTransforms([note('a', 100_000)], null, null)).toThrow(/safe integer/);
});

it('compresses toward the scoped base mean without overshooting or changing manual hits', () => {
  const notes = [
    { ...note('a'), baseVelocity: 40 },
    { ...note('b'), baseVelocity: 101 },
    { ...note('c', 1, 'chorus'), baseVelocity: 10, manualVelocity: true },
  ];
  const velocities = (maxVelocityChange: number, scope: TransformScope) =>
    applyTransforms(notes, null, { ...jitter, maxVelocityChange }, { scope }).map(n => n.velocity);
  const verse: TransformScope = { kind: 'clips', clipIds: ['verse'] };
  expect(velocities(-15, verse)).toEqual([55, 86, 10]);
  expect(velocities(-30, verse)).toEqual([71, 71, 10]);
  expect(velocities(-60, verse)).toEqual([71, 71, 10]);
  expect(velocities(-30, { kind: 'selection', noteIds: ['b', 'c'] })).toEqual([40, 56, 10]);
  expect(velocities(-30, { kind: 'selection', noteIds: ['a'] })).toEqual([40, 101, 10]);
});
