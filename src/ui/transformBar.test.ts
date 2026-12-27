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

it('toggles active clips, uses selected hits and remembers an explicit Track scope', () => {
  // Only the persistent toolbar elements need identities between renders.
  const inputs: Array<{ checked: boolean }> = [];
  function element() {
    return Object.assign(new EventTarget(), {
      style: { setProperty: vi.fn() }, classList: { add: vi.fn() },
      setAttribute: vi.fn(), querySelectorAll: () => [],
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
      if (tag === 'input') inputs.push(el);
      return el;
    },
  }));
  vi.stubGlobal('Option', class {});
  const bar = mountTransformBar({ before: vi.fn() } as unknown as HTMLElement,
    { begin: vi.fn(), end: vi.fn(), commit: vi.fn() }, vi.fn(), vi.fn(), new AbortController().signal);
  const view = { trackId: 'kit', selected: new Set(['hit']), selectedClips: new Set(['a']),
    lunaSelectedClips: new Set(['b']), clips: new Map([['a', 0], ['b', 4]]), settings: [] };
  bar.update(view);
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
