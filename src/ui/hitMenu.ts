import type { DrumMap } from '../domain/types';
import type { Placement } from './hitClipboard';

export type HitAction = Placement | 'Copy' | 'Cut' | 'Delete';
const actions: HitAction[] = ['Copy', 'Cut', 'Paste', 'Paste at Next Beat', 'Paste at Next Bar',
  'Duplicate', 'Duplicate to Next Bar', 'Delete'];

export function showHitMenu(event: MouseEvent, map: DrumMap, selection: boolean, clipboard: boolean,
                            run: (action: HitAction) => void, change: (pitch: number) => void, signal: AbortSignal) {
  const menu = document.createElement('dialog');
  menu.className = 'popover hit-menu';
  menu.setAttribute('aria-label', 'Hit actions');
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
  for (const action of actions)
    button(action, action.startsWith('Paste') ? !clipboard : !selection, () => { menu.close(); run(action); });
  menu.onpointerdown = e => { if (e.target === menu) menu.close(); };
  const remove = () => menu.remove();
  menu.onclose = () => { signal.removeEventListener('abort', remove); remove(); };
  signal.addEventListener('abort', remove, { once: true });
  document.body.append(menu);
  menu.showModal();
  position();
}
