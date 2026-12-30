import { defaultStreamKeys, planMidiImport, type ParsedMidiFile, type ParsedMidiNote } from '../domain/midiImport';
import { trackChannel, type ClipDraft } from '../domain/noteEditing';
import { detectBestSourceMap } from '../domain/remapper';
import { LUNA_TICKS_PER_BEAT as beat } from '../domain/transform';
import type { DrumMap } from '../domain/types';
import type { LunaAdapter } from '../luna/lunaAdapter';
import { populateSourceMapPicker } from './mapPicker';
import { renderUnmatched } from './remapPanel';

type ImportEdit = NonNullable<ReturnType<typeof planMidiImport>['edit']>;

export function mountMidiImport(adapter: LunaAdapter, commit: (edit: ImportEdit) => Promise<boolean>, signal: AbortSignal) {
  const dialog = document.createElement('dialog');
  dialog.className = 'midi-import-dialog';
  dialog.setAttribute('aria-label', 'Import MIDI');
  document.body.append(dialog);
  signal.addEventListener('abort', () => dialog.remove());
  let refresh = () => {};
  let canClose = () => true;
  dialog.onclose = () => {
    if (dialog.open) return;
    refresh = () => {};
    canClose = () => true;
    dialog.onchange = null;
    dialog.replaceChildren();
  };
  dialog.oncancel = event => { if (!canClose()) event.preventDefault(); };
  dialog.onkeydown = event => {
    event.stopPropagation();
    if (event.key === 'Escape' && !event.isComposing) {
      event.preventDefault();
      if (canClose()) dialog.close();
    }
  };

  function open(file: ParsedMidiFile, maps: readonly DrumMap[], draft?: ClipDraft) {
    const { engine, playheadBeats, trackId, playlistId } = adapter;
    const targetMap = engine.activeMap;
    const channel = trackChannel(engine.getRenderedNotes(), adapter.clipBounds);
    dialog.innerHTML = `<strong>Import MIDI</strong> · <span></span>
      <div>Type ${file.format} · ${file.ppq} PPQ${file.ignoredEventCount ? ' · Ignored non-note events: ' + file.ignoredEventCount : ''}</div>
      <strong>Tracks / Channels</strong><div class="streams"></div>
      <label>Source Map<select></select></label>
      <div>Target Map · <span></span></div>
      <label>Position<select><option>Playhead</option><option>Start of Current Bar</option></select></label>
      <label>Channel<select><option>Track channel (Ch ${channel + 1})</option><option>Keep file channels</option></select></label>
      <section hidden><strong>Unmatched articulations</strong><div class="unmatched"></div></section>
      <output></output>
      <div class="actions"><button>Cancel</button><button>Import</button></div>`;
    const [filename, target] = dialog.querySelectorAll('span');
    filename.textContent = file.name;
    target.textContent = targetMap.name;
    const streams = dialog.querySelector<HTMLElement>('.streams')!;
    const [source, position, mode] = dialog.querySelectorAll('select');
    const rows = dialog.querySelector<HTMLElement>('.unmatched')!;
    const summary = dialog.querySelector('output')!;
    const [cancel, save] = dialog.querySelectorAll('button');
    const selected = new Set(defaultStreamKeys(file.streams));
    const checks = file.streams.map(stream => {
      const label = document.createElement('label');
      const check = document.createElement('input');
      check.type = 'checkbox';
      check.checked = selected.has(stream.key);
      label.append(check, `Track ${stream.trackIndex + 1}${stream.name ? ' · ' + stream.name : ''} · Ch ${stream.channel + 1} · ${stream.notes.length} notes`);
      streams.append(label);
      return check;
    });
    let manual: string | undefined;
    let read: ReturnType<typeof renderUnmatched> = [];
    let notes: ParsedMidiNote[];
    let saving = false;
    canClose = () => !saving;

    function preview(reset = false) {
      const sourceMap = maps.find(m => m.id === source.value) ?? targetMap;
      const start = position.selectedIndex ? adapter.barStartBeats(playheadBeats) : playheadBeats;
      const plan = planMidiImport({
        notes, sourceMap, targetMap, draft, trackChannel: channel, startTick: Math.round(start * beat),
        channelMode: mode.selectedIndex ? 'file' : 'track', existing: engine.getRenderedNotes(),
        bounds: adapter.clipBounds, decisions: reset ? [] : read.map(choice => choice()),
        resolveGap: (from, to) => adapter.draftRange(adapter.barNumber(to) - adapter.barNumber(from) + 1, from),
      });
      if (reset) {
        rows.replaceChildren();
        rows.parentElement!.hidden = !plan.unmatched.length;
        read = renderUnmatched(rows, sourceMap, targetMap, plan.unmatched, plan.canonical);
      }
      const { totalCount, matchedCount, unmatchedCount, collisionCount, error } = plan;
      summary.textContent = `Notes: ${totalCount} · Matched: ${matchedCount} · Unmatched: ${unmatchedCount} · Collisions: ${collisionCount}` +
        (error ? ' — ' + error : '');
      save.disabled = saving || !totalCount || !plan.edit;
      return plan.edit;
    }
    function rank() {
      notes = file.streams.flatMap((s, i) => checks[i].checked ? s.notes : []);
      populateSourceMapPicker(source, detectBestSourceMap(notes.map(n => n.pitch), maps, targetMap.id), manual);
      preview(true);
    }
    refresh = () => {
      if (!dialog.open) return;
      if (trackId !== adapter.trackId || playlistId !== adapter.playlistId ||
          targetMap.id !== engine.activeMapId || engine.pendingPlan) dialog.close();
      else if (!saving) preview();
    };
    dialog.onchange = event => {
      if (streams.contains(event.target as Node)) return rank();
      if (event.target === source) manual = source.value;
      preview(event.target === source);
    };
    cancel.onclick = () => dialog.close();
    save.onclick = async () => {
      const edit = preview();
      if (!edit || save.disabled) return;
      saving = save.disabled = cancel.disabled = true;
      if (await commit(edit)) dialog.close();
      else {
        saving = cancel.disabled = false;
        refresh();
      }
    };
    rank();
    dialog.showModal();
  }
  return { dialog, open, refresh: () => refresh() };
}
