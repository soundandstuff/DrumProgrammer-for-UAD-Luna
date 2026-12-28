import { normalizeTags } from '../domain/mapParser';
import type { DrumMap } from '../domain/types';

export function presetTags(maps: readonly DrumMap[]) {
  return normalizeTags(maps.flatMap(map => map.userPreset ? map.tags ?? [] : []))
    .sort((a, b) => a.localeCompare(b));
}

export function tagButton(tag: string, click: () => void) {
  const pill = document.createElement('button');
  pill.className = 'tag';
  pill.textContent = pill.title = tag;
  pill.onclick = click;
  return pill;
}

export function renderTagEditor(editor: HTMLElement, map: DrumMap, maps: readonly DrumMap[],
                                save: (tags: string[]) => void, cancel: () => void) {
  editor.innerHTML = `<strong></strong>
    <div class="tags"></div>
    <div class="actions"><input aria-label="New tag" placeholder="New tag"><button aria-label="Add tag">+</button></div>
    <div class="tags"></div>
    <div class="actions"><button>Save</button><button>Cancel</button></div>`;
  editor.querySelector('strong')!.textContent = 'Tags · ' + map.name;
  const input = editor.querySelector('input')!;
  const [add, done, discard] = editor.querySelectorAll('button');
  const [assigned, suggestions] = editor.querySelectorAll('.tags');
  const existing = presetTags(maps);
  let tags = normalizeTags(map.tags);

  function update(next: string[]) {
    tags = normalizeTags(next);
    assigned.replaceChildren(...tags.map(tag =>
      tagButton(tag + ' ×', () => update(tags.filter(t => t !== tag)))));
    const used = new Set(tags.map(tag => tag.toLowerCase()));
    suggestions.replaceChildren(...existing.filter(tag => !used.has(tag.toLowerCase()))
      .map(tag => tagButton(tag, () => update([...tags, tag]))));
    input.focus();
  }
  add.onclick = () => {
    update([...tags, input.value]);
    input.value = '';
  };
  input.onkeydown = event => {
    if (event.key !== 'Enter' || event.isComposing) return;
    event.stopPropagation();
    event.preventDefault();
    add.click();
  };
  done.onclick = () => save(normalizeTags([...tags, input.value]));
  discard.onclick = cancel;
  update(tags);
}
