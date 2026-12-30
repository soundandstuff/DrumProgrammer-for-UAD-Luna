import { renderTagEditor } from './presetTags';
import { serializeDrumMapBundle, serializeDrumMapCsv, serializeDrumMapJson } from '../domain/mapParser';
import { buildMidiExportFilename, buildMidiFile, type MidiExportOptions } from '../domain/midiExport';
import { populateMapPicker } from './mapPicker';
import type { DrumMap } from '../domain/types';
import { mountPopover } from './popover';

type MidiContext = Omit<MidiExportOptions, 'sourceMap' | 'targetMap' | 'startAtBar1'> & {
  rowMixActive: boolean;
  selected: ReadonlySet<string>;
  clips: ReadonlySet<string>;
};

function scopedNotes({ notes, selected, clips }: MidiContext) {
  return {
    track: notes,
    clips: notes.filter(note => clips.has(note.clipId)),
    selection: notes.filter(note => selected.has(note.id)),
  };
}

function download(name: string, data: BlobPart, type = name.endsWith('.csv') ? 'text/csv' : 'application/json') {
  const link = document.createElement('a');
  link.download = name;
  link.href = URL.createObjectURL(new Blob([data], { type }));
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

export function mountMapActions(file: HTMLInputElement, current: () => DrumMap, all: () => readonly DrumMap[],
                                create: (name: string) => Promise<void>, saveTags: (map: DrumMap, tags: string[]) => void,
                                midiContext: () => MidiContext, onImportMidi: (file: File) => void,
                                report: (message: string) => void, signal: AbortSignal) {
  const root = document.getElementById('map-actions')!;
  root.innerHTML = `<button aria-label="Drum map actions" title="Drum map actions">⋯</button>
    <div class="popover" hidden>
      <button>New Custom Map (Duplicate Current)</button>
      <div hidden>
        <input aria-label="Custom map name" placeholder="Map name">
        <div class="actions"><button>Save</button><button>Cancel</button></div>
      </div>
      <button hidden>Tags…</button>
      <section class="tag-editor" hidden></section>
      <button>Import Map (.csv, .json, .mpreset)</button>
      <button>Export Current Map (JSON)</button>
      <button>Export Current Map (CSV)</button>
      <button>Export All Maps (JSON)</button>
      <button>Import MIDI (.mid)…</button><input type="file" accept=".mid,.midi" hidden>
      <button>Export MIDI (.mid)…</button>
      <div class="midi-export" hidden>
        <div hidden>Row Mute/Solo is active and ignored by MIDI export.</div>
        <label>Target Library<select></select></label>
        <label>Scope<select></select></label>
        <label><input type="checkbox" checked>Start at Bar 1</label>
        <div class="actions"><button>Export .mid</button><button>Cancel</button></div>
      </div>
    </div>`;
  const name = root.querySelector('input')!;
  const editor = name.parentElement!;
  const midi = root.querySelector<HTMLElement>('.midi-export')!;
  const [target, scope] = midi.querySelectorAll('select');
  const start = midi.querySelector('input')!;
  const tagEditor = root.querySelector<HTMLElement>('.tag-editor')!;
  const { panel, close, open } = mountPopover(root, signal, () => {
    tagEditor.parentElement!.classList.remove('editing-tags');
    tagEditor.hidden = true;
    target.blur();
    scope.blur();
    editor.hidden = midi.hidden = true;
  });
  target.onchange = () => target.blur();
  scope.onchange = () => scope.blur();
  const [duplicate, save, cancel, tags, upload, json, csv, bundle, importMidi, toggleMidi, exportMidi, cancelMidi] = panel.querySelectorAll('button');
  function editTags(map: DrumMap) {
    close();
    panel.classList.add('editing-tags');
    tagEditor.hidden = false;
    open();
    renderTagEditor(tagEditor, map, all(), values => {
      close();
      saveTags(map, values);
    }, close);
  }
  tags.onclick = () => editTags(current());
  duplicate.onclick = () => {
    midi.hidden = true;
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
  const midiFile = panel.querySelector<HTMLInputElement>('input[type=file]')!;
  importMidi.onclick = () => { close(); midiFile.click(); };
  midiFile.onchange = () => {
    const selected = midiFile.files?.[0];
    midiFile.value = '';
    if (selected) onImportMidi(selected);
  };
  toggleMidi.onclick = () => {
    editor.hidden = true;
    midi.hidden = !midi.hidden;
    if (midi.hidden) return;
    populateMapPicker(target, all());
    target.prepend(new Option(`Current / Original (${current().name})`, ''));
    target.value = '';
    scope.replaceChildren();
    syncScope();
    start.checked = true;
  };
  // Keeps counts and enabled states current while the panel is open; keeps a still-valid scope choice.
  function syncScope() {
    const context = midiContext();
    midi.querySelector('div')!.hidden = !context.rowMixActive;
    const { track, clips, selection } = scopedNotes(context);
    const previous = scope.value;
    scope.replaceChildren(
      new Option(`Track (${track.length} notes)`, 'track'),
      new Option(`Selected Clips (${clips.length} notes)`, 'clips'),
      new Option(`Selected Notes (${selection.length} notes)`, 'selection'),
    );
    scope.options[1].disabled = !clips.length;
    scope.options[2].disabled = !selection.length;
    const kept = [...scope.options].find(option => option.value === previous && !option.disabled);
    scope.value = kept?.value ?? (selection.length ? 'selection' : clips.length ? 'clips' : 'track');
    exportMidi.disabled = !track.length;
  }
  scope.addEventListener('pointerdown', () => { if (!midi.hidden) syncScope(); }, { signal });
  scope.addEventListener('focus', () => { if (!midi.hidden) syncScope(); }, { signal });
  cancelMidi.onclick = close;
  exportMidi.onclick = () => {
    try {
      const context = midiContext();
      const scopes = scopedNotes(context);
      const notes = scopes[scope.value as keyof typeof scopes];
      if (!notes.length) return report('No unmuted notes to export');
      const targetMap = all().find(map => map.id === target.value);
      const { bytes, exportedCount, targetName, unmatchedCount } = buildMidiFile({
        ...context, notes, sourceMap: current(), targetMap, startAtBar1: start.checked,
      });
      const filename = buildMidiExportFilename(context.trackName, targetName);
      download(filename, new Uint8Array(bytes), 'audio/midi');
      close();
      const detail = unmatchedCount ? ` (${unmatchedCount} unmatched kept)` : '';
      report(`Exported ${exportedCount} notes to ${filename}${detail}`);
    } catch (error) {
      report('MIDI export failed — ' + error);
    }
  };

  function update(blocked: boolean, trackChanged = false, pendingPlan = false) {
    if (trackChanged || (blocked && !tagEditor.hidden)) close();
    tags.hidden = blocked || !current().userPreset;
    if (blocked) midi.hidden = true;
    else if (!midi.hidden) syncScope();
    importMidi.disabled = blocked || pendingPlan;
    toggleMidi.disabled = blocked;
    duplicate.disabled = save.disabled = json.disabled = csv.disabled = blocked;
  }
  return { update, editTags };
}
