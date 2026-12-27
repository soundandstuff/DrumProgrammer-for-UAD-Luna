import { afterEach, expect, it, vi } from 'vitest';
import { bindSlider } from './slider';

afterEach(() => vi.unstubAllGlobals());

function setup(bipolar = false) {
  const host = new EventTarget();
  vi.stubGlobal('window', host);
  const attributes = new Map<string, string>();
  const root = Object.assign(new EventTarget(), {
    innerHTML: '', classList: { add: vi.fn() },
    tabIndex: -1, focus: vi.fn(), style: { setProperty: vi.fn() },
    setAttribute: (key: string, value: string) => attributes.set(key, value),
    getBoundingClientRect: () => ({ left: 10, width: 200 }),
    hasPointerCapture: () => true, setPointerCapture: vi.fn(), releasePointerCapture: vi.fn(),
  });
  const lock = { begin: vi.fn(() => true), end: vi.fn(), commit: vi.fn() };
  const save = vi.fn(), preview = vi.fn();
  const slider = bindSlider(root as unknown as HTMLElement, new AbortController().signal, {
    label: 'Strength', value: 20, ...(bipolar ? { min: -30, max: 30, center: 0 } : { min: 0, max: 100 }),
    format: v => v + '%', lock, save, preview,
  });
  function fire(type: string, clientX = 90, key = '') {
    const target = ['pointerdown', 'keydown', 'dblclick'].includes(type) ? root : host;
    target.dispatchEvent(Object.assign(new Event(type), { button: 0, pointerId: 1, clientX, key }));
  }
  return { slider, root, attributes, save, preview, lock, fire };
}

it.each(['pointerup', 'mouseup'])('jumps on press and saves a drag once on window %s', type => {
  const { fire, save, preview, attributes, lock } = setup();
  fire('pointerdown');
  expect(attributes.get('aria-valuetext')).toBe('40%');
  fire('pointermove', 160);
  expect(preview.mock.calls).toEqual([[40], [75]]);
  expect(save).not.toHaveBeenCalled();
  fire(type);
  fire('pointermove', 200);
  fire('mouseup');
  expect(attributes.get('aria-valuenow')).toBe('75');
  expect(lock.end).toHaveBeenCalledTimes(1);
  expect(save.mock.calls).toEqual([[75]]);
});

it.each(['pointercancel', 'blur'])('reverts on %s', type => {
  const { fire, save, preview, lock } = setup();
  fire('pointerdown');
  fire(type);
  fire('mouseup');
  expect(preview).toHaveBeenLastCalledWith(20);
  expect(lock.end).toHaveBeenCalledTimes(1);
  expect(save).not.toHaveBeenCalled();
});

it('supports keyboard steps, pages and bounds and ignores input when disabled', () => {
  const { slider, root, attributes, fire, save, lock } = setup();
  slider.setDisabled(true);
  expect(root.tabIndex).toBe(-1);
  expect(attributes.get('aria-disabled')).toBe('true');
  fire('pointerdown');
  fire('keydown', 0, 'End');
  expect(lock.begin).not.toHaveBeenCalled();
  slider.setDisabled(false);
  expect(root.tabIndex).toBe(0);
  for (const key of ['ArrowLeft', 'ArrowUp', 'PageUp', 'PageDown', 'Home', 'ArrowDown', 'End', 'ArrowRight'])
    fire('keydown', 0, key);
  expect(save.mock.calls.flat()).toEqual([19, 20, 30, 20, 0, 100]);
});

it('fills from the center and snaps only during pointer input', () => {
  const { root, fire, attributes, save } = setup(true);
  expect(root.classList.add).toHaveBeenCalledWith('bipolar');
  expect(root.innerHTML).toContain('center-tick');
  const style = root.style.setProperty;
  expect(style).toHaveBeenCalledWith('--center', '50%');
  fire('pointerdown', 60);
  expect(style).toHaveBeenCalledWith('--fill-left', '25%');
  expect(style).toHaveBeenCalledWith('--fill-width', '25%');
  fire('pointermove', 113);
  expect(attributes.get('aria-valuenow')).toBe('0');
  fire('pointerup');
  for (const key of ['ArrowLeft', 'ArrowRight', 'ArrowRight']) fire('keydown', 0, key);
  fire('dblclick');
  fire('dblclick');
  expect(save.mock.calls.flat()).toEqual([0, -1, 0, 1, 0]);
});
