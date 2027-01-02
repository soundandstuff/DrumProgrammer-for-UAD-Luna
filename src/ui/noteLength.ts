import { prepareLength, type ExpressionEdit, type LengthInput } from '../domain/noteLength';
import type { RowLayout } from '../domain/rowLayout';
import type { LunaAdapter } from '../luna/lunaAdapter';
import { contextMenu } from './hitMenu';

export const showsLength = (layout: RowLayout, key: string) =>
  !!layout.showLengths !== !!layout.lengthRows?.includes(key);

export function lengthMenu(event: MouseEvent, signal: AbortSignal, adapter: LunaAdapter,
                           noteIds: string[], step: number, preview: (changes?: Map<string, number>) => void,
                           apply: (edit: ExpressionEdit) => void) {
  const { menu, position, open } = contextMenu(event, signal, 'Note Length');
  const notes = adapter.engine.getRenderedNotes();
  const plan = prepareLength(notes, noteIds, adapter.clipBounds);
  const ids = new Set(noteIds);
  const targets = notes.filter(n => ids.has(n.id));
  const singleRow = new Set(targets.map(n => n.pitch)).size === 1;
  menu.className = 'popover length-menu';
  menu.innerHTML = `<strong>Note Length</strong>
    <label>Action<select>
      <option value="set">Set</option><option value="scale">Scale</option>
      <option value="legato">Legato to Next Hit</option><option value="reset">Reset Note Length</option>
    </select></label>
    <label>Unit<select>
      <option value="grid">Grid</option><option value="beats">Beats</option>
      <option value="ms">Milliseconds</option>
    </select></label>
    <label>Length<select></select></label>
    <label>Value<input type="number" step="any"></label>
    <label><input type="checkbox">Use as default for new hits in this row</label>
    <output></output>
    <div class="actions"><button>Cancel</button><button>Apply</button></div>`;
  const [mode, unit, grid] = menu.querySelectorAll('select');
  const [value, save] = menu.querySelectorAll('input');
  const [cancel, submit] = menu.querySelectorAll('button');
  const output = menu.querySelector('output')!;
  unit.options[2].disabled = !adapter.lengthShift;
  fillGrid(grid, step);

  function update() {
    const set = mode.value === 'set', scale = mode.value === 'scale';
    unit.parentElement!.hidden = !set;
    grid.parentElement!.hidden = !set || unit.value !== 'grid';
    value.parentElement!.hidden = !scale && !(set && unit.value !== 'grid');
    value.parentElement!.firstChild!.textContent = scale ? 'Percent (10–400)' : 'Length';
    save.parentElement!.hidden = !set || !singleRow;
    const length: LengthInput = set
      ? { kind: 'set', unit: unit.value === 'ms' ? 'ms' : 'beats', saveDefault: singleRow && save.checked,
          value: unit.value === 'grid' ? Number(grid.value) : value.valueAsNumber }
      : scale ? { kind: 'scale', percent: value.valueAsNumber }
      : { kind: mode.value === 'reset' ? 'reset' : 'legato' };
    const edit: ExpressionEdit = { kind: 'length', noteIds, length };
    try {
      const result = plan(length, adapter.lengthShift);
      preview(result.changes);
      output.textContent = result.message || `Hits to change: ${result.changes.size}`;
      submit.disabled = false;
      submit.onclick = () => { menu.close(); apply(edit); };
    } catch (error) {
      preview();
      output.textContent = String(error);
      submit.disabled = true;
    }
    position();
  }
  menu.oninput = e => {
    if (e.target === mode || e.target === unit)
      value.value = mode.value === 'scale' || unit.value === 'ms' ? '100' : String(step);
    update();
  };
  menu.onkeydown = e => {
    if (e.key === 'Enter' && !e.isComposing && e.target !== cancel) {
      e.preventDefault();
      submit.click();
    }
  };
  cancel.onclick = () => menu.close();
  menu.addEventListener('close', () => preview(), { once: true });
  open();
  update();
  return menu;
}

export function fillGrid(grid: HTMLSelectElement, step: number) {
  for (const denominator of [1, 2, 4, 8, 16, 32, 64, 128]) {
    for (const [suffix, factor] of [['', 1], [' triplet', 2 / 3], [' dotted', 1.5]] as const) {
      const beats = 4 / denominator * factor;
      grid.add(new Option('1/' + denominator + suffix, String(beats), false, beats === step));
    }
  }
}
