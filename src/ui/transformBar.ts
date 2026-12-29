import { bindSlider } from './slider';
import { gridBeats, type GridDivision, type GridModifier } from '../domain/transform';
import type { HumanizeConfig, QuantizeConfig, TrackDocument, TransformScope } from '../domain/types';
import type { EditLock } from './drumGrid';

type Settings = TrackDocument['transforms'];
type View = {
  trackId?: string;
  clips: Map<string, number>;
  lunaSelectedClips: ReadonlySet<string>;
  selectedClips: Set<string>;
  selected: ReadonlySet<string>;
  settings: Settings;
};

type Selection = Pick<View, 'trackId' | 'selected' | 'lunaSelectedClips'>;

export function autoScope({ trackId, selected, lunaSelectedClips }: Selection, previous?: string) {
  const signature = JSON.stringify([trackId, [...selected].sort(), [...lunaSelectedClips].sort()]);
  if (signature === previous) return;
  const kind = selected.size ? 'Selection' : lunaSelectedClips.size ? 'Clips' : 'Track';
  return { signature, kind };
}

function scopeKey(scope: TransformScope) {
  if (scope.kind === 'track') return 'track';
  const ids = scope.kind === 'clips' ? scope.clipIds : scope.noteIds;
  return JSON.stringify([scope.kind, [...new Set(ids)].sort()]);
}

export function settingsFor(settings: Settings, scope: TransformScope) {
  const key = scopeKey(scope);
  let quantize: QuantizeConfig = { gridBeats: 0.25, strength: 0, swing: 0 };
  let humanize: HumanizeConfig = { maxOffsetBeats: 0, maxVelocityChange: 0, seed: 1 };
  for (const entry of settings) {
    if (scopeKey(entry.scope) !== key) continue;
    quantize = entry.quantize ?? quantize;
    humanize = entry.humanize ?? humanize;
  }
  return { quantize, humanize };
}

const divisions: GridDivision[] = ['1_4', '1_8', '1_16', '1_32', '1_64'];
const modifiers: GridModifier[] = ['normal', 'triplet', 'dotted'];

export function gridParts(beats: number) {
  for (const division of divisions) {
    for (const modifier of modifiers) {
      if (gridBeats(division, modifier) === beats) return { division, modifier };
    }
  }
}

export function formatVelocity(v: number) {
  if (v < 0) return Math.round(v / 30 * 100) + '%';
  return v === 0 ? '0' : '±' + v;
}

export function mountTransformBar(main: HTMLElement, lock: EditLock,
  setQuantize: (config: QuantizeConfig, scope: TransformScope) => Promise<void>,
  setHumanize: (config: HumanizeConfig, scope: TransformScope) => Promise<void>, signal: AbortSignal,
  previewHumanize?: (config: HumanizeConfig | null, scope: TransformScope) => void,
  previewQuantize?: (config: QuantizeConfig | null, scope: TransformScope) => void) {
  const bar = document.createElement('fieldset');
  bar.id = 'transforms';
  bar.innerHTML = `
    <label>Scope<select><option>Track</option><option>Clips</option><option>Selection</option></select></label>
    <div class="clip-picker">
      <button aria-expanded="false" title="Choose active clips"></button>
      <div class="clip-popover" hidden>
        <button>Use selected hits’ clips</button>
        <div class="clip-list"></div>
      </div>
    </div>
    <fieldset></fieldset>`;
  main.before(bar);
  const kind = bar.querySelector('select')!;
  const picker = bar.querySelector<HTMLElement>('.clip-picker')!;
  const toggle = picker.querySelector('button')!;
  const popover = picker.querySelector<HTMLElement>('.clip-popover')!;
  const useSelected = popover.querySelector('button')!;
  const list = popover.querySelector<HTMLElement>('.clip-list')!;
  const clips: HTMLInputElement[] = [];
  const checked = () => clips.filter(clip => clip.checked);
  const controls = bar.querySelector('fieldset')!;
  let view: View;
  let signature: string | undefined;
  let bindings = new AbortController();
  let velocity: { key: string; input: HTMLElement; saving: boolean; queued: boolean; reset?: () => void } | undefined;
  let sliders: ReturnType<typeof bindSlider>[] = [];
  const focusable = () => controls.querySelectorAll<HTMLElement>('button, select, [role=slider]');

  function setOpen(open: boolean) {
    popover.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
  }
  toggle.addEventListener('click', () => setOpen(popover.hidden), { signal });
  document.addEventListener('pointerdown', event => {
    if (!popover.hidden && !picker.contains(event.target as Node)) setOpen(false);
  }, { signal, capture: true });
  document.addEventListener('keydown', event => {
    if (!popover.hidden && event.key === 'Escape') {
      setOpen(false);
      toggle.focus();
    }
  }, { signal });

  function setDisabled(disabled: boolean, delayDimming = false) {
    if (disabled) setOpen(false);
    if (disabled && delayDimming) bar.setAttribute('data-delay-dimming', '');
    else bar.removeAttribute('data-delay-dimming');
    bar.disabled = disabled;
    sliders.forEach(slider => slider.setDisabled(disabled || controls.disabled));
  }

  // The controls keep the same order across renders. Disabling the bar can
  // blur the active element before the first render of a commit.
  function rememberFocus() {
    const index = Array.from(focusable()).indexOf(document.activeElement as HTMLElement);
    if (index < 0) return;
    const trackId = view.trackId;
    return () => {
      if (view.trackId === trackId && document.activeElement === document.body) {
        focusable()[index]?.focus({ preventScroll: true });
      }
    };
  }

  function render() {
    const restoreFocus = rememberFocus();
    bindings.abort();
    sliders = [];
    bindings = new AbortController();
    const options = { signal: bindings.signal };
    const active = checked();
    const clipIds = active.map(clip => clip.value);
    const scope: TransformScope = kind.value === 'Clips' ? { kind: 'clips', clipIds }
      : kind.value === 'Selection' ? { kind: 'selection', noteIds: [...view.selected] } : { kind: 'track' };
    picker.style.visibility = scope.kind === 'clips' ? 'visible' : 'hidden';
    if (scope.kind !== 'clips') setOpen(false);
    toggle.textContent = !active.length ? 'No clips' : active.length === clips.length ? 'All clips'
      : active.length === 1 ? active[0].title : active.length + ' clips';
    useSelected.disabled = !view.selectedClips.size;
    controls.disabled = !view.trackId || (scope.kind === 'clips' && !clipIds.length)
      || (scope.kind === 'selection' && !scope.noteIds.length);
    const { quantize: q, humanize: h } = settingsFor(view.settings, scope);
    // Replace the inputs so a late change from an old scope cannot edit the new one.
    controls.replaceChildren();
    function button(text: string, action: () => Promise<void>) {
      const button = document.createElement('button');
      button.textContent = text;
      button.addEventListener('click', () => submit(action), options);
      controls.append(button);
      return button;
    }
    async function submit(action: () => Promise<void>) {
      if (controls.disabled || bar.disabled) return;
      const restore = rememberFocus();
      await lock.commit(action);
      restore?.();
    }
    function range(name: string, value: number, max: number, unit: string,
                   save: (v: number) => Promise<void>, preview?: (v: number | null) => void) {
      const label = document.createElement('div');
      label.className = 'slider-label';
      const output = document.createElement('output');
      const bipolar = unit === '±';
      // Keep the double-click target and pending reset across same-scope renders.
      const key = bipolar ? JSON.stringify([view.trackId, scopeKey(scope)]) : undefined;
      if (key && velocity?.key !== key) {
        velocity = { key, input: document.createElement('div'), saving: false, queued: false };
      }
      const state = bipolar ? velocity : undefined;
      const input = state?.input ?? document.createElement('div');
      const format = bipolar ? formatVelocity : (v: number) => v + unit;
      const slider = bindSlider(input, options.signal, {
        label: name === 'Strength' ? 'Quantize Strength' : name === 'Timing' ? 'Humanize Timing' : name,
        min: bipolar ? Math.min(-30, Math.floor(value)) : 0, max, value, format, output, lock, preview,
        center: bipolar ? 0 : undefined, snapRadius: 1,
        onPreviewEnd: () => preview?.(null),
        onDisabledReset: () => {
          if (state?.saving && !controls.disabled) state.queued = true;
        },
        save: async v => {
          if (!state || v === 0) return submit(() => save(v));
          state.saving = true;
          try {
            await submit(() => save(v));
          } finally {
            state.saving = false;
          }
          if (state.queued && velocity === state && !signal.aborted) {
            state.queued = false;
            state.reset?.();
          }
        },
      });
      // A render during the save may still show the previous zero.
      if (state) state.reset = slider.reset;
      slider.setDisabled(controls.disabled || bar.disabled);
      sliders.push(slider);
      label.append(name, input, output);
      controls.append(label);
    }

    controls.append('Quantize');
    range('Strength', q.strength * 100, 100, '%',
      v => setQuantize({ ...q, strength: v / 100 }, scope),
      v => previewQuantize?.(v === null ? null : { ...q, strength: v / 100 }, scope));
    const parts = gridParts(q.gridBeats);
    const division = document.createElement('select'), modifier = document.createElement('select');
    division.ariaLabel = 'Quantize division';
    modifier.ariaLabel = 'Quantize modifier';
    if (!parts) division.add(new Option(q.gridBeats + ' beats', ''));
    for (const d of divisions) division.add(new Option(d.replace('_', '/'), d));
    for (const m of modifiers) modifier.add(new Option(m, m));
    division.value = parts?.division ?? '';
    modifier.value = parts?.modifier ?? 'normal';
    modifier.disabled = !parts;
    const setGrid = () => submit(() => setQuantize({
      ...q, gridBeats: gridBeats(division.value as GridDivision, modifier.value as GridModifier),
    }, scope));
    division.addEventListener('change', setGrid, options);
    modifier.addEventListener('change', setGrid, options);
    controls.append(division, modifier);
    range('Swing', q.swing * 100, 100, '%',
      v => setQuantize({ ...q, swing: v / 100 }, scope),
      v => previewQuantize?.(v === null ? null : { ...q, swing: v / 100 }, scope));
    button('Reset quantize', () => setQuantize({ ...q, strength: 0, swing: 0 }, scope));
    controls.append('Humanize');
    const timing = h.maxOffsetBeats * 1000;
    range('Timing', timing, Math.max(125, Math.ceil(timing)), '‰',
      v => setHumanize({ ...h, maxOffsetBeats: v / 1000 }, scope),
      v => previewHumanize?.(v === null ? null : { ...h, maxOffsetBeats: v / 1000 }, scope));
    range('Humanize Vel', h.maxVelocityChange, Math.max(30, Math.ceil(h.maxVelocityChange)), '±',
      v => setHumanize({ ...h, maxVelocityChange: v }, scope),
      v => previewHumanize?.(v === null ? null : { ...h, maxVelocityChange: v }, scope));
    const variation = button('New variation', () => setHumanize({ ...h, seed: h.seed + 1 }, scope));
    variation.title = 'Generate a new random timing and velocity humanize variation';
    variation.ariaLabel = 'New humanize variation';
    button('Reset humanize', () => setHumanize({ ...h, maxOffsetBeats: 0, maxVelocityChange: 0 }, scope));
    restoreFocus?.();
  }

  function cancel() {
    sliders.forEach(slider => slider.cancel());
  }

  function update(next: View, forceScope?: 'Track' | 'Selection') {
    const automatic = autoScope(next, signature);
    if (automatic) {
      signature = automatic.signature;
      kind.value = automatic.kind;
    }
    if (forceScope) kind.value = forceScope;
    const chosen = automatic?.kind === 'Clips' ? next.lunaSelectedClips
      : new Set(view?.trackId === next.trackId ? checked().map(clip => clip.value) : []);
    view = next;
    list.replaceChildren();
    clips.length = 0;
    for (const [id, beat] of view.clips) {
      const label = document.createElement('label');
      const clip = document.createElement('input');
      clip.type = 'checkbox';
      clip.value = id;
      clip.title = `Clip ${clips.length + 1} · beat ${beat + 1}`;
      clip.checked = chosen.has(id);
      clips.push(clip);
      label.append(clip, clip.title);
      list.append(label);
    }
    render();
  }

  function selectHitClips() {
    for (const clip of clips) clip.checked = view.selectedClips.has(clip.value);
  }
  kind.addEventListener('change', () => {
    if (kind.value === 'Clips' && !checked().length) selectHitClips();
    render();
  }, { signal });
  list.addEventListener('change', render, { signal });
  useSelected.addEventListener('click', () => {
    selectHitClips();
    render();
  }, { signal });
  function dispose() {
    velocity = undefined;
    bindings.abort();
    bar.remove();
  }
  function selectTrackScope(next = view) {
    update(next, 'Track');
  }
  return { update, selectTrackScope, cancel, setDisabled, dispose };
}
