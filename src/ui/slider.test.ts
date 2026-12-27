import { afterEach, expect, it, vi } from 'vitest';
import { bindSlider } from './slider';

afterEach(() => vi.unstubAllGlobals());

function drag() {
  const host = new EventTarget();
  vi.stubGlobal('window', host);
  const input = Object.assign(new EventTarget(), {
    value: '20',
    blur: vi.fn(), setPointerCapture: vi.fn(), hasPointerCapture: () => true, releasePointerCapture: vi.fn(),
  });
  Object.defineProperty(input, 'valueAsNumber', { get: () => Number(input.value) });
  const lock = { begin: () => true, end: vi.fn(), commit: vi.fn() };
  const save = vi.fn();
  bindSlider(input as unknown as HTMLInputElement, new AbortController().signal, { lock, save });
  function fire(type: string) {
    const target = ['pointerdown', 'change'].includes(type) ? input : host;
    target.dispatchEvent(Object.assign(new Event(type), { button: 0, pointerId: 1 }));
  }
  fire('pointerdown');
  input.value = '42';
  return { input, save, lock, fire };
}

it.each(['pointerup', 'mouseup', 'change', 'pointercancel', 'blur'])('ends a slider once on %s', type => {
  const { input, save, lock, fire } = drag();
  fire(type);
  fire('change');
  fire('mouseup');
  expect(input.releasePointerCapture).toHaveBeenCalledWith(1);
  expect(input.blur).toHaveBeenCalledTimes(1);
  expect(lock.end).toHaveBeenCalledTimes(1);
  const cancelled = type === 'pointercancel' || type === 'blur';
  expect(save.mock.calls).toEqual(cancelled ? [] : [[42]]);
  for (const value of ['43', '44']) {
    input.value = value;
    fire('change');
  }
  expect(save.mock.calls.slice(-2)).toEqual([[43], [44]]);
  expect(input.blur).toHaveBeenCalledTimes(1);
});
