import { expect, it } from 'vitest';
import { selectedVelocity, velocityColor, shiftedVelocity, stemTop, velocityDelta } from './velocityMath';
import { gridParts, settingsFor } from './transformBar';

it('leaves a grab handle at minimum velocity and maps a full drag to the whole range', () => {
  expect(stemTop(1, 110)).toBe(106);
  expect(stemTop(127, 110)).toBe(0);
  expect(velocityDelta(106, 110)).toBe(126);
  expect(velocityDelta(0, 110)).toBe(0);
});

it('shifts a group by one rounded delta and clamps each hit independently', () => {
  const delta = velocityDelta(-10, 110);
  expect([5, 80, 100].map(v => shiftedVelocity(v, delta))).toEqual([1, 68, 88]);
  expect(shiftedVelocity(120, -delta)).toBe(127);
});

it('restores the saved division and modifier from beat lengths', () => {
  expect(gridParts(1 / 6)).toEqual({ division: '1_16', modifier: 'triplet' });
  expect(gridParts(0.75)).toEqual({ division: '1_8', modifier: 'dotted' });
});

it('matches exact clip sets without inheriting settings from another scope', () => {
  const quantize = { strength: 0.75, swing: 0, gridBeats: 1 };
  const settings = [{ scope: { kind: 'clips' as const, clipIds: ['b', 'a'] }, quantize, humanize: null }];
  expect(settingsFor(settings, { kind: 'clips', clipIds: ['a', 'b'] }).quantize).toEqual(quantize);
  expect(settingsFor(settings, { kind: 'clips', clipIds: ['a'] }).quantize.strength).toBe(0);
  expect(settingsFor(settings, { kind: 'selection', noteIds: ['a', 'b'] }).quantize.strength).toBe(0);
});

it('shows the selected range and colors velocity from cool through gold to red', () => {
  expect(selectedVelocity([])).toBe('Note Vel: —');
  expect(selectedVelocity([108])).toBe('Note Vel: 108');
  expect(selectedVelocity([112, 84, 94])).toBe('Note Vel: 84–112');
  expect([1, 95, 118, 127].map(velocityColor)).toEqual(['#6490B6', '#FFBB00', '#FC6D27', '#EF4444']);
});
