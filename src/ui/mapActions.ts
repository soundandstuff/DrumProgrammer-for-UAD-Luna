import { serializeDrumMapBundle, serializeDrumMapCsv, serializeDrumMapJson } from '../domain/mapParser';
import type { DrumMap } from '../domain/types';
import { mountPopover } from './popover';

function download(name: string, text: string) {
  const link = document.createElement('a');
  link.download = name;
  const type = name.endsWith('.csv') ? 'text/csv' : 'application/json';
  link.href = URL.createObjectURL(new Blob([text], { type }));
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

export function mountMapActions(file: HTMLInputElement, current: () => DrumMap, all: () => readonly DrumMap[],
                                create: (name: string) => Promise<void>, signal: AbortSignal) {
  const root = document.getElementById('map-actions')!;
  root.innerHTML = `<button aria-label="Drum map actions" title="Drum map actions">⋯</button>
    <div class="popover" hidden>
      <button>New Custom Map (Duplicate Current)</button>
      <div hidden>
        <input aria-label="Custom map name" placeholder="Map name">
        <div class="actions"><button>Save</button><button>Cancel</button></div>
      </div>
      <button>Import Map (.csv, .json, .mpreset)</button>
      <button>Export Current Map (JSON)</button>
      <button>Export Current Map (CSV)</button>
      <button>Export All Maps (JSON)</button>
    </div>`;
  const name = root.querySelector('input')!;
  const editor = name.parentElement!;
  const { panel, close } = mountPopover(root, signal, () => { editor.hidden = true; });
  const [duplicate, save, cancel, upload, json, csv, bundle] = panel.querySelectorAll('button');
  duplicate.onclick = () => {
    editor.hidden = false;
    name.value = current().name + ' Copy';
    name.focus();
    name.select();
  };
  cancel.onclick = () => { editor.hidden = true; };
  save.onclick = () => {
    if (!name.value.trim()) return name.focus();
    close();
    void create(name.value.trim());
  };
  name.onkeydown = event => {
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    save.click();
  };
  upload.onclick = () => { close(); file.click(); };
  function exportCurrent(format: 'json' | 'csv') {
    close();
    const map = current();
    const slug = map.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'drum-map';
    download(slug + '.' + format, format === 'json' ? serializeDrumMapJson(map) : serializeDrumMapCsv(map));
  }
  json.onclick = () => exportCurrent('json');
  csv.onclick = () => exportCurrent('csv');
  bundle.onclick = () => { close(); download('drum-programmer-maps.json', serializeDrumMapBundle(all())); };
  return (blocked: boolean, trackChanged = false) => {
    if (trackChanged) close();
    duplicate.disabled = save.disabled = json.disabled = csv.disabled = blocked;
  };
}
