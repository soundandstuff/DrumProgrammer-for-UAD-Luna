import type { LunaAdapter } from '../luna/lunaAdapter';
import type { EditLock } from './drumGrid';

export function mountVariantsBar(adapter: LunaAdapter, lock: EditLock,
                                 report: (error: unknown) => void, signal: AbortSignal) {
  const bar = document.getElementById('variants')!;
  const list = document.createElement('div');
  const add = document.createElement('button');
  add.textContent = '+';
  add.title = 'Save / Duplicate as new variant';
  add.setAttribute('aria-label', 'New variant');
  add.onclick = () => void lock.commit(() => adapter.createVariant());
  bar.replaceChildren(list, add);
  let track: string | undefined;
  let disabled = true;

  function updateButtons() {
    add.disabled = disabled;
    for (const { label, remove } of pills.values()) {
      remove.disabled = disabled;
      // Keep receiving dblclick while the first click's switch holds the edit lock.
      label.setAttribute('aria-disabled', String(disabled));
    }
  }

  function rename(id: string, label: HTMLButtonElement) {
    const input = document.createElement('input');
    input.value = label.textContent ?? '';
    input.setAttribute('aria-label', 'Rename variant');
    label.replaceWith(input);
    function finish(cancel: boolean) {
      input.onblur = null;
      input.replaceWith(label);
      if (!cancel && label.isConnected && input.value.trim() !== label.textContent)
        void adapter.renameVariant(id, input.value).catch(report);
    }
    input.onkeydown = event => {
      event.stopPropagation();
      if (event.isComposing || (event.key !== 'Enter' && event.key !== 'Escape')) return;
      event.preventDefault();
      finish(event.key === 'Escape');
      label.focus({ preventScroll: true });
    };
    input.onblur = () => finish(false);
    input.focus();
    input.select();
  }

  function pill(id: string) {
    const element = document.createElement('span');
    const label = document.createElement('button');
    const remove = document.createElement('button');
    label.onclick = () => {
      if (!disabled && id !== adapter.activeVariantId) void lock.commit(() => adapter.switchVariant(id));
    };
    label.ondblclick = () => rename(id, label);
    remove.textContent = '×';
    remove.onclick = () => void lock.commit(() => adapter.deleteVariant(id));
    element.append(label, remove);
    return { element, label, remove };
  }

  // Keep the same click targets through storage pushes and the second click of a rename.
  const pills = new Map<string, ReturnType<typeof pill>>();
  function render() {
    track = adapter.trackId;
    const variants = adapter.variants;
    const active = adapter.activeVariantId;
    for (const [id, p] of pills) {
      if (variants.some(v => v.id === id)) continue;
      p.element.remove();
      pills.delete(id);
    }
    variants.forEach(({ id, name }, index) => {
      const p = pills.get(id) ?? pill(id);
      pills.set(id, p);
      p.label.textContent = name;
      p.label.title = name + ' — Double-click to rename';
      p.label.setAttribute('aria-pressed', String(id === active));
      p.remove.title = 'Delete ' + name;
      p.remove.setAttribute('aria-label', p.remove.title);
      if (list.children[index] !== p.element) list.insertBefore(p.element, list.children[index] ?? null);
      if (id === active) p.element.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    });
    updateButtons();
  }

  const stop = adapter.onVariantsChange(render);
  signal.addEventListener('abort', () => { stop(); bar.replaceChildren(); });
  return (blocked: boolean) => {
    disabled = blocked;
    if (track !== adapter.trackId) render();
    else updateButtons();
  };
}
