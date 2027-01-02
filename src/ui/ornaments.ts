import { prepareOrnament, type OrnamentEdit, type OrnamentOptions, type OrnamentPreview } from '../domain/ornaments';
import type { LunaAdapter } from '../luna/lunaAdapter';
import { contextMenu } from './hitMenu';

export function ornamentsMenu(event: MouseEvent, signal: AbortSignal, adapter: LunaAdapter,
                              noteIds: string[], preview: (changes?: OrnamentPreview) => void,
                              apply: (edit: OrnamentEdit) => void) {
  const { menu, position, open } = contextMenu(event, signal, 'Ornaments');
  const notes = adapter.engine.getRenderedNotes(), ids = new Set(noteIds);
  const plan = prepareOrnament(notes, adapter.engine.activeMap, noteIds, adapter.clipBounds);
  menu.className = 'popover length-menu';
  menu.innerHTML = `<strong>Ornaments</strong>
    <div class="ornament-tabs"><button>Flam</button><button>Drag</button><button>Ghost</button></div>
    <section>
      <label>Offset (ms)<input type="number" value="25" min="5" max="250"></label>
      <label>Velocity (%)<input type="number" value="60" min="1" max="100"></label>
    </section>
    <section>
      <label>Strokes<select><option>2</option><option>3</option></select></label>
      <label>Spacing (ms)<input type="number" value="35" min="5" max="250"></label>
      <label>Start Vel (%)<input type="number" value="40" min="1" max="100"></label>
      <label>End Vel (%)<input type="number" value="60" min="1" max="100"></label>
    </section>
    <section>
      <label>Velocity<input type="number" value="40" min="1" max="127"></label>
      <button>Reset Velocity Shape</button>
    </section>
    <output></output>
    <div class="actions"><button>Remove Ornaments</button><button>Cancel</button><button>Apply</button></div>`;
  const [offset, level, spacing, start, end, velocity] = menu.querySelectorAll('input');
  const count = menu.querySelector('select')!, output = menu.querySelector('output')!;
  const tabs = menu.querySelectorAll<HTMLButtonElement>('.ornament-tabs button');
  const panels = menu.querySelectorAll('section');
  const [reset, remove, cancel, submit] = menu.querySelectorAll<HTMLButtonElement>('section button, .actions button');
  reset.disabled = !notes.some(n => ids.has(n.id) && n.velocityShape);
  remove.disabled = !notes.some(n => (ids.has(n.id) && n.ornament) ||
    (n.link?.kind === 'ornament' && (ids.has(n.id) || ids.has(n.link.parentId))));
  function commit(options: OrnamentOptions) {
    menu.close();
    apply({ kind: 'ornament', noteIds, options });
  }
  let active = 0;
  function update() {
    tabs.forEach((tab, i) => {
      tab.setAttribute('aria-pressed', String(i === active));
      panels[i].hidden = i !== active;
    });
    const shift = adapter.lengthShift;
    offset.disabled = spacing.disabled = !shift;
    const options: OrnamentOptions = active === 0
      ? { kind: 'flam', offsetMs: offset.valueAsNumber, velocityPercent: level.valueAsNumber }
      : active === 1 ? { kind: 'drag', count: count.value === '2' ? 2 : 3, spacingMs: spacing.valueAsNumber,
        startVelocityPercent: start.valueAsNumber, endVelocityPercent: end.valueAsNumber }
      : { kind: 'ghost', velocity: velocity.valueAsNumber };
    try {
      const result = plan(options, shift);
      preview(result.preview);
      output.textContent = result.message;
      submit.disabled = false;
      submit.onclick = () => commit(options);
    } catch (error) {
      preview();
      output.textContent = error instanceof Error ? error.message : String(error);
      submit.disabled = true;
    }
    position();
  }
  tabs.forEach((tab, i) => tab.onclick = () => { active = i; update(); });
  menu.oninput = update;
  menu.onkeydown = e => {
    if (e.key === 'Enter' && !e.isComposing && e.target !== cancel && e.target !== remove && e.target !== reset) {
      e.preventDefault();
      submit.click();
    }
  };
  reset.onclick = () => commit({ kind: 'resetVelocityShape' });
  remove.onclick = () => commit({ kind: 'remove' });
  cancel.onclick = () => menu.close();
  menu.addEventListener('close', () => preview(), { once: true });
  open();
  update();
  return menu;
}
