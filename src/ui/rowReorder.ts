import type { RowLayout } from '../domain/rowLayout';
import { rowHeight } from './gridMath';
import { applyRowMove, rowMove, type GridRow, type MoveCommand } from './rowFilter';

type Action = ReturnType<typeof rowMove> & { source: GridRow };
type Drag = {
  pointer: number;
  grip: HTMLElement;
  start: number;
  y: number;
  action: Action;
};

export function rowGrip() {
  const grip = document.createElement('span');
  grip.className = 'row-grip';
  grip.tabIndex = 0;
  grip.setAttribute('role', 'button');
  grip.setAttribute('aria-haspopup', 'dialog');
  grip.title = 'Drag to reorder or click for move commands';
  return grip;
}

export function mountRowReorder(labels: HTMLElement, main: HTMLElement, signal: AbortSignal,
                                allowed: () => boolean, apply: (change: (layout: RowLayout, rows: GridRow[]) => RowLayout) => void,
                                extra?: (dialog: HTMLDialogElement, row: GridRow) => void) {
  const options = { signal };
  const line = document.createElement('div');
  line.className = 'row-insertion';
  let rows: GridRow[] = [];
  let context = '';
  let menu: HTMLDialogElement | undefined;
  let drag: Drag | undefined;
  let frame = 0;
  let suppressClick = false;

  function cancel() {
    menu?.close();
    menu = undefined;
    if (!drag) return;
    const { grip, pointer } = drag;
    drag = undefined;
    suppressClick = true;
    if (grip.hasPointerCapture(pointer)) grip.releasePointerCapture(pointer);
    line.remove();
    cancelAnimationFrame(frame);
  }

  function target(event: Event) {
    const row = event.target instanceof Element && event.target.closest<HTMLElement>('.instrument');
    if (!row || !allowed()) return;
    const index = Number(row.dataset.index);
    return { ...rowMove(rows, index), source: rows[index] };
  }

  function open(event: Event, x: number, y: number) {
    const action = target(event);
    if (!action || drag || menu?.open) return;
    const { from, last, source } = action;
    const dialog = document.createElement('dialog');
    dialog.className = 'popover hit-menu row-menu';
    dialog.setAttribute('aria-label', 'Move row');
    menu = dialog;
    function command(name: Exclude<MoveCommand, object>, to: number) {
      const button = document.createElement('button');
      button.textContent = name;
      button.disabled = to < 0 || to > last || to === from;
      button.onclick = () => {
        if (!dialog.open) return;
        dialog.close();
        apply((layout, current) => applyRowMove(layout, current, source, name));
      };
      dialog.append(button);
    }
    command('Move Up', from - 1);
    command('Move Down', from + 1);
    command('Move to Top', 0);
    command('Move to Bottom', last);
    extra?.(dialog, source);
    dialog.onpointerdown = e => { if (e.target === dialog) dialog.close(); };
    dialog.onkeydown = e => {
      if (e.key === ' ' && e.target instanceof HTMLButtonElement) e.target.blur();
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      e.preventDefault();
      const items = [...dialog.querySelectorAll<HTMLButtonElement>('button:enabled')];
      const current = items.findIndex(item => item === document.activeElement);
      const next = current + (e.key === 'ArrowDown' ? 1 : -1);
      items[(next + items.length) % items.length]?.focus();
    };
    dialog.onclose = () => {
      if (menu === dialog) menu = undefined;
      dialog.remove();
    };
    document.body.append(dialog);
    dialog.showModal();
    dialog.style.left = Math.max(4, Math.min(x, innerWidth - dialog.offsetWidth - 4)) + 'px';
    dialog.style.top = Math.max(4, Math.min(y, innerHeight - dialog.offsetHeight - 4)) + 'px';
  }

  labels.addEventListener('contextmenu', event => {
    if (!(event.target instanceof Element && event.target.closest('.instrument'))) return;
    event.preventDefault();
    open(event, event.clientX, event.clientY);
  }, options);
  labels.addEventListener('keydown', event => {
    const field = event.target;
    if (!(field instanceof HTMLElement && field.closest('.instrument')) || event.isComposing) return;
    if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10') &&
        !(event.key === 'Enter' && field.matches('.row-grip'))) return;
    event.preventDefault();
    const rect = field.getBoundingClientRect();
    open(event, rect.left, rect.bottom);
  }, options);
  labels.addEventListener('click', event => {
    if (!(event.target instanceof HTMLElement && event.target.matches('.row-grip'))) return;
    if (event.detail && suppressClick) return;
    open(event, event.clientX, event.clientY);
  }, options);

  function insertion({ action, y }: Drag) {
    const at = (y - labels.getBoundingClientRect().top) / rowHeight;
    const { boundaries, from } = action;
    let slot = 0;
    while (slot < boundaries.length - 1 && at >= (boundaries[slot] + boundaries[slot + 1]) / 2) slot++;
    line.style.top = boundaries[slot] * rowHeight + 'px';
    return slot;
  }

  function scroll() {
    if (!drag) return;
    const { top, bottom } = main.getBoundingClientRect();
    const delta = drag.y < top + 16 ? -8 : drag.y > bottom - 16 ? 8 : 0;
    if (delta) {
      main.scrollTop += delta;
      insertion(drag);
    }
    frame = requestAnimationFrame(scroll);
  }

  labels.addEventListener('pointerdown', event => {
    const grip = event.target;
    if (event.button || event.ctrlKey || drag || !(grip instanceof HTMLElement && grip.matches('.row-grip'))) return;
    suppressClick = false;
    const action = target(event);
    if (!action) return;
    grip.setPointerCapture(event.pointerId);
    drag = { pointer: event.pointerId, grip, start: event.clientY, y: event.clientY, action };
  }, options);
  window.addEventListener('pointermove', event => {
    if (!drag || event.pointerId !== drag.pointer) return;
    drag.y = event.clientY;
    if (!line.isConnected) {
      if (Math.abs(drag.y - drag.start) < 3) return;
      labels.append(line);
      frame = requestAnimationFrame(scroll);
    }
    insertion(drag);
  }, options);
  window.addEventListener('pointerup', event => {
    if (!drag || event.pointerId !== drag.pointer) return;
    const { from, boundaries, source } = drag.action;
    drag.y = event.clientY;
    const slot = line.isConnected ? insertion(drag) : undefined;
    cancel();
    suppressClick = slot !== undefined;
    if (slot !== undefined && slot !== from && slot !== from + 1) {
      const before = slot < boundaries.length - 1 ? rows[boundaries[slot]].key : undefined;
      apply((layout, current) => applyRowMove(layout, current, source, { before }));
    }
  }, options);
  function cancelPointer(event: PointerEvent) {
    if (event.pointerId === drag?.pointer) cancel();
  }
  window.addEventListener('pointercancel', cancelPointer, options);
  labels.addEventListener('lostpointercapture', cancelPointer, options);
  window.addEventListener('keydown', event => {
    if (drag && event.key === 'Escape') {
      event.preventDefault();
      cancel();
    }
  }, { signal, capture: true });
  window.addEventListener('blur', cancel, options);
  signal.addEventListener('abort', cancel);

  return {
    cancel,
    update(next: GridRow[], identity: string) {
      if (identity !== context) cancel();
      rows = next;
      context = identity;
    },
  };
}
