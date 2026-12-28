import { expect, it } from 'vitest';
import { faderPlacement, velocityUpdates } from './inlineVelocityFader';

const rect = { left: 150, top: 80, width: 400, height: 300 };

it('places the fader beside the diamond and flips left at the right edge', () => {
  expect(faderPlacement(rect, { x: 50, y: 150 })).toEqual({ left: 213, top: 167, trackHeight: 96 });
  expect(faderPlacement(rect, { x: 390, y: 150 }).left).toBe(493);
});

it('clamps both vertical edges and shortens the track for a short grid', () => {
  expect(faderPlacement(rect, { x: 50, y: 5 }).top).toBe(80);
  expect(faderPlacement(rect, { x: 50, y: 295 }).top).toBe(254);
  expect(faderPlacement({ ...rect, height: 90 }, { x: 50, y: 45 }).trackHeight).toBe(60);
});

const note = { id: 'a', velocity: 64 };

it('updates a single hit and detects a return to its original velocity', () => {
  expect(velocityUpdates([note], 10)).toEqual({ updates: [{ id: 'a', velocity: 74 }], changed: true });
  expect(velocityUpdates([note], 0).changed).toBe(false);
});

it('shifts the selection relative to each original velocity and clips at both limits', () => {
  const targets = [{ id: 'b', velocity: 127 }, note, { id: 'c', velocity: 5 }];
  const values = (delta: number) => velocityUpdates(targets, delta).updates.map(n => n.velocity);
  expect(values(10)).toEqual([127, 74, 15]);
  expect(values(-10)).toEqual([117, 54, 1]);
  expect(velocityUpdates([targets[0]], 10).changed).toBe(false);
});
