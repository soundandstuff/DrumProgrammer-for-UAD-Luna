import { afterEach, expect, it, vi } from 'vitest';
import { autoScope, formatVelocity, mountTransformBar } from './transformBar';

it('follows hits, then timeline clips, and preserves manual scope until selection changes', () => {
  const view = { trackId: 'kit', selected: new Set<string>(), lunaSelectedClips: new Set<string>() };
  const track = autoScope(view)!;
  expect(track.kind).toBe('Track');
  view.lunaSelectedClips.add('verse');
  const clips = autoScope(view, track.signature)!;
  expect(clips.kind).toBe('Clips');
  view.selected = new Set(['b', 'a']);
  const hits = autoScope(view, clips.signature)!;
  expect(hits.kind).toBe('Selection');
  view.selected = new Set(['a', 'b']);
  expect(autoScope(view, hits.signature)).toBeUndefined();
  expect(autoScope({ ...view, trackId: 'other' }, hits.signature)?.kind).toBe('Selection');
});

it('shows compression percentages, neutral zero and positive variation', () => {
  expect([-30, -15, -1, 0, 12, 45].map(formatVelocity)).toEqual(['-100%', '-50%', '-3%', '0', '±12', '±45']);
});

afterEach(() => vi.unstubAllGlobals());

function setup() {
  const sliders = new Map<string, EventTarget>();
  const buttons: Array<EventTarget & { textContent: string }> = [];
  // Only the persistent toolbar elements need identities between renders.
  const inputs: Array<{ checked: boolean }> = [];
  function element() {
    return Object.assign(new EventTarget(), {
      style: { setProperty: vi.fn() }, classList: { add: vi.fn() },
      removeAttribute: vi.fn(),
      focus: vi.fn(), hasPointerCapture: () => false,
      getBoundingClientRect: () => ({ left: 0, width: 60 }),
      setAttribute(this: EventTarget, name: string, value: string) {
        if (name === 'aria-label') sliders.set(value, this);
      },
      querySelectorAll: () => [],
      append: vi.fn(), replaceChildren: vi.fn(), add: vi.fn(),
      querySelector: (selector: string): unknown => elements[selector] ?? element(),
      value: '', textContent: '', hidden: false, checked: false,
    });
  }
  const kind = element(), toggle = element(), useSelected = element();
  const picker = element(), popover = element(), list = element();
  popover.querySelector = selector => selector === 'button' ? useSelected : list;
  picker.querySelector = selector => selector === 'button' ? toggle : popover;
  const elements: Record<string, unknown> = { select: kind, '.clip-picker': picker, fieldset: element() };
  vi.stubGlobal('document', Object.assign(new EventTarget(), {
    createElement(tag: string) {
      const el = element();
      if (tag === 'button') buttons.push(el);
      if (tag === 'input') inputs.push(el);
      return el;
    },
  }));
  vi.stubGlobal('Option', class {});
  const lock = { begin: vi.fn(() => true), end: vi.fn(), commit: vi.fn() };
  const save = vi.fn(), preview = vi.fn(), quantize = vi.fn(), previewQuantize = vi.fn();
  const bar = mountTransformBar({ before: vi.fn() } as unknown as HTMLElement,
    lock, quantize, save, new AbortController().signal, preview, previewQuantize);
  const view = { trackId: 'kit', selected: new Set(['hit']), selectedClips: new Set(['a']),
    lunaSelectedClips: new Set(['b']), clips: new Map([['a', 0], ['b', 4]]), settings: [] };
  bar.update(view);
  return {
    bar, view, kind, toggle, popover, inputs, list, useSelected, lock, save, preview, quantize, previewQuantize,
    slider: (name: string) => sliders.get(name)!, velocity: () => sliders.get('Humanize Vel')!,
    button: (name: string) => buttons.slice().reverse().find(b => b.textContent === name)!,
  };
}

it('toggles active clips, uses selected hits and remembers an explicit Track scope', () => {
  const { bar, view, kind, toggle, popover, inputs, list, useSelected } = setup();
  kind.value = 'Clips';
  kind.dispatchEvent(new Event('change'));
  toggle.dispatchEvent(new Event('click'));
  expect(popover.hidden).toBe(false);
  inputs[1].checked = true;
  list.dispatchEvent(new Event('change'));
  expect(toggle.textContent).toBe('All clips');
  useSelected.dispatchEvent(new Event('click'));
  expect(toggle.textContent).toBe('Clip 1 · beat 1');
  view.selected.clear();
  bar.selectTrackScope(view);
  bar.update(view);
  expect(kind.value).toBe('Track');
  expect(popover.hidden).toBe(true);
});

it('saves the velocity reset after the first click commits across a toolbar render', async () => {
  vi.stubGlobal('window', new EventTarget());
  const { bar, view, lock, save, velocity } = setup();
  let finish!: () => void;
  save.mockReturnValueOnce(new Promise<void>(resolve => { finish = resolve; }));
  lock.commit.mockImplementation(async edit => {
    bar.setDisabled(true);
    await edit();
    bar.setDisabled(false);
  });
  const input = velocity();
  input.dispatchEvent(Object.assign(new Event('pointerdown'), { pointerId: 1, button: 0, clientX: 45 }));
  window.dispatchEvent(Object.assign(new Event('pointerup'), { pointerId: 1 }));
  bar.update(view);
  expect(velocity()).toBe(input);
  velocity().dispatchEvent(new Event('dblclick'));
  expect(save.mock.calls.map(([config]) => config.maxVelocityChange)).toEqual([15]);
  finish();
  await vi.waitFor(() => expect(save.mock.calls.map(([config]) => config.maxVelocityChange)).toEqual([15, 0]));
});

it('ignores a velocity double-click during a drag or with an empty selection scope', () => {
  vi.stubGlobal('window', new EventTarget());
  const { bar, view, kind, lock, preview, velocity } = setup();
  velocity().dispatchEvent(Object.assign(new Event('pointerdown'), { pointerId: 1, button: 0, clientX: 45 }));
  velocity().dispatchEvent(new Event('dblclick'));
  bar.cancel();
  view.selected.clear();
  bar.update({ ...view, settings: [{
    scope: { kind: 'selection', noteIds: [] }, quantize: null,
    humanize: { maxVelocityChange: 12, maxOffsetBeats: 0, seed: 1 },
  }] });
  kind.value = 'Selection';
  kind.dispatchEvent(new Event('change'));
  preview.mockClear();
  velocity().dispatchEvent(new Event('dblclick'));
  expect(preview).not.toHaveBeenCalled();
  expect(lock.commit).not.toHaveBeenCalled();
});

it.each([
  ['Quantize Strength', { strength: 0.8 }],
  ['Swing', { swing: 0.8 }],
  ['Humanize Timing', { maxOffsetBeats: 0.1 }],
] as const)('previews %s during the drag and commits the same selection once on release', (name, change) => {
  vi.stubGlobal('window', new EventTarget());
  const { slider, lock, save, preview, quantize, previewQuantize } = setup();
  lock.commit.mockImplementation(edit => edit());
  const timing = name === 'Humanize Timing';
  const show = timing ? preview : previewQuantize;
  const apply = timing ? save : quantize;
  const scope = { kind: 'selection', noteIds: ['hit'] };
  slider(name).dispatchEvent(Object.assign(new Event('pointerdown'), { pointerId: 1, button: 0, clientX: 0 }));
  window.dispatchEvent(Object.assign(new Event('pointermove'), { pointerId: 1, clientX: 48 }));
  expect(show).toHaveBeenLastCalledWith(expect.objectContaining(change), scope);
  expect(lock.commit).not.toHaveBeenCalled();
  window.dispatchEvent(Object.assign(new Event('pointerup'), { pointerId: 1 }));
  expect(apply).toHaveBeenCalledTimes(1);
  expect(apply).toHaveBeenCalledWith(show.mock.calls.at(-1)![0], scope);
});

it('clears swing previews on cancel or return to the original value without saving', () => {
  vi.stubGlobal('window', new EventTarget());
  const { slider, lock, previewQuantize, bar } = setup();
  const down = () => slider('Swing').dispatchEvent(Object.assign(new Event('pointerdown'),
    { pointerId: 1, button: 0, clientX: 30 }));
  down();
  bar.cancel();
  expect(previewQuantize).toHaveBeenLastCalledWith(null, expect.anything());
  down();
  window.dispatchEvent(Object.assign(new Event('pointermove'), { pointerId: 1, clientX: 0 }));
  window.dispatchEvent(Object.assign(new Event('pointerup'), { pointerId: 1 }));
  expect(previewQuantize).toHaveBeenLastCalledWith(null, expect.anything());
  expect(lock.commit).not.toHaveBeenCalled();
});

it('offers a new humanize variation and resets both amounts for each transform', () => {
  const { bar, view, button, lock, save, quantize } = setup();
  lock.commit.mockImplementation(edit => edit());
  const scope = { kind: 'selection' as const, noteIds: ['hit'] };
  const humanize = { seed: 4, maxOffsetBeats: 0.1, maxVelocityChange: 12 };
  bar.update({ ...view, settings: [{
    scope, humanize, quantize: { gridBeats: 1, strength: 0.8, swing: 0.5 },
  }] });
  const variation = button('New variation');
  expect(variation).toMatchObject({
    title: 'Generate a new random timing and velocity humanize variation',
    ariaLabel: 'New humanize variation',
  });
  variation.dispatchEvent(new Event('click'));
  expect(save).toHaveBeenCalledWith({ ...humanize, seed: 5 }, scope);
  button('Reset humanize').dispatchEvent(new Event('click'));
  expect(save).toHaveBeenLastCalledWith({ seed: 4, maxOffsetBeats: 0, maxVelocityChange: 0 }, scope);
  button('Reset quantize').dispatchEvent(new Event('click'));
  expect(quantize).toHaveBeenCalledWith({ gridBeats: 1, strength: 0, swing: 0 }, scope);
});
