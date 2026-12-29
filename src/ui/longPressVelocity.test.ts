import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { velocityUpdates } from './inlineVelocityFader';
import {
  armLongPress, endLongPress, escapeFader, moveLongPress, selectOnClick, selectOnPointerDown,
  velocitiesToSave, type LongPress,
} from './longPressVelocity';

const hits = [{ id: 'a', velocity: 64 }, { id: 'b', velocity: 100 }, { id: 'c', velocity: 20 }];
const anchor = hits[0];

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function setup(selectedIds = ['a']) {
  const selected = new Set(selectedIds);
  const state: LongPress & { saves: unknown[]; preview?: unknown } = { delta: 0, saves: [] };
  const opened: string[][] = [];
  let closed = 0;
  selectOnPointerDown(selected, anchor.id, false);
  armLongPress(state, anchor, hits, selected, 10, 50, (_anchor, targets) => {
    opened.push(targets.map(t => t.id));
    return {
      move: (clientY: number) => velocityUpdates(targets, Math.round(50 - clientY)),
      close: () => { closed++; },
    };
  }, () => {});

  function release(clientY: number, shift = false) {
    if (state.fader) {
      const result = state.fader.move(clientY);
      state.preview = result.updates;
      const updates = velocitiesToSave(result);
      if (!updates) state.preview = undefined;
      endLongPress(state);
      if (updates) state.saves.push(updates);
      return;
    }
    moveLongPress(state, 10, clientY);
    selectOnClick(selected, anchor.id, shift, !!state.delta);
    endLongPress(state);
  }

  function escape() {
    if (!escapeFader(state)) return false;
    state.preview = undefined;
    return true;
  }

  return { state, selected, opened, release, escape, closed: () => closed };
}

it('does not open the fader on a short click and reduces the selection to the clicked note', () => {
  const g = setup(['a', 'b']);
  vi.advanceTimersByTime(219);
  g.release(50);
  vi.advanceTimersByTime(220);
  expect(g.opened).toEqual([]);
  expect(g.state.saves).toEqual([]);
  expect([...g.selected]).toEqual(['a']);
});

it('cancels the long press when the pointer moves more than 4 px before 220 ms', () => {
  const g = setup();
  expect(moveLongPress(g.state, 12, 52)).toBeUndefined();
  expect(g.state.press).toBeDefined();
  moveLongPress(g.state, 15, 50);
  vi.advanceTimersByTime(220);
  expect(g.state.press).toBeUndefined();
  expect(g.opened).toEqual([]);
});

it('opens the fader after 220 ms and saves the changed velocity once on release', () => {
  const g = setup();
  vi.advanceTimersByTime(220);
  expect(g.opened).toEqual([['a']]);
  moveLongPress(g.state, 10, 40);
  g.release(40);
  g.release(40);
  expect(g.state.saves).toEqual([[{ id: 'a', velocity: 74 }]]);
  expect(g.closed()).toBe(1);
});

it('does not save when the release leaves the velocity unchanged', () => {
  const g = setup();
  vi.advanceTimersByTime(220);
  g.release(50);
  expect(g.state.saves).toEqual([]);
  expect(g.state.preview).toBeUndefined();
});

it('cancels an open fader on Escape without saving and drops the preview', () => {
  const g = setup();
  vi.advanceTimersByTime(220);
  const fader = moveLongPress(g.state, 10, 30)!;
  g.state.preview = fader.move(30).updates;
  expect(g.state.preview).toEqual([{ id: 'a', velocity: 84 }]);
  expect(g.escape()).toBe(true);
  expect(g.state.fader).toBeUndefined();
  expect(g.state.preview).toBeUndefined();
  g.release(30);
  expect(g.state.saves).toEqual([]);
  expect(g.closed()).toBe(1);
});

it('keeps a multi-note selection and shifts every selected note together', () => {
  const g = setup(['a', 'b']);
  expect([...g.selected]).toEqual(['a', 'b']);
  vi.advanceTimersByTime(220);
  expect(g.opened).toEqual([['a', 'b']]);
  g.release(40);
  expect(g.state.saves).toEqual([[{ id: 'a', velocity: 74 }, { id: 'b', velocity: 110 }]]);
  expect([...g.selected]).toEqual(['a', 'b']);
});

it('keeps a selected group during Shift-drag and toggles only on a click', () => {
  const selected = new Set(['a', 'b']);
  const toggle = selectOnPointerDown(selected, 'a', true);
  expect([...selected]).toEqual(['a', 'b']);
  selectOnClick(selected, 'a', true, true, toggle);
  expect([...selected]).toEqual(['a', 'b']);
  selectOnClick(selected, 'a', true, false, selectOnPointerDown(selected, 'a', true));
  expect([...selected]).toEqual(['b']);
  selectOnClick(selected, 'a', true, false, selectOnPointerDown(selected, 'a', true));
  expect([...selected]).toEqual(['b', 'a']);
});
