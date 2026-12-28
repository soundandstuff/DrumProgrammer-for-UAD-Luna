import type { LunaAdapter } from '../luna/lunaAdapter';
import type { EditVariantSummary } from '../luna/variants';
import type { EditLock } from './drumGrid';
import { mountPopover } from './popover';

function title(v: EditVariantSummary) {
  return v.name + (v.rating ? ' ★' + v.rating : '');
}

export function mountVariantsBar(adapter: LunaAdapter, lock: EditLock,
                                 report: (error: unknown) => void, signal: AbortSignal) {
  const bar = document.getElementById('variants')!;
  bar.innerHTML = `<button title="Versions">Versions</button>
    <div class="popover" hidden>
      <div class="versions"></div>
      <button>+ New Version</button>
      <div class="editor" hidden>
        <label>Rename<input></label>
        <div class="actions" role="group" aria-label="Rating"></div>
        <textarea aria-label="Notes" placeholder="Notes on this version…" rows="2"></textarea>
        <button>Delete</button>
      </div>
    </div>`;
  const { trigger, panel, close } = mountPopover(bar, signal);
  const list = panel.querySelector('.versions')!;
  const editor = panel.querySelector<HTMLElement>('.editor')!;
  const [add, remove] = panel.querySelectorAll('button');
  const name = editor.querySelector('input')!;
  const notes = editor.querySelector('textarea')!;
  const rows = new Map<string, HTMLButtonElement>();
  let active: EditVariantSummary | undefined;
  let track: string | undefined;
  let disabled = true;

  add.onclick = () => void lock.commit(() => adapter.createVariant());
  remove.onclick = () => {
    const id = active?.id;
    if (id) void lock.commit(() => adapter.deleteVariant(id));
  };
  function failed(error: unknown) {
    if (!signal.aborted) { report(error); render(); }
  }
  name.onblur = () => {
    if (signal.aborted || !active || track !== adapter.trackId) return;
    name.value = name.value.trim() || active.name;
    if (name.value !== active.name) void adapter.renameVariant(active.id, name.value).catch(failed);
  };
  notes.onblur = () => {
    if (!signal.aborted && active && track === adapter.trackId && notes.value !== (active.notes ?? ''))
      void adapter.updateVariantMeta(active.id, { notes: notes.value }).catch(failed);
  };
  let hovered: number | null = null;
  function renderStars() {
    const rating = hovered ?? active?.rating ?? 0;
    stars.forEach((star, i) => {
      const filled = i < rating;
      star.textContent = filled ? '★' : '☆';
      star.classList.toggle('filled', filled);
      star.setAttribute('aria-pressed', String(active?.rating === i + 1));
    });
  }
  const stars = [1, 2, 3, 4, 5].map(value => {
    const star = document.createElement('button');
    star.title = value + (value === 1 ? ' star' : ' stars');
    star.setAttribute('aria-label', star.title);
    star.onclick = () => {
      if (!active) return;
      const rating = active.rating === value ? 0 : value;
      void adapter.updateVariantMeta(active.id, { rating }).catch(failed);
    };
    star.addEventListener('pointerenter', event => {
      if (event.pointerType === 'touch') return;
      hovered = value;
      renderStars();
    });
    editor.querySelector('.actions')!.append(star);
    return star;
  });
  editor.querySelector('.actions')!.addEventListener('pointerleave', () => {
    hovered = null;
    renderStars();
  });

  function updateButtons() {
    add.disabled = remove.disabled = disabled;
    for (const row of rows.values()) row.disabled = disabled;
  }

  function render() {
    if (track !== adapter.trackId) close();
    track = adapter.trackId;
    const variants = adapter.variants;
    const next = variants.find(v => v.id === adapter.activeVariantId);
    const switched = active?.id !== next?.id;
    active = next;
    trigger.textContent = active ? title(active) : 'Versions';
    trigger.setAttribute('aria-label', active ? 'Versions, ' + title(active) : 'Versions');
    editor.hidden = !active;
    if (active) {
      if (switched || document.activeElement !== name) name.value = active.name;
      if (switched || document.activeElement !== notes) notes.value = active.notes ?? '';
      if (switched) hovered = null;
      renderStars();
    }
    for (const [id, row] of rows) {
      if (variants.some(v => v.id === id)) continue;
      row.remove();
      rows.delete(id);
    }
    variants.forEach((v, index) => {
      const row = rows.get(v.id) ?? document.createElement('button');
      rows.set(v.id, row);
      row.onclick = () => {
        if (v.id !== active?.id) void lock.commit(() => adapter.switchVariant(v.id));
      };
      row.textContent = title(v) + (v.notes ? ' — ' + v.notes : '');
      row.title = row.textContent;
      row.setAttribute('aria-pressed', String(v.id === active?.id));
      if (list.children[index] !== row) list.insertBefore(row, list.children[index] ?? null);
    });
    updateButtons();
  }

  const stop = adapter.onVariantsChange(render);
  signal.addEventListener('abort', () => { stop(); bar.replaceChildren(); });
  render();
  return (blocked: boolean) => {
    disabled = blocked;
    if (track !== adapter.trackId) render();
    else updateButtons();
  };
}
