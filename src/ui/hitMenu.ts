import type { DrumMap } from '../domain/types';
import type { LunaAdapter } from '../luna/lunaAdapter';
import type { LoopSnap } from './gridMath';
import { isPaste, pasteTargetTick, type Placement } from './hitClipboard';

export type HitAction = Placement | 'Copy' | 'Cut' | 'Delete';
const actions: HitAction[] = ['Copy', 'Cut', 'Paste', 'Paste at Next Beat', 'Paste at Next Bar',
  'Duplicate', 'Duplicate to Next Bar', 'Delete'];

type PasteContext = { adapter: LunaAdapter; anchorBeat: number; snap?: LoopSnap };

export function contextMenu(event: MouseEvent, signal: AbortSignal, title: string) {
  const menu = document.createElement('dialog');
  menu.className = 'popover hit-menu';
  menu.setAttribute('aria-label', title);
  function button(label: string, disabled: boolean, click: () => void) {
    const item = document.createElement('button');
    item.textContent = label;
    item.disabled = disabled;
    item.onclick = click;
    menu.append(item);
  }
  function position() {
    menu.style.left = Math.max(4, Math.min(event.clientX, innerWidth - menu.offsetWidth - 4)) + 'px';
    menu.style.top = Math.max(4, Math.min(event.clientY, innerHeight - menu.offsetHeight - 4)) + 'px';
  }
  menu.onpointerdown = e => { if (e.target === menu) menu.close(); };
  const remove = () => menu.remove();
  menu.onclose = () => { signal.removeEventListener('abort', remove); remove(); };
  signal.addEventListener('abort', remove, { once: true });
  document.body.append(menu);
  return { menu, button, position, open() { menu.showModal(); position(); return menu; } };
}

export function showHitMenu(event: MouseEvent, map: DrumMap, selection: boolean, clipboard: PasteContext | undefined,
                            run: (action: HitAction, target?: number) => void,
                            change: (pitch: number) => void, signal: AbortSignal,
                            lengths: () => void, choke: () => void, ornaments: () => void) {
  const { menu, button, position, open } = contextMenu(event, signal, 'Hit actions');
  button('Expression ▾', !selection, () => {
    menu.replaceChildren();
    button('Note Length…', false, () => { menu.close(); lengths(); });
    button('Cymbal Choke…', false, () => { menu.close(); choke(); });
    button('Ornaments…', false, () => { menu.close(); ornaments(); });
    position();
    menu.querySelector('button')!.focus();
  });
  button('Change Articulation…', !selection, () => {
    const search = document.createElement('input');
    search.type = 'search';
    search.placeholder = 'Search articulations';
    menu.replaceChildren(search);
    for (const { name, note, midi } of map.entries)
      button(name + ' (' + note + ' / ' + midi + ')', false, () => { menu.close(); change(midi); });
    search.oninput = () => {
      for (const item of menu.querySelectorAll('button'))
        item.hidden = !item.textContent!.toLowerCase().includes(search.value.toLowerCase());
    };
    position();
    search.focus();
  });
  for (const action of actions) {
    const label = action === 'Paste' ? 'Paste at Playhead' : action;
    if (isPaste(action) && clipboard) {
      // Keep the displayed destination even if playback advances while the menu is open.
      const { adapter, anchorBeat, snap } = clipboard;
      const target = pasteTargetTick(adapter, action, anchorBeat, snap);
      button(`${label} (${adapter.formatBarBeat(target)})`, false, () => { menu.close(); run(action, target); });
    } else {
      button(label, isPaste(action) || !selection, () => { menu.close(); run(action); });
    }
  }
  return open();
}
