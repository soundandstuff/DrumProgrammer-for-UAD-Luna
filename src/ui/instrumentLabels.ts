import type { LunaAdapter } from '../luna/lunaAdapter';
import type { EditLock } from './drumGrid';
import { rowGrip } from './rowReorder';
import { rowHeight } from './gridMath';
import type { GridRow, GroupRow } from './rowFilter';

export function speakerButton() {
  const speaker = document.createElement('button');
  speaker.className = 'speaker';
  speaker.innerHTML = `<svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true">
    <path fill="currentColor" d="M1 6h3l4-3v10l-4-3H1z"/>
    <path fill="none" stroke="currentColor" stroke-linecap="round" d="M10 5q3 3 0 6M12 3q5 5 0 10"/>
  </svg>`;
  speaker.type = 'button';
  return speaker;
}

export function mountInstrumentLabels(labels: HTMLElement, adapter: LunaAdapter, lock: EditLock, signal: AbortSignal,
                                      onSelect: (pitch: number, additive: boolean) => void,
                                      onGroup: (group: GroupRow, additive: boolean) => void,
                                      onCollapse: (group: GroupRow, collapsed: boolean) => void,
                                      onMix: (edit: () => Promise<void>) => void,
                                      takeArrowRelease: (event: KeyboardEvent) => boolean) {
  const list = document.createElement('div');
  // Keep the focused field outside the recycled rows so filtering can move it without blurring.
  const editor = document.createElement('div');
  editor.className = 'name-editor';
  editor.hidden = true;
  const input = document.createElement('input');
  input.setAttribute('aria-label', 'Instrument name');
  const reset = resetButton();
  reset.textContent = reset.title;
  editor.append(input, reset);
  labels.replaceChildren(list, editor);
  let composing = false;
  let editing: { track: string; key: string; initial: string } | undefined;

  function save(track: string, key: string, value: string) {
    if (track === adapter.trackId) void lock.commit(() => adapter.engine.setCustomName(key, value));
  }

  function finish(value?: string) {
    if (!editing) return;
    const { track, key, initial } = editing;
    editing = undefined;
    composing = false;
    editor.hidden = true;
    input.blur();
    lock.end();
    if (value !== undefined && value !== initial) save(track, key, value);
  }

  function start(track: string, key: string, initial: string, custom: boolean, index: number) {
    if (track !== adapter.trackId || !lock.begin('rename')) return;
    editing = { track, key, initial };
    editor.style.top = index * rowHeight + 'px';
    input.value = initial;
    reset.hidden = !custom;
    editor.hidden = false;
    input.focus({ preventScroll: true });
    input.select();
  }

  function resetButton() {
    const button = document.createElement('button');
    button.title = 'Reset to default';
    button.setAttribute('aria-label', button.title);
    button.onmousedown = event => event.preventDefault();
    return button;
  }

  reset.onclick = () => finish('');
  editor.addEventListener('focusout', event => {
    if (event.relatedTarget instanceof Node && editor.contains(event.relatedTarget)) return;
    finish(input.value);
  });
  input.addEventListener('compositionstart', () => { composing = true; });
  input.addEventListener('compositionend', () => { composing = false; });
  input.onkeyup = event => event.stopPropagation();
  input.onkeydown = event => {
    event.stopPropagation();
    if (composing || event.isComposing || (event.key !== 'Enter' && event.key !== 'Escape')) return;
    event.preventDefault();
    finish(event.key === 'Enter' ? input.value : undefined);
  };
  signal.addEventListener('abort', () => {
    finish();
    labels.replaceChildren();
  });

  function mixButton(text: string) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'row-mix';
    button.textContent = text;
    button.ondblclick = event => event.stopPropagation();
    return button;
  }

  function updateGroup(row: Element, group: GroupRow) {
    const [toggle, label] = row.querySelectorAll('button');
    toggle.textContent = group.collapsed ? '▸' : '▾';
    toggle.setAttribute('aria-expanded', String(!group.collapsed));
    toggle.setAttribute('aria-label', (group.collapsed ? 'Expand ' : 'Collapse ') + group.name);
    toggle.onclick = () => onCollapse(group, !group.collapsed);
    toggle.onkeydown = toggle.onkeyup = event => {
      if (event.type === 'keyup' && (!takeArrowRelease(event) ||
          event.target !== toggle || document.activeElement !== toggle)) return;
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      onCollapse(group, event.key === 'ArrowLeft');
    };
    label.textContent = label.title = group.name;
    label.onclick = event => onGroup(group, event.shiftKey);
  }

  function createRow(group: boolean) {
    const row = document.createElement('div');
    row.className = 'instrument';
    row.append(rowGrip());
    const name = document.createElement('button');
    name.className = 'instrument-name';
    if (group) {
      row.classList.add('group');
      row.append(document.createElement('button'), name);
      return row;
    }
    const clear = resetButton();
    clear.className = 'instrument-reset';
    clear.innerHTML = `<svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true">
      <path fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"
        stroke-linejoin="round" d="M2 2v4h4M2 6a6 6 0 1 1 .6 5"/>
    </svg>`;
    const speaker = speakerButton();
    speaker.onclick = speaker.ondblclick = event => event.stopPropagation();
    row.append(mixButton('M'), mixButton('S'), name, clear, speaker);
    return row;
  }

  return (track: string | undefined, rows: GridRow[]) => {
    const { customNames: names, rowMix } = adapter.engine;
    const index = rows.findIndex(row => row.key === editing?.key);
    if (editing && (editing.track !== track || index < 0)) finish();
    if (editing) editor.style.top = index * rowHeight + 'px';
    while (list.childElementCount > rows.length) list.lastChild!.remove();
    if (!track) return;
    rows.forEach((item, i) => {
      let row = list.children[i];
      if (!row || row.classList.contains('group') !== !!item.children) {
        const next = createRow(!!item.children);
        if (row) row.replaceWith(next);
        else list.append(next);
        row = next;
      }
      const grip = row.querySelector<HTMLElement>('.row-grip')!;
      row.setAttribute('data-index', String(i));
      grip.setAttribute('aria-label', 'Move ' + (item.children ? item.name : names[item.key] ?? item.name));
      if (item.children) return updateGroup(row, item);
      const { key, pitch, name } = item;
      const [mute, solo, label, clear, speaker] = row.querySelectorAll('button');
      const display = names[key] ?? name;
      const muted = rowMix.muted.includes(pitch), soloed = rowMix.solo.includes(pitch);
      row.classList.toggle('row-muted', muted || (rowMix.solo.length > 0 && !soloed));
      mute.title = 'Mute ' + display;
      solo.title = 'Solo ' + display;
      for (const button of [mute, solo]) button.setAttribute('aria-label', button.title);
      mute.setAttribute('aria-pressed', String(muted));
      solo.setAttribute('aria-pressed', String(soloed));
      mute.onclick = event => { if (event.detail) mute.blur(); onMix(() => adapter.engine.toggleRowMute(pitch)); };
      solo.onclick = event => { if (event.detail) solo.blur(); onMix(() => adapter.engine.toggleRowSolo(pitch)); };
      label.textContent = label.title = display;
      const rename = () => start(track, key, display, !!names[key], i);
      label.ondblclick = rename;
      label.onclick = event => onSelect(pitch, event.shiftKey);
      label.onkeydown = event => {
        if (event.key === ' ') return label.blur();
        if (event.isComposing || event.altKey || event.metaKey || event.ctrlKey) return;
        if (event.key !== 'Enter' && event.key !== 'F2') return;
        event.preventDefault();
        if (event.key === 'F2') rename();
        else onSelect(pitch, event.shiftKey);
      };
      clear.hidden = !names[key];
      clear.onclick = () => save(track, key, '');
      speaker.dataset.pitch = String(pitch);
      speaker.title = 'Audition ' + display;
      speaker.setAttribute('aria-label', speaker.title);
    });
  };
}
