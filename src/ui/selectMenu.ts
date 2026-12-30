import {
  invertSelectionHits, scopedHits, selectAllHits, selectBarHits, selectBeatHits, selectMutedHits,
  selectVelocityHits, type SelectableHit, type SelectionScope,
} from '../domain/selection';
import type { LunaAdapter } from '../luna/lunaAdapter';
import { mountPopover } from './popover';

type Filter = (hits: readonly SelectableHit[]) => Set<string>;

export function mountSelectMenu(adapter: LunaAdapter, selected: ReadonlySet<string>,
                                select: (filter: Filter) => void, signal: AbortSignal) {
  const root = document.getElementById('select-menu')!;
  root.innerHTML = `<button title="Smart Selection">Select</button>
    <div class="popover" hidden>
      <label>Scope<select>
        <option value="track">Whole Track</option>
        <option value="clips">Selected Clips</option>
        <option value="selection">Current Selection</option>
      </select></label>
      <div class="actions"><button>Select All</button><button>Invert Selection</button></div>
      <div class="actions"><button>Current Bar</button><button>Select Muted</button></div>
      <div class="beats" role="group" aria-label="Beats"></div>
      <button>Select Beats</button>
      <div class="actions">
        <label>Min<input type="number" min="1" max="127" value="1"></label>
        <label>Max<input type="number" min="1" max="127" value="127"></label>
      </div>
      <button>Select Velocity</button>
    </div>`;
  const { trigger, panel, close } = mountPopover(root, signal);
  const scope = panel.querySelector('select')!;
  const [all, invert, bar, muted, byBeat, velocity] = panel.querySelectorAll('button');
  const [min, max] = panel.querySelectorAll('input');
  const beats = panel.querySelector<HTMLElement>('.beats')!;
  scope.onchange = () => scope.blur();
  trigger.addEventListener('click', () => {
    if (!panel.hidden) return;
    scope.options[1].disabled = !adapter.selectedClipIds.length;
    scope.options[2].disabled = !selected.size;
    if (scope.selectedOptions[0]?.disabled) scope.value = 'track';
    const count = Math.max(1, Math.min(16, adapter.timeSignature.numerator));
    if (count !== beats.childElementCount) {
      beats.innerHTML = Array.from({ length: count }, (_, i) =>
        `<label><input type="checkbox" value="${i + 1}">${i + 1}</label>`).join('');
      byBeat.disabled = true;
    }
  }, { capture: true, signal });

  function apply(filter: Filter) {
    const mode = scope.value as SelectionScope;
    const clips = new Set(adapter.selectedClipIds);
    close();
    select(hits => filter(scopedHits(hits, mode, selected, clips)));
  }

  all.onclick = () => apply(selectAllHits);
  invert.onclick = () => apply(hits => invertSelectionHits(hits, selected));
  muted.onclick = () => apply(selectMutedHits);
  bar.onclick = () => {
    const current = adapter.barBeat(adapter.playheadBeats).bar;
    apply(hits => selectBarHits(hits, current));
  };
  beats.onchange = () => { byBeat.disabled = !beats.querySelector(':checked'); };
  byBeat.onclick = () => {
    const checked = beats.querySelectorAll<HTMLInputElement>(':checked');
    const values = new Set([...checked].map(input => Number(input.value)));
    apply(hits => selectBeatHits(hits, values));
  };
  velocity.onclick = () => {
    if (!min.reportValidity() || !max.reportValidity()) return;
    const lo = Number(min.value || 1), hi = Number(max.value || 127);
    apply(hits => selectVelocityHits(hits, lo, hi));
  };
  return (disabled: boolean) => {
    trigger.disabled = disabled;
    if (disabled && !panel.hidden) close();
  };
}
