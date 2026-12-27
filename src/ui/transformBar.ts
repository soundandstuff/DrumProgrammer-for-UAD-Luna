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

export function mountTransformBar(main: HTMLElement, lock: EditLock,
  setQuantize: (config: QuantizeConfig, scope: TransformScope) => Promise<void>,
  setHumanize: (config: HumanizeConfig, scope: TransformScope) => Promise<void>, signal: AbortSignal,
  previewHumanize?: (config: HumanizeConfig | null, scope: TransformScope) => void) {
  const bar = document.createElement('fieldset');
  bar.id = 'transforms';
  bar.innerHTML = `
    <label>Scope<select><option>Track</option><option>Clips</option><option>Selection</option></select></label>
    <select multiple size="2" aria-label="Active clips"></select>
    <button>Use selected hits’ clips</button>
    <fieldset></fieldset>`;
  main.before(bar);
  const [kind, clips] = bar.querySelectorAll('select');
  const useSelected = bar.querySelector('button')!;
  const controls = bar.querySelector('fieldset')!;
  let view: View;
  let signature: string | undefined;
  let bindings = new AbortController();
  let sliders: ReturnType<typeof bindSlider>[] = [];
  const focusable = () => controls.querySelectorAll<HTMLElement>('button, select, [role=slider]');

  function setDisabled(disabled: boolean) {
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
    const clipIds = Array.from(clips.selectedOptions, option => option.value);
    const scope: TransformScope = kind.value === 'Clips' ? { kind: 'clips', clipIds }
      : kind.value === 'Selection' ? { kind: 'selection', noteIds: [...view.selected] } : { kind: 'track' };
    clips.hidden = useSelected.hidden = scope.kind !== 'clips';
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
      const input = document.createElement('div');
      const output = document.createElement('output');
      const format = (v: number) => unit === '±' ? '±' + v : v + unit;
      const slider = bindSlider(input, options.signal, {
        label: name === 'Strength' ? 'Quantize Strength' : name === 'Timing' ? 'Humanize Timing' : name,
        min: 0, max, value, format, output, lock, preview,
        onPreviewEnd: () => preview?.(null),
        save: v => submit(() => save(v)),
      });
      slider.setDisabled(controls.disabled || bar.disabled);
      sliders.push(slider);
      label.append(name, input, output);
      controls.append(label);
    }

    controls.append('Quantize');
    range('Strength', q.strength * 100, 100, '%', strength => setQuantize({ ...q, strength: strength / 100 }, scope));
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
    range('Swing', q.swing * 100, 100, '%', swing => setQuantize({ ...q, swing: swing / 100 }, scope));
    button('Reset quantize', () => setQuantize({ ...q, strength: 0, swing: 0 }, scope));
    controls.append('Humanize');
    const timing = h.maxOffsetBeats * 1000;
    range('Timing', timing, Math.max(125, Math.ceil(timing)), '‰',
      v => setHumanize({ ...h, maxOffsetBeats: v / 1000 }, scope));
    range('Humanize Vel', h.maxVelocityChange, Math.max(30, Math.ceil(h.maxVelocityChange)), '±',
      v => setHumanize({ ...h, maxVelocityChange: v }, scope),
      v => previewHumanize?.(v === null ? null : { ...h, maxVelocityChange: v }, scope));
    button(`Re-roll seed (${h.seed})`, () => setHumanize({ ...h, seed: h.seed + 1 }, scope));
    button('Reset humanize', () => setHumanize({ ...h, maxOffsetBeats: 0, maxVelocityChange: 0 }, scope));
    restoreFocus?.();
  }

  function cancel() {
    sliders.forEach(slider => slider.cancel());
  }

  function update(next: View) {
    const automatic = autoScope(next, signature);
    if (automatic) {
      signature = automatic.signature;
      kind.value = automatic.kind;
    }
    const chosen = automatic?.kind === 'Clips' ? next.lunaSelectedClips
      : new Set(view?.trackId === next.trackId ? Array.from(clips.selectedOptions, o => o.value) : []);
    view = next;
    clips.replaceChildren();
    for (const [id, beat] of view.clips) {
      const option = new Option(`Clip ${clips.length + 1} · beat ${beat + 1}`, id, false, chosen.has(id));
      clips.add(option);
    }
    render();
  }

  function selectHitClips() {
    for (const option of clips.options) option.selected = view.selectedClips.has(option.value);
  }
  kind.addEventListener('change', () => {
    if (kind.value === 'Clips' && !clips.selectedOptions.length) selectHitClips();
    render();
  }, { signal });
  clips.addEventListener('change', render, { signal });
  useSelected.addEventListener('click', () => {
    selectHitClips();
    render();
  }, { signal });
  function dispose() {
    bindings.abort();
    bar.remove();
  }
  return { update, cancel, setDisabled, dispose };
}
