import type { DrumMap } from '../domain/types';
import { mapGroups, USER_PRESETS } from './mapPicker';
import { mountPopover } from './popover';
import { presetTags, tagButton } from './presetTags';

export function mountMapMenu(root: HTMLElement, all: () => readonly DrumMap[], select: (map: DrumMap) => void,
                             edit: (map: DrumMap) => void, signal: AbortSignal) {
  root.innerHTML = `<button aria-label="Drum map"><span></span></button>
    <div class="popover libraries" hidden></div><div class="popover kits" hidden></div>`;
  const kits = root.querySelector<HTMLElement>('.kits')!;
  let parent: HTMLButtonElement | undefined;
  let activeId: string | undefined;

  function collapse() {
    if (kits.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
    parent?.setAttribute('aria-expanded', 'false');
    parent = undefined;
    kits.hidden = true;
  }
  const { trigger, panel, close } = mountPopover(root, signal, collapse);

  function position() {
    if (!parent) return;
    const { left, right } = panel.getBoundingClientRect();
    const { top } = parent.getBoundingClientRect();
    const space = innerWidth - right - 4;
    const flip = space < 280 && left - 4 > space;
    kits.style.width = Math.min(280, flip ? left - 4 : space) + 'px';
    kits.style.left = (flip ? left - kits.offsetWidth : right) + 'px';
    kits.style.top = Math.max(4, Math.min(top - 5, innerHeight - kits.offsetHeight - 4)) + 'px';
  }

  function row(map: DrumMap) {
    const item = document.createElement('div');
    item.className = 'kit';
    const button = document.createElement('button');
    button.title = button.textContent = map.name;
    if (map.id === activeId) button.setAttribute('aria-current', 'true');
    button.onclick = () => { close(); select(map); };
    item.append(button);
    if (map.userPreset) {
      const editTags = document.createElement('button');
      editTags.title = 'Edit tags for ' + map.name;
      editTags.textContent = 'Tags';
      editTags.onclick = () => { close(); edit(map); };
      item.append(editTags);
      if (map.tags?.length) {
        const pills = document.createElement('span');
        pills.className = 'tags';
        for (const tag of map.tags) {
          const pill = document.createElement('span');
          pill.className = 'tag';
          pill.title = pill.textContent = tag;
          pills.append(pill);
        }
        button.append(pills);
      }
    }
    return item;
  }

  function expand(button: HTMLButtonElement, maps: DrumMap[]) {
    if (parent === button) return;
    collapse();
    parent = button;
    button.setAttribute('aria-expanded', 'true');
    const filters = document.createElement('div');
    filters.className = 'tags';
    const list = document.createElement('div');
    const tags = presetTags(maps);
    let filter = '';
    function render() {
      filters.replaceChildren(...tags.map(tag => {
        const pill = tagButton(tag, () => {
          filter = filter === tag ? '' : tag;
          render();
          filters.querySelectorAll('button')[tags.indexOf(tag)].focus();
        });
        pill.setAttribute('aria-pressed', String(filter === tag));
        return pill;
      }));
      const visible = maps.filter(map => !filter || map.tags?.some(t => t.toLowerCase() === filter.toLowerCase()));
      list.replaceChildren(...visible.map(row));
      if (!maps.length) list.textContent = 'Import or duplicate a map with ⋯';
      kits.scrollTop = 0;
      position();
    }
    kits.replaceChildren(filters, list);
    kits.hidden = false;
    render();
  }

  trigger.addEventListener('click', () => {
    if (!panel.hidden) return;
    panel.style.maxHeight = Math.max(100, innerHeight - trigger.getBoundingClientRect().bottom - 7) + 'px';
    panel.replaceChildren(...mapGroups(all()).map(([label, maps]) => {
      const button = document.createElement('button');
      button.textContent = button.title = label;
      button.setAttribute('aria-expanded', 'false');
      if (label === USER_PRESETS && maps.length) {
        const count = document.createElement('span');
        count.className = 'tag';
        count.textContent = String(maps.length);
        button.append(count);
      }
      button.onmouseenter = () => expand(button, maps);
      button.onclick = () => {
        expand(button, maps);
        kits.querySelector('button')?.focus();
      };
      return button;
    }));
  }, { capture: true, signal });
  trigger.addEventListener('click', () => {
    if (!panel.hidden) panel.querySelector('button')?.focus();
  }, { signal });
  panel.addEventListener('scroll', () => {
    if (!parent) return;
    const row = parent.getBoundingClientRect();
    const bounds = panel.getBoundingClientRect();
    if (row.bottom <= bounds.top || row.top >= bounds.bottom) collapse();
    else position();
  }, { signal });
  window.addEventListener('resize', close, { signal });
  root.addEventListener('keydown', event => {
    const button = event.target;
    if (!(button instanceof HTMLButtonElement) || !event.key.startsWith('Arrow')) return;
    event.preventDefault();
    event.stopPropagation();
    const inKits = kits.contains(button);
    if (button === trigger) trigger.click();
    else if (event.key === 'ArrowLeft') {
      parent?.focus();
      collapse();
    } else if (event.key === 'ArrowRight') {
      if (!inKits) button.click();
    } else {
      if (!inKits) collapse();
      const buttons = [...(inKits ? kits : panel).querySelectorAll('button')];
      const delta = event.key === 'ArrowDown' ? 1 : -1;
      buttons[(buttons.indexOf(button) + delta + buttons.length) % buttons.length].focus();
    }
  }, { signal });

  return {
    close,
    setDisabled(disabled: boolean) {
      trigger.disabled = disabled;
      if (disabled) close();
    },
    update(map?: DrumMap) {
      activeId = map?.id;
      trigger.title = trigger.querySelector('span')!.textContent = map?.name ?? 'Drum map';
    },
  };
}
