import { expect, it } from 'vitest';
import { planInsert, type Bounds } from './noteEditing';
import { LUNA_TICKS_PER_BEAT as beat } from './transform';

const bounds: Bounds = new Map([['c', { id: 'c', absoluteStart: 0, lengthBeats: 4, active: true, layer: 0 }]]);

it('keeps pasted lengths and caps drawn lengths at a clip end', () => {
  const hit = { absoluteTick: 3.75 * beat, pitch: 36, articulationId: null, velocity: 100, durationBeats: 1, channel: 9, userMuted: false };
  expect(planInsert({ kind: 'paste', hits: [hit] }, [], bounds).fresh[0].durationBeats).toBe(1);
  const drawn = { kind: 'insert' as const, beats: [3.75], pitch: 36, velocity: 100, durationBeats: 1 };
  expect(planInsert(drawn, [], bounds).fresh[0].durationBeats).toBe(0.25);
});
