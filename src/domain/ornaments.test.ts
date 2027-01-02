import { expect, it } from 'vitest';
import { getBuiltInMap } from './builtInMaps';
import type { Hit } from './noteEditing';
import { prepareOrnament } from './ornaments';
import { prepareChoke } from './choke';
import { applyScopedTransforms, LUNA_TICKS_PER_BEAT as beat } from './transform';

const map = getBuiltInMap('ml-drums')!;
const bounds = new Map([['c', { id: 'c', absoluteStart: 8, lengthBeats: 4, active: true, layer: 0 }]]);
const hit: Hit = { id: 'a', clipId: 'c', originalMidi: 49, pitch: 49, channel: 9, articulationId: 'crash',
  tick: beat, startBeats: 1, baseStartBeats: 1, durationBeats: 1, baseVelocity: 91, velocity: 91 };
const flam = { kind: 'flam', offsetMs: 25, velocityPercent: 60 } as const;
const drag = { kind: 'drag', count: 2, spacingMs: 35, startVelocityPercent: 40, endVelocityPercent: 60 } as const;
const ghost = { kind: 'ghost', velocity: 40 } as const;
const shift = (_: number, ms: number) => ms / 500;
const plan = (notes = [hit], ids = ['a']) => prepareOrnament(notes, map, ids, bounds);

it('places shortened grace notes before the parent and interpolates drag velocities', () => {
  const run = plan();
  expect(run(flam, shift).preview.added).toEqual([{ beat: 8.95, pitch: 49, velocity: 55, durationBeats: 0.05 }]);
  expect(run(drag, shift).added.map(n => [n.baseStartBeats, n.baseVelocity, n.durationBeats]))
    .toEqual([[0.86, 36, 0.07], [0.93, 55, 0.07]]);
  const three = run({ ...drag, count: 3, spacingMs: 20, endVelocityPercent: 80 }, shift);
  expect(three.added.map(n => [n.link?.offsetMs, n.baseVelocity])).toEqual([[-60, 36], [-40, 55], [-20, 73]]);
});

it('converts from the absolute parent beat across a tempo change and validates parameters', () => {
  const run = plan();
  // 50 ms at 120 BPM back to beat 8.9, then 50 ms at 60 BPM.
  const result = run({ ...flam, offsetMs: 100, velocityPercent: 1 }, (at, ms) =>
    8.9 - at + (ms + (at - 8.9) * 500) / 1000);
  expect(result.added[0]).toMatchObject({ baseStartBeats: 0.85, baseVelocity: 1 });
  for (const options of [flam, drag]) expect(() => run(options)).toThrow('Tempo map unavailable');
  expect(() => run({ ...drag, spacingMs: 4 }, shift)).toThrow(/ms/);
  expect(() => run({ ...flam, velocityPercent: 101 }, shift)).toThrow(/%/);
  expect(() => run({ ...ghost, velocity: 1.5 })).toThrow(/velocity/);
});

it('rejects the entire drag at either boundary, on overlapping strokes or an occupied hit', () => {
  const run = plan();
  for (const delta of [-1.1, 3, 0, -0.1]) {
    const result = run(drag, (_, ms) => ms === -70 ? delta : -0.1);
    expect(result.added).toHaveLength(0);
    expect(result.reasons.get(delta < -1 || delta >= 3 ? 'Outside clip' : 'Collision')).toBe(1);
  }
  const other = { ...hit, id: 'b', tick: 0.93 * beat };
  expect(plan([hit, other])(drag, shift).added).toHaveLength(0);
  const both = plan([hit, { ...other, tick: beat + 1 }], ['a', 'b'])(flam, at => 8.9 - at);
  expect(both.added).toHaveLength(1);
  expect(both.reasons.get('Collision')).toBe(1);
});

it('replaces only ornament children, prevents nesting and keeps chokes independent', () => {
  const grace: Hit = { ...hit, ...plan()(flam, shift).added[0], id: 'g', tick: 0.95 * beat };
  const choke: Hit = { ...hit, id: 'c', link: { parentId: 'a', kind: 'choke', offsetBeats: 1 } };
  const notes = [{ ...hit, ornament: { kind: flam.kind }, velocityShape: ghost }, choke, grace];
  const run = plan(notes, ['a', 'g']);
  const replace = run(flam, shift);
  expect(replace.added).toHaveLength(1);
  expect(replace.reasons.get('Linked child note')).toBe(1);
  const remove = run({ kind: 'remove' });
  expect([...remove.removed]).toEqual(['g']);
  expect(remove.parents.get('a')).toBeNull();
  expect(remove.velocityShapes.size).toBe(0);
  expect([...prepareChoke(notes, map, ['a', 'g'], bounds)(null).removed]).toEqual(['c']);
  expect(plan([hit, { ...grace, durationBeats: 0 }])(drag, shift).reasons.get('Hidden or incomplete')).toBe(1);
});

it('shapes visible incomplete hits after humanize and resets independently of ornaments', () => {
  const result = plan([{ ...hit, durationBeats: 0 }, { ...hit, id: 'b', tick: -1 }], ['a', 'b'])(ghost);
  expect(result.velocityShapes.get('a')).toEqual(ghost);
  expect(result.reasons.get('Hidden')).toBe(1);
  const shaped = { ...hit, velocityShape: ghost, ornament: { kind: drag.kind } };
  const [rendered] = applyScopedTransforms([shaped], [{ scope: { kind: 'track' }, quantize: null,
    humanize: { seed: 1, maxVelocityChange: 10, maxOffsetBeats: 0 } }]);
  expect(rendered.velocity).toBe(40);
  const reset = plan([shaped])({ kind: 'resetVelocityShape' });
  expect(reset.velocityShapes.get('a')).toBeNull();
  expect(reset.removed.size).toBe(0);
});

it('limits generated strokes per command', () => {
  const notes = Array.from({ length: 1001 }, (_, i) => ({ ...hit, id: String(i), tick: beat + i * 2, durationBeats: 1 / beat }));
  expect(() => plan(notes, notes.map(n => n.id))(drag, shift)).toThrow('Limit of 2000 generated notes exceeded');
});
