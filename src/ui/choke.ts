import { prepareChoke, type ChokeEdit, type ChokeOptions } from '../domain/choke';
import { contextMenu } from './hitMenu';
import { fillGrid, type lengthMenu } from './noteLength';

export const chokeMenu: typeof lengthMenu = (event, signal, adapter, noteIds, step, preview, apply) => {
  const { menu, position, open } = contextMenu(event, signal, 'Cymbal Choke');
  const notes = adapter.engine.getRenderedNotes(), map = adapter.engine.activeMap;
  const plan = prepareChoke(notes, map, noteIds, adapter.clipBounds);
  menu.className = 'popover length-menu';
  menu.innerHTML = `<strong>Cymbal Choke</strong>
    <label>After<select><option value="ms">Milliseconds</option><option value="grid">Grid</option></select></label>
    <label>Milliseconds<input type="number" value="250" min="10" max="10000"></label>
    <label>Division<select></select></label>
    <label>Method<select><option value="auto">Automatic</option>
      <option value="articulation">Choke Articulation</option><option value="length">Note Length</option>
    </select></label>
    <label>Choke by<select><option value="">Same cymbal</option></select></label>
    <output></output>
    <div class="actions"><button>Remove Choke</button><button>Cancel</button><button>Apply</button></div>`;
  const [unit, grid, method, by] = menu.querySelectorAll('select');
  const value = menu.querySelector('input')!, output = menu.querySelector('output')!;
  const [remove, cancel, submit] = menu.querySelectorAll('button');
  const removal = plan(null);
  remove.disabled = !removal.removed.size && !removal.changes.size;
  if (!adapter.lengthShift) {
    unit.options[0].disabled = true;
    unit.value = 'grid';
  }
  fillGrid(grid, step);
  for (const row of map.entries) by.add(new Option(row.name + ' (' + row.midi + ')', String(row.midi)));
  function update() {
    const ms = unit.value === 'ms', length = method.value === 'length';
    grid.parentElement!.hidden = ms;
    value.parentElement!.hidden = !ms;
    by.parentElement!.hidden = length;
    const options: ChokeOptions = {
      method: method.value as ChokeOptions['method'], unit: ms ? 'ms' : 'grid',
      value: ms ? value.valueAsNumber : Number(grid.value),
      ...(!length && by.value && { by: Number(by.value) }),
    };
    const edit: ChokeEdit = { kind: 'choke', noteIds, options };
    try {
      const result = plan(options, adapter.lengthShift);
      preview(result.preview);
      output.textContent = [...result.methods, result.message].filter(Boolean).join('\n');
      submit.disabled = false;
      submit.onclick = () => { menu.close(); apply(edit); };
    } catch (error) {
      preview();
      output.textContent = String(error);
      submit.disabled = true;
    }
    position();
  }
  menu.oninput = update;
  menu.onkeydown = e => {
    if (e.key === 'Enter' && !e.isComposing && e.target !== cancel && e.target !== remove) {
      e.preventDefault();
      submit.click();
    }
  };
  remove.onclick = () => { menu.close(); apply({ kind: 'choke', noteIds, options: null }); };
  cancel.onclick = () => menu.close();
  menu.addEventListener('close', () => preview(), { once: true });
  open();
  update();
  return menu;
};
