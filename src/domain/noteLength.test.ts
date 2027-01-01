import { expect, it, vi } from 'vitest';
import { TrackEngine } from '../engine/trackEngine';
import { getBuiltInMap } from './builtInMaps';
import type { Hit } from './noteEditing';
import { planLength, type LengthInput, type Shift } from './noteLength';
import { LUNA_TICKS_PER_BEAT as beat } from './transform';

const bounds = new Map([['c', { id: 'c', absoluteStart: 8, lengthBeats: 4, active: true, layer: 0 }]]);
function hit(id: string, start: number, duration = 0.5, channel = 9): Hit {
  return { id, channel, clipId: 'c', pitch: 42, originalMidi: 42, articulationId: null,
    tick: start * beat, startBeats: start, baseStartBeats: start, durationBeats: duration, velocity: 80, baseVelocity: 80 };
}
const a = hit('a', 1), b = hit('b', 3, 0.25);
function plan(length: LengthInput, notes = [a, b], shift?: Shift) {
  return planLength(notes, { kind: 'length', noteIds: ['a', 'b'], length }, bounds, shift);
}

it('sets and scales without losing the first duration, ignores no-ops and adopts external lengths', async () => {
  const write = vi.fn();
  const engine = new TrackEngine(write);
  const map = getBuiltInMap('gm')!;
  engine.loadFromClips('kit', [{ ...a, muted: false }], map);
  const apply = (length: LengthInput) => engine.applyExpression('Length', { kind: 'length', noteIds: ['a'], length }, bounds);
  await apply({ kind: 'set', unit: 'beats', value: 1, saveDefault: true });
  await apply({ kind: 'scale', percent: 150 });
  await apply({ kind: 'scale', percent: 100 });
  expect(write).toHaveBeenCalledTimes(2);
  expect(engine.document.notes[0]).toMatchObject({ durationBeats: 1.5, lengthEdit: { originalBeats: 0.5 } });
  await engine.applyNoteEdit('Draw', { kind: 'insert', pitch: 42, beats: [10.5], velocity: 90, durationBeats: 0.1 }, bounds);
  expect(engine.document.notes[1].durationBeats).toBe(1);
  await apply({ kind: 'reset' });
  expect(engine.document.notes[0].durationBeats).toBe(0.5);
  await apply({ kind: 'scale', percent: 200 });
  engine.loadFromClips('kit', [{ ...a, muted: false, durationBeats: 0.8 }], map);
  expect(engine.document.notes[0].lengthEdit).toBeUndefined();
});

it('legato follows the same channel and leaves the last hit alone', () => {
  const result = plan({ kind: 'legato' }, [b, hit('other', 2, 0.1, 0), a]);
  expect(result.changes).toEqual(new Map([['a', 2]]));
  expect(result.last).toBe(1);
});

it('limits the whole drag, rejects numeric overflow and only allows shortening existing overlaps', () => {
  expect([...plan({ kind: 'drag', deltaBeats: 3 }).changes.values()]).toEqual([1.25, 1]);
  expect(plan({ kind: 'drag', deltaBeats: -3 }).changes.get('b')).toBe(1 / beat);
  expect(() => plan({ kind: 'set', unit: 'beats', value: 1.1 })).toThrow(/clip/);
  expect(() => plan({ kind: 'drag', deltaBeats: 2 }, [a, hit('other', 2)])).toThrow(/next/);
  expect(plan({ kind: 'scale', percent: 80 }, [hit('a', 1, 3), b]).changes.get('a')).toBe(2.4);
  expect(plan({ kind: 'reset' }, [hit('a', 1, 0), hit('b', -1)]).skipped).toBe(2);
});

it('converts milliseconds at each absolute start and requires a tempo map', () => {
  const length = { kind: 'set', unit: 'ms', value: 100 } as const;
  expect(() => plan(length)).toThrow(/Tempo/);
  expect([...plan(length, [a, b], (start, ms) => ms / (start < 10 ? 500 : 1000)).changes.values()])
    .toEqual([0.2, 0.1]);
});
