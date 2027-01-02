import { ornamentsMenu } from './ornaments';
import type { OrnamentPreview } from '../domain/ornaments';
import { chokeMenu } from './choke';
import { lengthMenu, showsLength } from './noteLength';
import { prepareLength, type ExpressionEdit } from '../domain/noteLength';
import { MAX_MIDI_IMPORT_BYTES, parseMidiFile } from '../domain/midiImport';
import { mountMidiImport } from './midiImport';
import { selectAllHits, selectRowHits, type SelectableHit } from '../domain/selection';
import { mountSelectMenu } from './selectMenu';
import { captureHits, isPaste, prepareDragCopy, preparePaste, readClipboard } from './hitClipboard';
import { showHitMenu, type HitAction } from './hitMenu';
import { clipAt, draftBounds, inClip, type ClipDraft, type NoteEdit } from '../domain/noteEditing';
import { mountPopover } from './popover';
import { mountMapActions } from './mapActions';
import { mountVariantsBar } from './variantsBar';
import { mountGuide } from './guideWaveform';
import { mountMarkerLanes } from './markerLanes';
import { mountRuler } from './ruler';
import { bindSlider } from './slider';
import { detectBestSourceMap } from '../domain/remapper';
import { BUILT_IN_MAPS } from '../domain/builtInMaps';
import type { MapStore } from '../luna/mapStore';
import { mountMapMenu } from './mapMenu';
import { populateSourceMapPicker } from './mapPicker';
import { mountRemapPanel } from './remapPanel';
import { LUNA_TICKS_PER_BEAT as ticks, gridBeats, type GridDivision, type GridModifier, type RenderedNote } from '../domain/transform';
import type { LunaAdapter } from '../luna/lunaAdapter';
import { shiftedVelocity, velocityColor } from './velocityMath';
import { mountVelocityLane } from './velocityLane';
import { openVelocityFader } from './inlineVelocityFader';
import { armLongPress, endLongPress, escapeFader, moveLongPress, velocitiesToSave, selectOnClick, selectOnPointerDown } from './longPressVelocity';
import { mountTransformBar } from './transformBar';
import { mountInstrumentLabels } from './instrumentLabels';
import { mountRowReorder } from './rowReorder';
import { layoutRows, resetRowOrder, visibleRows, type GridRow, type GroupRow } from './rowFilter';
import { beatX, dragAxis, dragDelta, dragRowOffset, followScrollLeft, hitDiamond, loopBeat, marquee, radius, rowHeight, rowPitches, rowY, xBeat, yRow, zoomScrollLeft, zoomScrollLeftAt, type DragAxis, type Point } from './gridMath';

type Owner = 'grid' | 'velocity' | 'slider' | 'rename';
export type EditLock = {
  begin(owner: Owner): boolean;
  end(): void;
  commit(edit: () => Promise<unknown>): Promise<void>;
};

type Hit = SelectableHit & {
  row: number; beat: number; start: number; muted: boolean;
  duration: number; stop: number; showLength: boolean;
};
type HitDrag = {
  anchor: Hit;
  group: Hit[];
  earliest: number;
  last: Point;
  copy: boolean;
  shiftClick: boolean;
  toggle: boolean;
  moved: boolean;
  axis?: DragAxis;
  offset: number;
};
type Gesture = {
  pointer: number;
  origin: Point;
  before: Set<string>;
  drag?: HitDrag;
  length?: { end: number; actual: number; plan: ReturnType<typeof prepareLength>; edit?: ExpressionEdit };
  paint?: {
    row: number; first: number; step: number; direction?: DragAxis;
    edit: Extract<NoteEdit, { kind: 'insert' }>;
  };
  press?: { timer: number; x: number; y: number };
  fader?: ReturnType<typeof openVelocityFader>;
  box?: ReturnType<typeof marquee>;
  delta: number;
};

function releaseSelectFocus(signal: AbortSignal) {
  const options = { signal, capture: true };
  const supportsOpen = CSS.supports('selector(select:open)');
  const isOpen = (select: HTMLSelectElement) => supportsOpen && select.matches(':open');
  document.addEventListener('change', event => {
    if (event.target instanceof HTMLSelectElement && !event.target.closest('dialog')) event.target.blur();
  }, options);

  // Native pickers can close without a change or even a second click.
  function afterDismissal(event: Event) {
    const select = event.target;
    if (!(select instanceof HTMLSelectElement) || select.closest('dialog')) return;
    const check = () => {
      if (signal.aborted || document.activeElement !== select) return;
      if (isOpen(select)) requestAnimationFrame(check);
      else select.blur();
    };
    requestAnimationFrame(check);
  }
  document.addEventListener('pointerdown', afterDismissal, options);
  document.addEventListener('click', afterDismissal, options);
  document.addEventListener('keydown', event => {
    const select = event.target;
    if (!(select instanceof HTMLSelectElement) || event.isComposing || select.closest('dialog')) return;
    if (event.key === 'Enter' || event.key === 'Escape') afterDismissal(event);
    if (event.key !== ' ' || isOpen(select)) return;
    select.blur();
    // bindShortcuts ignores events originally targeted at a select.
    event.preventDefault();
    window.dispatchEvent(new KeyboardEvent('keydown', event));
  }, options);
}

export function mountGrid(adapter: LunaAdapter, status: HTMLElement, store: MapStore) {
  const main = document.querySelector('main')!;
  const canvas = document.querySelector('canvas')!;
  const ctx = canvas.getContext('2d')!;
  const labels = document.getElementById('labels')!;
  const track = document.getElementById('track')!;
  const extent = document.getElementById('extent')!;
  const input = (id: string) => document.querySelector<HTMLInputElement>('#' + id)!;
  let zoom = 96;
  const follow = input('follow');
  const followKey = 'drum-programmer.follow-playhead';
  try { follow.checked = localStorage.getItem(followKey) !== 'false'; } catch {}
  const colors = input('velocity-colors');
  const colorsKey = 'drum-programmer.velocity-colors';
  try { colors.checked = localStorage.getItem(colorsKey) === 'true'; } catch {}
  const lockCopyLane = input('lock-copy-lane');
  const lockCopyKey = 'drum-programmer.lock-copy-lane';
  try { lockCopyLane.checked = localStorage.getItem(lockCopyKey) === 'true'; } catch {}
  const division = document.querySelector<HTMLSelectElement>('#division')!;
  const modifier = document.querySelector<HTMLSelectElement>('#modifier')!;
  const controller = new AbortController();
  const options = { signal: controller.signal };
  releaseSelectFocus(controller.signal);
  mountPopover(document.getElementById('settings')!, options.signal);
  const playFromStop = input('play-from-stop');
  function syncPreference() {
    if (options.signal.aborted) return;
    playFromStop.disabled = !adapter.hasPlayFromStopLocation;
    playFromStop.checked = adapter.playFromStopLocation === true;
  }
  syncPreference();
  playFromStop.addEventListener('change', () => {
    void adapter.setPlayFromStopLocation(playFromStop.checked).catch(report).finally(syncPreference);
  }, options);
  const selected = new Set<string>();
  let trackId: string | undefined;
  let hits: Hit[] = [];
  let rows: GridRow[] = [];
  let expanded: number[] = [];
  let layout = adapter.rowLayout;
  const rowsMenu = mountPopover(document.getElementById('rows-menu')!, options.signal);
  const lengths = input('show-lengths');
  let context: HTMLDialogElement | undefined;
  let ornamentPreview: OrnamentPreview | undefined;
  const indices = new Map<number, number>();
  let lengthPreview: Map<string, number> | undefined;
  const grouped = rowsMenu.panel.querySelector('input')!;
  const [collapseAll, expandAll, resetOrder] = rowsMenu.panel.querySelectorAll('button');

  // Layout writes run one at a time, and each change builds on the newest requested layout,
  // so quick successive changes cannot overwrite each other.
  let pendingLayout: { track: typeof trackId; layout: typeof layout } | undefined;
  let layoutWrite: Promise<unknown> = Promise.resolve();
  const latestLayout = () => pendingLayout && pendingLayout.track === adapter.trackId ? pendingLayout.layout : layout;

  function saveLayout(next: typeof layout) {
    if (trackId !== adapter.trackId || blocking() || engine.pendingPlan) {
      lengths.checked = !!latestLayout().showLengths;
      grouped.checked = latestLayout().grouped;
      return;
    }
    reorder.cancel();
    const pending = { track: trackId, layout: next };
    pendingLayout = pending;
    const saving = layoutWrite.then(async () => {
      if (pending.track === adapter.trackId) await adapter.setRowLayout(next);
    }).then(() => true, error => {
      lengths.checked = !!layout.showLengths;
      grouped.checked = layout.grouped;
      report(error);
      return false;
    }).finally(() => {
      if (pendingLayout === pending) pendingLayout = undefined;
    });
    layoutWrite = saving;
    if (runningQueued) queuedEdit = saving;
  }

  let rowMapId: typeof engine.activeMapId;
  let rowContext: { map: typeof engine.activeMap; filtered: ReturnType<typeof visibleRows> } | undefined;
  function canReorder() {
    return !!trackId && trackId === adapter.trackId && rowMapId === engine.activeMapId &&
      !engine.pendingPlan && (!blocking() || pendingRowActions());
  }

  function changeOrder(change: (base: typeof layout, current: GridRow[]) => typeof layout) {
    if (!canReorder()) return;
    const track = trackId;
    const mapId = rowMapId;
    const grouped = latestLayout().grouped;
    const apply = () => {
      const base = latestLayout();
      if (!canReorder() || track !== adapter.trackId || mapId !== engine.activeMapId ||
          grouped !== base.grouped || !rowContext?.map) return;
      const next = change(base, layoutRows(rowContext.map, rowContext.filtered, base));
      if (next !== base) saveLayout(next);
    };
    if (!afterRowStep(apply)) apply();
  }

  resetOrder.addEventListener('click', () => {
    changeOrder(resetRowOrder);
    rowsMenu.close();
  }, options);

  function collapse(groups: GroupRow[], closed: boolean) {
    if (trackId === adapter.trackId && afterRowStep(() => collapse(groups, closed))) return;
    const base = latestLayout();
    const ids = new Set(base.collapsed);
    for (const { key } of groups) {
      if (closed) ids.add(key);
      else ids.delete(key);
    }
    saveLayout({ ...base, collapsed: [...ids] });
  }

  function toggleLengths() {
    if (afterRowStep(toggleLengths)) return;
    const base = latestLayout();
    saveLayout({ ...base, showLengths: !base.showLengths, lengthRows: [] });
  }
  lengths.addEventListener('change', toggleLengths, options);
  grouped.addEventListener('change', () => {
    const enabled = grouped.checked;
    const apply = () => saveLayout({ ...latestLayout(), grouped: enabled });
    if (trackId !== adapter.trackId || !afterRowStep(apply)) apply();
  }, options);
  for (const button of [collapseAll, expandAll]) button.addEventListener('click', () => {
    collapse(rows.filter((row): row is GroupRow => !!row.children), button === collapseAll);
    rowsMenu.close();
  }, options);
  let drawing = false;
  let draft: ClipDraft | undefined;
  let paste: ReturnType<typeof preparePaste> | undefined;
  const newClip = document.querySelector<HTMLButtonElement>('#new-clip')!;
  const emptyClip = document.querySelector<HTMLButtonElement>('#empty-clip')!;
  const cancelClip = document.querySelector<HTMLButtonElement>('#cancel-clip')!;
  const range = document.querySelector<HTMLSelectElement>('#clip-range')!;

  function startDraft(at?: number) {
    if (flushRowStep() || blocking() || engine.pendingPlan) return;
    try {
      const choice = range.value;
      draft = at === undefined
        ? adapter.draftRange(choice === 'loop' || choice === 'selection' ? choice : Number(choice))
        : adapter.draftRange(1, at);
      report('');
      setTool(true);
      if (at === undefined) main.scrollLeft = Math.max(0, x(draft.startTick / ticks) - 24);
    } catch (error) {
      report(error instanceof Error ? error.message : error);
    }
  }

  function discardDraft() {
    const offset = flushForView();
    draft = undefined;
    report('');
    refreshView(offset);
  }

  for (const button of [newClip, emptyClip]) button.addEventListener('click', () => startDraft(), options);
  cancelClip.addEventListener('click', discardDraft, options);

  const selectTool = document.getElementById('select-tool')!;
  const drawTool = document.getElementById('draw-tool')!;
  const velocity = input('draw-velocity');
  const velocityKey = 'drum-programmer.draw-velocity';
  const drawVelocity = () => shiftedVelocity(Math.round(Number(velocity.value || 100)), 0);
  try { velocity.value = localStorage.getItem(velocityKey) ?? '100'; } catch {}
  velocity.value = String(drawVelocity());
  velocity.addEventListener('change', () => {
    velocity.value = String(drawVelocity());
    try { localStorage.setItem(velocityKey, velocity.value); } catch {}
  }, options);
  velocity.addEventListener('keydown', event => {
    if (event.key === 'Enter') velocity.blur();
  }, options);

  function setTool(drawMode: boolean) {
    if (owner || engine.saving || paste) return;
    const offset = flushForView();
    drawing = drawMode;
    selectTool.setAttribute('aria-pressed', String(!drawing));
    drawTool.setAttribute('aria-pressed', String(drawing));
    canvas.style.cursor = drawing ? 'crosshair' : '';
    refreshView(offset);
  }
  selectTool.addEventListener('click', () => setTool(false), options);
  drawTool.addEventListener('click', () => setTool(true), options);
  let previewBeats: Map<string, number> | undefined;
  let previewVelocities: Map<string, number> | undefined;
  const velocityOf = (hit: Hit) => ornamentPreview?.velocities.get(hit.id) ?? previewVelocities?.get(hit.id) ?? hit.velocity;
  let gesture: Gesture | undefined;
  let owner: Owner | 'pending' | undefined;
  let held: { pointer: number; pitch: number } | undefined;
  let refreshPending = false;
  let pendingTimer: number | undefined;
  let rowStep: { hits: Hit[]; offset: number; pitches: Map<string, number>; timer: number } | undefined;
  let committingOffset = 0;
  let stepQueue: {
    actions: (() => void)[];
    track: typeof adapter.trackId;
    playlist: typeof adapter.playlistId;
    map: typeof engine.activeMapId;
    cancelled: boolean;
  } | undefined;
  let runningQueued = false;
  let queuedEdit: Promise<boolean> | undefined;
  let frame = 0;
  let end = 0;

  const { engine } = adapter;
  const tools = document.createElement('div');
  tools.id = 'maps';
  tools.innerHTML = `<div id="map-menu"></div><div id="map-actions"></div>
    <input hidden type="file" accept=".csv,.json,.mpreset,.xml">`;
  track.after(tools);
  const file = tools.querySelector('input')!;
  let maps = BUILT_IN_MAPS;
  const source = document.querySelector<HTMLFieldSetElement>('#source')!;
  const library = source.querySelector('select')!;
  let choice: string | undefined;
  let pitches: number[] = [];
  library.addEventListener('change', () => { choice = library.value; }, options);
  source.querySelector('#confirm')!.addEventListener('click', () =>
    lock.commit(() => engine.setInitialSourceMap(library.value, maps)), options);
  source.querySelector('#dismiss')!.addEventListener('click', () =>
    lock.commit(() => engine.setInitialSourceMap(engine.activeMapId)), options);

  function updateSource() {
    source.hidden = !trackId || engine.sourceMapConfirmed || !pitches.length;
    if (source.hidden) return;
    const ranked = detectBestSourceMap(pitches, maps, adapter.sourceHint);
    populateSourceMapPicker(library, ranked, choice);
  }

  function currentMap() {
    return maps.find(map => map.id === engine.activeMapId) ?? { ...engine.activeMap, userPreset: true };
  }

  function availableMaps() {
    return trackId && !maps.some(map => map.id === engine.activeMapId) ? [...maps, currentMap()] : maps;
  }

  const picker = mountMapMenu(tools.querySelector<HTMLElement>('#map-menu')!, availableMaps,
    map => { if (map.id !== engine.activeMapId) void lock.commit(() => engine.requestMapSwitch(map)); },
    map => mapActions.editTags(map), options.signal);

  function updatePicker() {
    picker.update(trackId ? currentMap() : undefined);
  }

  async function catalog(upload?: File) {
    try {
      const custom = await (upload ? store.importFile(upload) : store.load());
      if (options.signal.aborted) return;
      const added = BUILT_IN_MAPS.length + custom.length - maps.length;
      maps = [...BUILT_IN_MAPS, ...custom];
      picker.close();
      updatePicker();
      updateSource();
      if (upload) report(added > 1 ? `Imported ${added} maps` : 'Imported ' + custom.at(-1)!.name, true);
    } catch (error) {
      report((upload ? 'Map import failed' : 'Cannot load drum maps') + ' — ' + error);
    }
  }
  file.addEventListener('change', () => {
    const upload = file.files?.[0];
    file.value = '';
    if (upload) void catalog(upload);
  }, options);

  function blocking() {
    return !!paste || !!owner || engine.saving || !trackId || options.signal.aborted;
  }

  function updateLock() {
    // A pending commit owns the lock immediately, including while the engine is saving.
    const delayed = owner === 'pending' && pendingTimer !== undefined;
    const disabled = !delayed && blocking();
    newClip.disabled = emptyClip.disabled = range.disabled = disabled || !!engine.pendingPlan;
    cancelClip.hidden = !draft;
    cancelClip.disabled = disabled;
    const mixDisabled = disabled || !!engine.pendingPlan;
    rowsMenu.trigger.disabled = grouped.disabled = lengths.disabled = mixDisabled;
    collapseAll.disabled = expandAll.disabled = mixDisabled || !layout.grouped;
    resetOrder.disabled = mixDisabled || resetRowOrder(layout) === layout;
    if (mixDisabled && !canReorder()) reorder.cancel();
    clearMix.disabled = mixDisabled || !engine.hasRowMix;
    for (const button of labels.querySelectorAll<HTMLButtonElement>('.row-mix')) button.disabled = mixDisabled;
    selectMenu(disabled);
    variants(disabled);
    mapActions.update(disabled, false, !!engine.pendingPlan);
    picker.setDisabled(disabled);
    const transformDisabled = !!paste || engine.saving || (!!owner && owner !== 'slider');
    transforms.setDisabled(transformDisabled, delayed);
    source.disabled = disabled;
    remap.panel.disabled = !paste && disabled;
  }

  const lock: EditLock & { readonly active: boolean } = {
    get active() { return blocking(); },
    begin(source) {
      if (flushRowStep() || blocking()) return false;
      // Hit-test the lane against the latest viewport and selection.
      if (source === 'velocity' && frame) draw();
      owner = source;
      updateLock();
      return true;
    },
    end() {
      if (refreshPending) {
        refreshPending = false;
        queueMicrotask(() => { if (!options.signal.aborted) refresh(); });
      }
      clearTimeout(pendingTimer);
      pendingTimer = undefined;
      owner = undefined;
      if (committingOffset) {
        committingOffset = 0;
        redraw();
      }
      updateLock();
    },
    async commit(edit) {
      if (flushRowStep() || blocking()) return;
      owner = 'pending';
      pendingTimer = window.setTimeout(() => {
        pendingTimer = undefined;
        updateLock();
      }, 250);
      transforms.setDisabled(true, true);
      report('');
      try {
        await edit();
      } catch (error) {
        report(error);
        if (!options.signal.aborted) refresh();
      } finally {
        if (!options.signal.aborted) lock.end();
      }
    },
  };
  function midiContext() {
    const offsets = adapter.clipOffsets;
    const notes = engine.getRenderedNotes().filter(note => !note.ownMuted).map(note => ({
      ...note, startBeats: note.startBeats + (offsets.get(note.clipId) ?? 0),
    }));
    return {
      notes, selected, rowMixActive: engine.hasRowMix, clips: new Set(adapter.selectedClipIds),
      trackName: adapter.trackName || 'Drums', bpm: adapter.bpm, timeSignature: adapter.timeSignature,
      barStartBeats: (beats: number) => adapter.barStartBeats(beats),
    };
  }

  const mapActions = mountMapActions(file, currentMap, availableMaps, name =>
    lock.commit(async () => {
      const target = adapter.trackId;
      const created = await store.createCustomMap(currentMap(), name);
      if (options.signal.aborted) return;
      maps = [...maps, created];
      updatePicker();
      updateSource();
      if (target === adapter.trackId) await engine.adoptMapCopy(created);
    }), (map, tags) => lock.commit(async () => {
      const updated = await store.updateTags(map, tags);
      if (options.signal.aborted) return;
      maps = maps.some(item => item.id === updated.id)
        ? maps.map(item => item.id === updated.id ? updated : item)
        : [...maps, updated];
      updatePicker();
      updateSource();
    }), midiContext, importMidi, report, options.signal);

  const midiImport = mountMidiImport(adapter, async edit => {
    if (flushRowStep() || blocking() || engine.pendingPlan) return false;
    return editHits('Import MIDI', edit);
  }, options.signal);

  async function importMidi(file: File) {
    if (afterRowStep(() => void importMidi(file)) || blocking() || engine.pendingPlan || midiImport.dialog.open) return;
    const { trackId, playlistId } = adapter;
    const mapId = engine.activeMapId;
    try {
      if (file.size > MAX_MIDI_IMPORT_BYTES) throw new Error('MIDI file exceeds the 5 MB limit');
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (blocking() || engine.pendingPlan || midiImport.dialog.open || trackId !== adapter.trackId ||
          playlistId !== adapter.playlistId || mapId !== engine.activeMapId) return;
      midiImport.open(parseMidiFile(bytes, file.name), availableMaps(), draft);
    } catch (error) {
      report(error instanceof Error ? error.message : error);
    }
  }

  const viewport = document.getElementById('viewport')!;
  for (const type of ['dragenter', 'dragover'] as const) {
    viewport.addEventListener(type, event => {
      if (!event.dataTransfer?.types.includes('Files')) return;
      event.preventDefault();
      const allowed = !blocking() && !engine.pendingPlan;
      event.dataTransfer.dropEffect = allowed ? 'copy' : 'none';
      viewport.classList.toggle('drop-target', allowed);
    }, options);
  }
  viewport.addEventListener('dragleave', event => {
    if (!viewport.contains(event.relatedTarget as Node | null)) viewport.classList.remove('drop-target');
  }, options);
  viewport.addEventListener('drop', event => {
    event.preventDefault();
    viewport.classList.remove('drop-target');
    if (blocking() || engine.pendingPlan) return;
    const file = Array.from(event.dataTransfer?.files ?? []).find(f => /\.midi?$/i.test(f.name));
    if (file) void importMidi(file);
  }, options);

  function selectHits(filter: (hits: Hit[]) => Set<string>) {
    const apply = () => {
      if (blocking()) return;
      const ids = filter(hits);
      selected.clear();
      for (const id of ids) selected.add(id);
      updateBar(view => transforms.update(view, selected.size ? 'Selection' : undefined));
      draw();
    };
    if (!afterRowStep(apply)) apply();
  }

  function editMix(edit: () => Promise<void>) {
    const apply = () => commitQueued(edit);
    if (!afterRowStep(apply)) void apply();
  }

  const selectMenu = mountSelectMenu(adapter, selected, selectHits, options.signal);
  const clearMix = document.querySelector<HTMLButtonElement>('#clear-row-mix')!;
  clearMix.addEventListener('click', event => {
    if (event.detail) clearMix.blur();
    editMix(() => engine.clearRowMix());
  }, options);

  // LUNA can swallow arrow keydowns after a clip move. Capture both events
  // even when a control stops propagation. The triangle gets first use of a lone release.
  const arrowsDown = new Set<string>();
  const loneReleases = new WeakSet<KeyboardEvent>();
  function trackArrow(event: KeyboardEvent) {
    const key = event.code || event.key;
    if (key !== 'ArrowLeft' && key !== 'ArrowRight') return;
    if (event.type === 'keydown') arrowsDown.add(key);
    else if (!arrowsDown.delete(key)) loneReleases.add(event);
  }
  window.addEventListener('keydown', trackArrow, { ...options, capture: true });
  window.addEventListener('keyup', trackArrow, { ...options, capture: true });
  // A release outside the add-on never arrives, so forget held arrows when the window loses focus.
  window.addEventListener('blur', event => { if (event.target === window) arrowsDown.clear(); }, options);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) arrowsDown.clear();
  }, options);
  const takeArrowRelease = (event: KeyboardEvent) => loneReleases.delete(event);

  const updateLabels = mountInstrumentLabels(labels, adapter, lock, options.signal,
    (pitch, additive) => selectHits(hits => selectRowHits(hits, pitch, selected, additive)),
    (group, additive) => selectHits(hits => {
      const pitches = new Set(group.children.map(row => row.pitch));
      const ids = new Set(additive ? selected : []);
      for (const hit of hits) if (pitches.has(hit.pitch)) ids.add(hit.id);
      return ids;
    }),
    (group, closed) => collapse([group], closed), editMix, takeArrowRelease);

  const reorder = mountRowReorder(labels, main, options.signal, canReorder, changeOrder, (menu, row) => {
    if (row.children) return;
    const layout = latestLayout();
    const item = document.createElement('button');
    item.textContent = (showsLength(layout, row.key) ? '✓ ' : '') + 'Show Note Lengths';
    item.onclick = () => {
      menu.close();
      const exceptions = new Set(latestLayout().lengthRows);
      if (!exceptions.delete(row.key)) exceptions.add(row.key);
      saveLayout({ ...latestLayout(), lengthRows: [...exceptions] });
    };
    menu.append(item);
  });

  function clearPreview() {
    previewBeats = undefined;
    previewVelocities = undefined;
  }

  function previewTransform(render: () => RenderedNote[] | null) {
    clearPreview();
    try {
      const notes = render();
      if (notes) {
        const offsets = adapter.clipOffsets;
        previewBeats = new Map();
        previewVelocities = new Map();
        for (const note of notes) {
          // Incomplete notes keep their timing on commit.
          if (note.durationBeats) {
            previewBeats.set(note.id, (offsets.get(note.clipId) ?? 0) + note.startBeats);
          }
          previewVelocities.set(note.id, note.velocity);
        }
      }
    } catch (error) {
      clearPreview();
      report(error);
    }
    velocityLane.readout();
    draw();
  }

  const transforms = mountTransformBar(main, lock,
    (config, scope) => engine.setQuantize(config, scope),
    (config, scope) => engine.setHumanize(config, scope), options.signal,
    (config, scope) => previewTransform(() => config && engine.previewHumanize(config, scope)),
    (config, scope) => previewTransform(() => config && engine.previewQuantize(config, scope)));
  const remap = mountRemapPanel(main,
    choices => {
      if (!paste) return lock.commit(() => engine.applyUnmatchedDecisions(choices));
      const edit = paste.resolve(choices);
      paste = undefined;
      refresh();
      editHits('Paste hits', edit);
    },
    () => {
      if (paste) { paste = undefined; refresh(); }
      else if (!blocking()) engine.preview();
    }, options.signal);
  const velocityLane = mountVelocityLane(main, canvas, lock,
    () => hits.filter(hit => selected.has(hit.id)).map(hit => ({ id: hit.id, velocity: velocityOf(hit) })),
    updates => adapter.engine.setVelocities(updates), options.signal, velocities => {
      previewVelocities = velocities ?? undefined;
      draw();
    });

  function selectTrack() {
    if (flushRowStep() || blocking()) return;
    selected.clear();
    updateBar(transforms.selectTrackScope);
    draw();
  }
  track.addEventListener('click', selectTrack, options);
  track.addEventListener('keydown', event => {
    if ((event.key !== 'Enter' && event.key !== ' ') || event.isComposing) return;
    event.preventDefault();
    selectTrack();
  }, options);

  function updateBar(update = transforms.update) {
    velocityLane.readout();
    update({
      trackId, selected, clips: trackId ? adapter.clipOffsets : new Map(),
      lunaSelectedClips: new Set(trackId ? adapter.selectedClipIds : []),
      selectedClips: new Set(hits.filter(hit => selected.has(hit.id)).map(hit => hit.clipId)),
      settings: trackId ? adapter.engine.transforms : [],
    });
  }

  let statusTimer: number | undefined;
  function report(message: unknown, transient = false) {
    if (options.signal.aborted) return;
    clearTimeout(statusTimer);
    status.textContent = String(message);
    if (transient) statusTimer = window.setTimeout(() => report(''), 3000);
  }

  const x = (beat: number) => beatX(beat, zoom);
  const beat = (pixel: number) => xBeat(pixel, zoom);
  const center = (hit: Hit) => ({ x: x(hit.beat), y: rowY(hit.row) });
  const lines = (start: number, stop: number) => adapter.gridLines(start, stop,
    division.value as '1_4' | '1_8' | '1_16' | '1_32' | '1_64', modifier.value as GridModifier);

  let viewportLeft = 0;
  const pixel = (beats: number) => Math.round((x(beats) - viewportLeft) * devicePixelRatio) / devicePixelRatio;
  const step = () => gridBeats(division.value as GridDivision, modifier.value as GridModifier);
  function getSnap() {
    if (!input('snap').checked) return;
    return { step: step(), lines };
  }

  const guide = mountGuide(adapter, draw, resize, options.signal);
  const ruler = mountRuler(main, canvas, velocityLane.lane, adapter, beat, pixel, getSnap, draw,
    report, options.signal);
  const markers = mountMarkerLanes(main, canvas, adapter, beat, pixel, getSnap, resize, report, options.signal);
  const variants = mountVariantsBar(adapter, lock, report, options.signal);
  let sessionLoop = adapter.loopRange;
  let preference = adapter.playFromStopLocation;
  let lastPlayheadBeats = adapter.playheadBeats;

  function transportChanged() {
    const next = adapter.loopRange;
    if (preference !== adapter.playFromStopLocation || next.active !== sessionLoop.active) {
      preference = adapter.playFromStopLocation;
      syncPreference();
      ruler.updateToggle();
    }
    if (next.active !== sessionLoop.active || next.startBeats !== sessionLoop.startBeats
        || next.stopBeats !== sessionLoop.stopBeats) {
      sessionLoop = next;
      resize();
    }

    const playhead = adapter.playheadBeats;
    if (playhead === lastPlayheadBeats) return;
    lastPlayheadBeats = playhead;
    ruler.position();
    if (!follow.checked || lock.active || ruler.isDragging()) return;
    const width = main.clientWidth - labels.offsetWidth;
    const playheadX = x(playhead);
    // Grow in pages beyond the last hit, avoiding a layout change on every tick.
    if (playhead > end && playheadX >= main.scrollLeft + width - 24) updateExtent(playheadX + width);
    const left = followScrollLeft(playheadX, main.scrollLeft, width,
      main.scrollWidth - main.clientWidth, adapter.isPlaying);
    if (left !== null && left !== main.scrollLeft) {
      main.scrollLeft = left;
      draw();
    }
  }

  function draw() {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    const width = main.clientWidth - labels.offsetWidth, height = main.clientHeight;
    if (width <= 0 || !height) return;
    if (!emptyClip.hidden) {
      emptyClip.style.left = labels.offsetWidth + width / 2 + 'px';
      emptyClip.style.top = height / 2 + 'px';
    }
    const scale = window.devicePixelRatio;
    canvas.style.width = width + 'px';
    canvas.style.height = height + 'px';
    const w = Math.round(width * scale), h = Math.round(height * scale);
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    ctx.resetTransform();
    ctx.clearRect(0, 0, w, h);
    const left = main.scrollLeft, top = main.scrollTop;
    guide.draw(ctx, { left, zoom, width: w, scale }, h);
    viewportLeft = left;
    ctx.setTransform(scale, 0, 0, scale, -left * scale, -top * scale);
    const start = beat(left), stop = beat(left + width);
    const beats = adapter.gridLines(start, stop, 'beat'), bars = adapter.gridLines(start, stop, 'bar');
    const loop = ruler.loopPreview ?? sessionLoop;
    ruler.draw(width, beats, bars, loop);
    markers.draw(width);
    function vertical(ticks: number[], color: string) {
      ctx.fillStyle = color;
      for (const tick of ticks) ctx.fillRect(left + pixel(tick), top, 1, height);
    }
    ctx.fillStyle = '#2B2D2F';
    const bottom = Math.min(top + height, labels.offsetHeight);
    for (let y = (yRow(top) + 1) * rowHeight; y <= bottom; y += rowHeight) {
      ctx.fillRect(left, y - 1, width, 1);
    }
    ctx.fillStyle = '#FFFFFF0D';
    for (let i = yRow(top); i < rows.length && i * rowHeight < bottom; i++) {
      if (rows[i]?.children) ctx.fillRect(left, i * rowHeight, width, rowHeight);
    }
    vertical(lines(start, stop), '#2B2D2F');
    vertical(beats, '#3D454B');
    vertical(bars, '#AEB8C0');
    if (loop.stopBeats > loop.startBeats) {
      const from = pixel(loop.startBeats), to = pixel(loop.stopBeats);
      ctx.fillStyle = loop.active ? '#FFBB0012' : '#C5B38409';
      ctx.fillRect(left + from, top, to - from, height);
      vertical([loop.startBeats, loop.stopBeats], loop.active ? '#FFBB00' : '#897D5C');
    }
    if (draft) {
      const from = x(draft.startTick / ticks), span = x(draft.stopTick / ticks) - from;
      ctx.save();
      ctx.fillStyle = '#FFBB0014';
      ctx.fillRect(from, top, span, height);
      ctx.strokeStyle = '#FFBB00';
      ctx.setLineDash([6, 4]);
      ctx.strokeRect(from, top + 1, span, height - 2);
      ctx.restore();
    }
    const stems = [];
    const drag = gesture?.drag;
    const rowOffset = drag?.offset ?? 0;
    const delta = gesture?.delta ?? 0;
    // Paint bars first so that even overlapping hits keep their full diamond.
    for (const hit of hits) {
      const preview = lengthPreview?.get(hit.id);
      if (!hit.showLength && preview === undefined) continue;
      const active = selected.has(hit.id);
      const moving = active && !drag?.copy;
      const py = rowY(moving ? previewRow(hit) + rowOffset : hit.row);
      if (py < top - radius || py > top + height + radius) continue;
      const start = (previewBeats?.get(hit.id) ?? hit.beat) + (moving ? delta : 0);
      const from = left + pixel(start), to = left + pixel(Math.min(hit.stop, start + (preview ?? hit.duration)));
      if (to < left || from > left + width || from >= to) continue;
      ctx.fillStyle = active ? '#FFBB00' : '#BAC3CA';
      ctx.globalAlpha = hit.muted ? 0.35 : 0.85;
      ctx.fillRect(from, py - 1, to - from, 2);
      if (active && !drawing) ctx.fillRect(to - 1.5, py - 5, 3, 10);
    }
    function diamond(px: number, py: number) {
      ctx.beginPath();
      ctx.moveTo(px, py - radius);
      ctx.lineTo(px + radius, py);
      ctx.lineTo(px, py + radius);
      ctx.lineTo(px - radius, py);
      ctx.closePath();
      ctx.fill();
    }
    for (const hit of hits) {
      const active = selected.has(hit.id);
      const start = previewBeats?.get(hit.id) ?? hit.beat;
      // Share the stem's device-pixel center even at fractional beats and scroll offsets.
      const moving = active && !drag?.copy;
      const viewportX = pixel(start + (moving ? delta : 0));
      const px = left + viewportX, py = rowY(moving ? previewRow(hit) + rowOffset : hit.row);
      if (px < left - radius || px > left + width + radius) continue;
      const velocity = velocityOf(hit);
      stems.push({ id: hit.id, velocity, active, x: viewportX });
      if (py < top - radius || py > top + height + radius) continue;
      const previewing = gesture?.fader && previewVelocities?.has(hit.id);
      ctx.fillStyle = colors.checked || previewing ? velocityColor(velocity)
        : active ? '#FFBB00' : `rgba(229,245,255,${0.3 + velocity / 182})`;
      ctx.globalAlpha = hit.muted ? 0.28 : 1;
      if (ornamentPreview?.velocities.has(hit.id)) ctx.globalAlpha *= 0.3 + velocity / 182;
      diamond(px, py);
      if (colors.checked && active) {
        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.lineWidth = 1;
      }
    }
    ctx.globalAlpha = 1;
    if (ornamentPreview?.added.length) {
      ctx.save();
      ctx.fillStyle = '#FFBB0022';
      ctx.strokeStyle = '#FFBB00';
      ctx.setLineDash([3, 2]);
      for (const grace of ornamentPreview.added) {
        const row = indices.get(grace.pitch);
        if (row === undefined) continue;
        diamond(left + pixel(grace.beat), rowY(row));
        ctx.stroke();
      }
      ctx.restore();
    }
    if (drag?.copy && drag.moved && (delta || rowOffset)) {
      ctx.save();
      ctx.fillStyle = '#FFBB0066';
      ctx.strokeStyle = '#FFBB00';
      ctx.lineWidth = 2;
      for (const hit of drag.group) {
        diamond(left + pixel(hit.beat + delta), rowY(hit.row + rowOffset));
        ctx.stroke();
      }
      ctx.restore();
    }
    if (gesture?.paint) {
      const { row, edit } = gesture.paint;
      ctx.fillStyle = velocityColor(edit.velocity);
      for (const at of edit.beats) {
        ctx.save();
        ctx.translate(left + pixel(at), rowY(row));
        ctx.rotate(Math.PI / 4);
        ctx.fillRect(-5, -5, 10, 10);
        ctx.restore();
      }
    }
    velocityLane.draw(width, stems, selected.size > 0);
    if (gesture?.fader && drag) {
      gesture.fader.position(canvas.getBoundingClientRect(), {
        x: pixel(drag.anchor.beat), y: rowY(drag.anchor.row) - top,
      });
    }
    if (gesture?.box) {
      const { x, y, width, height } = gesture.box;
      ctx.strokeStyle = '#FFBB00';
      ctx.strokeRect(x, y, width, height);
    }
  }

  function redraw() {
    if (!frame) frame = requestAnimationFrame(draw);
  }

  function release() {
    if (held) void adapter.audition(held.pitch, 100, false).catch(report);
    held = undefined;
  }

  const minZoom = 16, maxZoom = 384;
  let scrollBeforeZoom = 0;

  function updateExtent(minWidth = 0) {
    const lastBeat = Math.max(end, guide.end, markers.end, adapter.playheadBeats,
      sessionLoop.stopBeats > sessionLoop.startBeats ? sessionLoop.stopBeats : 0);
    const labelWidth = labels.offsetWidth;
    const visibleEnd = main.scrollLeft + (main.clientWidth - labelWidth);
    extent.style.width = labelWidth + Math.max(minWidth, visibleEnd, x(lastBeat + 4), markers.endPixel(x) + 4 * zoom) + 'px';
  }

  function setZoom(value: number, cursor?: number, pinStart = false) {
    if (gesture || ruler.isDragging()) {
      zoomSlider.setValue(zoom);
      return;
    }
    const next = Math.max(minZoom, Math.min(maxZoom, value));
    if (next === zoom) return;
    const width = Math.max(0, main.clientWidth - labels.offsetWidth);
    const left = cursor === undefined
      ? zoomScrollLeft(main.scrollLeft, width, zoom, next, pinStart)
      : zoomScrollLeftAt(main.scrollLeft, cursor, zoom, next);
    zoom = next;
    zoomSlider.setValue(zoom);
    // Short tracks may need extra room to keep the anchor under the cursor.
    updateExtent(left + width);
    main.scrollLeft = left;
    draw();
  }

  const zoomSlider = bindSlider(document.getElementById('zoom')!, options.signal, {
    label: 'Zoom', min: minZoom, max: maxZoom, value: zoom, format: v => Math.round(v) + ' pixels per beat',
    onDragStart: () => { scrollBeforeZoom = main.scrollLeft; },
    onCancel: () => {
      main.scrollLeft = scrollBeforeZoom;
      draw();
    },
    preview: value => setZoom(value, undefined, true),
  });

  function changeRows(offset: number, pitch?: number, anchor?: Hit) {
    const group = hits.filter(hit => selected.has(hit.id));
    const pitches = rowPitches(group, rows, offset, pitch);
    if (pitches?.size) editHits('Change articulation', { kind: 'articulation', pitches }, anchor ?? group[0]);
  }

  // Keyboard offsets count expanded articulations only. Pointer offsets count screen rows.
  function previewRow(hit: Hit) {
    const offset = rowStep?.offset ?? committingOffset;
    return offset ? expanded[expanded.indexOf(hit.row) + offset] ?? hit.row : hit.row;
  }

  function stepRows(delta: number) {
    const group = rowStep?.hits ?? hits.filter(hit => selected.has(hit.id));
    const offset = (rowStep?.offset ?? 0) + delta;
    if (group.some(hit => rows[hit.row].collapsed)) {
      report('Expand the selected instrument groups before changing articulation.');
      return;
    }
    const pitches = rowPitches(group.map(hit => ({ id: hit.id, row: expanded.indexOf(hit.row) })),
      expanded.map(index => rows[index]), offset);
    if (!pitches?.size) return;
    clearTimeout(rowStep?.timer);
    rowStep = { hits: group, offset, pitches, timer: window.setTimeout(flushRowStep, 200) };
    redraw();
    const anchor = group[0];
    void previewHit(pitches.get(anchor.id)!, anchor.velocity).catch(report);
  }

  function cancelRowStep() {
    if (!rowStep) return;
    clearTimeout(rowStep.timer);
    rowStep = undefined;
    redraw();
  }

  function flushRowStep() {
    if (!rowStep) return false;
    const { pitches, offset } = rowStep;
    cancelRowStep();
    if (!offset || blocking() || engine.pendingPlan) return false;
    // Retain the preview on transport redraws until the model refreshes.
    committingOffset = offset;
    const queue = {
      actions: [] as (() => void)[], track: adapter.trackId, playlist: adapter.playlistId,
      map: engine.activeMapId, cancelled: false,
    };
    stepQueue = queue;
    const saving = editHits('Change articulation', { kind: 'articulation', pitches });
    void (async () => {
      try {
        let saved = await saving;
        while (saved && !queue.cancelled && queue.actions.length) {
          if (blocking() || engine.pendingPlan || queue.track !== adapter.trackId ||
              queue.playlist !== adapter.playlistId || queue.map !== engine.activeMapId) break;
          const action = queue.actions.shift()!;
          queuedEdit = undefined;
          runningQueued = true;
          try { action(); }
          finally { runningQueued = false; }
          if (queuedEdit) saved = await queuedEdit;
        }
      } catch (error) {
        report(error);
      } finally {
        if (stepQueue === queue) stepQueue = undefined;
      }
    })();
    return true;
  }

  function afterRowStep(action: () => void) {
    if (runningQueued) return false;
    if (!stepQueue && !flushRowStep()) return false;
    if (!stepQueue) return false;
    stepQueue.actions.push(action);
    return true;
  }

  function pendingRowActions() {
    return !runningQueued && !!stepQueue && !stepQueue.cancelled;
  }

  function flushForView() {
    flushRowStep();
    return owner === 'pending' ? committingOffset : 0;
  }

  function refreshView(offset = flushForView()) {
    refresh();
    if (offset && owner === 'pending') {
      committingOffset = offset;
      redraw();
    }
  }

  function command(action: HitAction, target?: number) {
    if (!runningQueued && (rowStep || stepQueue)) {
      if (afterRowStep(() => command(action, target))) return;
    }
    if (blocking() || engine.pendingPlan) return;
    try {
      if (isPaste(action)) {
        const copied = readClipboard();
        if (!copied.length) return;
        paste = preparePaste(adapter, action, copied, 0, step(), { target, snap: getSnap(), draft });
      } else {
        if (!selected.size) return;
        if (action === 'Delete') {
          editHits('Delete hits', { kind: 'delete', noteIds: [...selected] });
          return;
        }
        const save = action === 'Copy' || action === 'Cut';
        const capture = captureHits(adapter, selected, save && action);
        if (save) {
          if (action === 'Cut') editHits('Cut hits', { kind: 'delete', noteIds: capture.noteIds });
          else report('Copied hits: ' + capture.hits.length, true);
          return;
        }
        paste = preparePaste(adapter, action, capture.hits, capture.first, step(), { draft });
      }
      if (paste.unmatched.length) refresh();
      else {
        const edit = paste.resolve([]);
        paste = undefined;
        editHits(action, edit);
      }
    } catch (error) { report(error); }
  }

  // Resolve a click against the preview the user saw before rows can change.
  function previewHitAt(origin: Point) {
    return hits.find(hit => {
      const row = selected.has(hit.id) ? previewRow(hit) : hit.row;
      return row === yRow(origin.y) && hitDiamond(origin, { x: x(hit.beat), y: rowY(row) });
    });
  }

  canvas.addEventListener('contextmenu', openMenu, options);
  function openMenu(event: MouseEvent) {
    event.preventDefault();
    const origin = point(event);
    if (!runningQueued && (rowStep || stepQueue)) {
      const clicked = previewHitAt(origin);
      if (afterRowStep(() => {
        if (document.querySelector('dialog[open]')) return;
        showMenuAt(event, origin, clicked && hits.find(hit => hit.id === clicked.id));
      })) return;
    }
    if (blocking() || engine.pendingPlan) return;
    showMenuAt(event, origin, hits.find(h => hitDiamond(origin, center(h))));
  }
  function showMenuAt(event: MouseEvent, origin: Point, anchor: Hit | undefined) {
    if (anchor && !selected.has(anchor.id)) {
      selectOnPointerDown(selected, anchor.id, false);
      updateBar();
      redraw();
    }
    const anchorBeat = anchor?.beat ?? Math.max(0, beat(origin.x));
    const clipboard = readClipboard().length ? { adapter, anchorBeat, snap: getSnap() } : undefined;
    context = showHitMenu(event, engine.activeMap, !!selected.size, clipboard,
      command, pitch => changeRows(0, pitch), options.signal,
      () => expressionMenu(lengthMenu), () => expressionMenu(chokeMenu), () => {
        context = ornamentsMenu(event, options.signal, adapter, [...selected], changes => {
          ornamentPreview = changes;
          redraw();
        }, applyExpression);
      });
    function expressionMenu(show: typeof lengthMenu) {
      context = show(event, options.signal, adapter, [...selected], step(), changes => {
        lengthPreview = changes;
        redraw();
      }, applyExpression);
    }
  }

  function applyExpression(edit: ExpressionEdit) {
    void commitQueued(async () => {
      const label = { length: 'Note Length', choke: 'Cymbal Choke', ornament: 'Ornaments' }[edit.kind];
      const result = await engine.applyExpression(label, edit, adapter.clipBounds, adapter.lengthShift);
      if (result.message) report(result.message);
    });
  }

  const shortcuts: Record<string, HitAction> = { c: 'Copy', x: 'Cut', v: 'Paste', d: 'Duplicate' };
  window.addEventListener('keydown', handleShortcut, options);
  window.addEventListener('keyup', event => {
    if (takeArrowRelease(event) && event.target === canvas && document.activeElement === canvas) handleShortcut(event);
  }, options);

  function handleShortcut(event: KeyboardEvent) {
    if (event.isComposing || event.defaultPrevented || document.querySelector('dialog[open]')) return;
    if (event.key === 'Escape' && rowStep) {
      event.preventDefault();
      return cancelRowStep();
    }
    if (event.key === 'Escape' && pendingRowActions() && stepQueue!.actions.length) {
      event.preventDefault();
      stepQueue!.cancelled = true;
      stepQueue!.actions.length = 0;
      return;
    }
    if (event.key === 'Escape' && (gesture?.drag || gesture?.length) && !gesture.fader) {
      event.preventDefault();
      return cancel();
    }
    if (event.key === 'Escape' && draft && (!blocking() || gesture?.paint)) {
      event.preventDefault();
      // Escape during a painted stroke must also drop the stroke, or pointerup would still create the clip.
      if (gesture?.paint) cancel();
      return discardDraft();
    }
    if (event.key === 'Escape' && (gesture?.paint || escapeFader(gesture))) {
      event.preventDefault();
      return cancel();
    }
    for (const target of [event.target, document.activeElement]) {
      if (target instanceof HTMLElement && (target.matches('input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=range]), textarea, select') || target.isContentEditable)) return;
    }
    const arrow = event.code || event.key;
    const direction = arrow === 'ArrowLeft' ? -1 : arrow === 'ArrowRight' ? 1 : 0;
    if (event.altKey && !direction) {
      if (!event.metaKey && !event.ctrlKey && selected.size && !blocking() && !engine.pendingPlan &&
          (arrow === 'ArrowUp' || arrow === 'ArrowDown')) {
        event.preventDefault();
        stepRows(arrow === 'ArrowUp' ? -1 : 1);
      }
      return;
    }
    const key = event.key.toLowerCase();
    if (event.metaKey || event.ctrlKey) {
      const action = shortcuts[key];
      if (action && !event.shiftKey && !event.altKey) {
        event.preventDefault();
        return command(action);
      }
      if (key !== 'a' || (lock.active && !pendingRowActions())) return;
      event.preventDefault();
      selectHits(selectAllHits);
      return;
    }
    if (key === 'l' && !event.repeat && !blocking() && !engine.pendingPlan) {
      event.preventDefault();
      return toggleLengths();
    }
    if (key === 'd' || key === 'v') {
      event.preventDefault();
      if (!event.repeat) setTool(key === 'd');
      return;
    }
    if (direction || key === 'delete' || key === 'backspace') {
      if (!selected.size) return;
      event.preventDefault();
      if (engine.pendingPlan) return report('Finish the map switch first.', true);
      if (blocking() && !pendingRowActions()) return report('Editor busy. Try again.', true);
      const timed = event.altKey;
      const editSelection = () => {
        if (!selected.size) return;
        const noteIds = [...selected];
        if (direction) {
          let deltaBeats: number;
          if (timed) {
            // Use one distance for the whole selection to preserve its spacing.
            const first = hits.reduce<Hit | undefined>((earliest, hit) =>
              selected.has(hit.id) && (!earliest || hit.beat < earliest.beat) ? hit : earliest, undefined);
            deltaBeats = first ? adapter.timedNudge(first.beat, direction) : direction * adapter.bpm / 6000;
          } else deltaBeats = direction * step();
          editHits('Nudge hits', { kind: 'nudge', noteIds, deltaBeats });
        } else editHits('Delete hits', { kind: 'delete', noteIds });
      };
      if (!afterRowStep(editSelection)) editSelection();
      return;
    }
    if (key !== 't' && key !== 'z') return;
    event.preventDefault();
    setZoom(key === 't' ? zoom * 1.25 : zoom / 1.25);
  }

  function wheel(event: WheelEvent) {
    if (!event.altKey) return;
    event.preventDefault();
    const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16
      : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? main.clientHeight : 1;
    const cursor = Math.max(0, event.clientX - canvas.getBoundingClientRect().left);
    setZoom(zoom * Math.exp(-event.deltaY * unit * 0.002), cursor);
  }
  for (const area of [main, ruler.row, ...markers.rows, velocityLane.lane]) {
    area.addEventListener('wheel', wheel, { ...options, passive: false });
  }

  function cancel() {
    cancelRowStep();
    if (gesture?.drag?.copy) {
      selected.clear();
      for (const id of gesture.before) selected.add(id);
    }
    release();
    velocityLane.cancel();
    transforms.cancel();
    clearPreview();
    finishGridGesture();
  }

  function finishGridGesture() {
    if (!gesture) return;
    if (gesture.length) lengthPreview = undefined;
    endLongPress(gesture);
    const { pointer } = gesture;
    gesture = undefined;
    if (canvas.hasPointerCapture(pointer)) canvas.releasePointerCapture(pointer);
    lock.end();
    updateBar();
    redraw();
  }

  function resize() {
    updateExtent();
    draw();
  }

  function refresh() {
    context?.close();
    ornamentPreview = undefined;
    canvas.classList.remove('length-handle');
    lengthPreview = undefined;
    midiImport.refresh();
    if (owner === 'slider' && trackId === adapter.trackId) {
      refreshPending = true;
      return;
    }
    refreshPending = false;
    committingOffset = 0;
    cancel();
    if (stepQueue && (stepQueue.track !== adapter.trackId || stepQueue.playlist !== adapter.playlistId ||
        stepQueue.map !== engine.activeMapId)) stepQueue.cancelled = true;
    if (trackId !== adapter.trackId) {
      rowsMenu.close();
      draft = undefined;
      mapActions.update(true, true);
      picker.close();
      choice = undefined;
      selected.clear();
      main.scrollTo(0, 0);
      report('');
    }
    if (paste && (trackId !== adapter.trackId || paste.map.id !== engine.activeMapId ||
        engine.pendingPlan || paste.playlistId !== adapter.playlistId)) paste = undefined;
    if (draft?.playlistId !== adapter.playlistId) draft = undefined;
    trackId = adapter.trackId;
    const map = adapter.engine.activeMap;
    track.textContent = trackId ? adapter.trackName ?? '' : 'No focused track';
    updatePicker();
    const groups = trackId ? engine.pendingPlan?.unmatched : undefined;
    if (paste) remap.update(map, paste.map, paste.unmatched, paste.notes);
    else remap.update(map, trackId ? engine.pendingMap : undefined, groups, groups?.length ? engine.document.notes : []);
    track.title = track.textContent + ' — Click to switch scope to the whole track';
    const notes = trackId ? adapter.engine.getRenderedNotes() : [];
    pitches = engine.sourceMapConfirmed ? [] : notes.map(n => n.pitch);
    updateSource();
    const bounds = adapter.clipBounds;
    const available = notes.filter(n => inClip(n, bounds));
    const filtered = trackId ? visibleRows(map, available, input('unmapped').checked, !drawing && input('unused').checked) : [];
    layout = adapter.rowLayout;
    grouped.checked = layout.grouped;
    lengths.checked = !!layout.showLengths;
    rows = layoutRows(map, filtered, layout);
    rowMapId = engine.activeMapId;
    rowContext = { map, filtered };
    reorder.update(rows, JSON.stringify([trackId, adapter.playlistId, map, layout, filtered]));
    canvas.title = '';
    indices.clear();
    expanded = [];
    rows.forEach((row, i) => {
      if (row.collapsed) {
        for (const child of row.children) indices.set(child.pitch, i);
      } else if (!row.children) {
        expanded.push(i);
        indices.set(row.pitch, i);
      }
    });
    updateLabels(trackId, rows);
    updateLock();
    hits = [];
    emptyClip.hidden = !trackId || !adapter.midiCapable || !!draft || [...bounds.values()].some(c => c.active);
    end = draft ? draft.stopTick / ticks : 0;
    for (const clip of bounds.values()) end = Math.max(end, clip.absoluteStart + clip.lengthBeats);
    const visible = new Set<string>();
    const lengthPitches = new Set(filtered.filter(row => showsLength(layout, row.key)).map(row => row.pitch));
    for (const { id, pitch, clipId, startBeats, velocity, ownMuted, muted, durationBeats } of available) {
      const row = indices.get(pitch);
      const clip = bounds.get(clipId)!;
      const beat = clip.absoluteStart + startBeats;
      if (row === undefined) continue;
      const { bar, beat: beatInBar } = adapter.barBeat(beat);
      hits.push({ id, clipId, pitch, row, beat, bar, beatInBar, start: startBeats, velocity, ownMuted, muted,
        duration: durationBeats, stop: clip.absoluteStart + clip.lengthBeats, showLength: durationBeats > 0 && lengthPitches.has(pitch) });
      visible.add(id);
    }
    for (const id of selected) if (!visible.has(id)) selected.delete(id);
    updateBar();
    resize();
  }

  async function audition(button: HTMLButtonElement, pointer: number) {
    held = { pointer, pitch: Number(button.dataset.pitch) };
    await adapter.audition(held.pitch, 100, true);
  }

  for (const area of [labels, remap.panel, midiImport.dialog]) {
    area.addEventListener('keydown', event => {
      if (!(event.target instanceof HTMLButtonElement) || event.isComposing) return;
      if (event.key !== ' ' && event.key !== 'Enter') return;
      if (area === labels && !event.target.matches('.instrument-name')) event.stopPropagation();
      if (!event.target.matches('.speaker')) return;
      event.stopPropagation();
      event.preventDefault();
      if (!held && !event.repeat) void audition(event.target, -1).catch(report);
    }, options);
    area.addEventListener('keyup', event => {
      if (event.key !== ' ' && event.key !== 'Enter') return;
      if (event.target instanceof Element && event.target.matches('.instrument-name')) return;
      if (area === labels || held?.pointer === -1) event.stopPropagation();
      if (held?.pointer === -1) release();
    }, options);
    area.addEventListener('focusout', () => {
      if (held?.pointer === -1) release();
    }, options);
    area.addEventListener('pointerdown', event => {
      const speaker = event.target instanceof Element && event.target.closest<HTMLButtonElement>('.speaker');
      if (!speaker || event.button !== 0 || held) return;
      event.stopPropagation();
      speaker.setPointerCapture(event.pointerId);
      void audition(speaker, event.pointerId).catch(report);
    }, options);
  }

  function commitQueued(edit: () => Promise<void>) {
    let saved = false;
    const done = lock.commit(async () => {
      await edit();
      saved = true;
    }).then(() => saved);
    if (runningQueued) queuedEdit = done;
    return done;
  }

  function editHits(label: string, edit: NoteEdit, preview?: Hit): Promise<boolean> {
    return commitQueued(async () => {
      const result = await engine.applyNoteEdit(label, edit, adapter.clipBounds);
      if (options.signal.aborted) return;
      if (result.clamped) return report('Cannot nudge past the clip boundary.', true);
      if (preview && 'pitches' in edit && result.skipped < edit.pitches.size)
        void previewHit(edit.pitches.get(preview.id)!, preview.velocity).catch(report);
      if ('draft' in edit && edit.draft) {
        draft = undefined;
        refresh();
      }
      if (label === 'Import MIDI' && edit.kind === 'paste') {
        report(`Imported ${edit.hits.length - result.skipped} hits` +
          (result.skipped ? ` (skipped ${result.skipped} overlapping)` : ''), true);
      } else if (result.skipped) report((edit.kind === 'paste' ? 'Skipped overlapping hits: ' :
        'Skipped hidden or unavailable hits: ') + result.skipped);
      if (!result.selected) return;
      const ids = new Set(result.selected);
      selected.clear();
      for (const hit of hits) if (ids.has(hit.id)) selected.add(hit.id);
      updateBar(view => transforms.update(view, selected.size ? 'Selection' : undefined));
      redraw();
    });
  }

  async function previewHit(pitch: number, value: number) {
    await adapter.audition(pitch, value, true);
    await new Promise(resolve => setTimeout(resolve, 100));
    await adapter.audition(pitch, value, false);
  }

  function startPaint(origin: Point, event: Pick<MouseEvent, 'metaKey' | 'ctrlKey'>) {
    const row = yRow(origin.y);
    if (engine.pendingPlan || rows[row]?.children) return;
    const snap = event.metaKey || event.ctrlKey ? undefined : getSnap();
    const at = beat(origin.x);
    const proposed = draft && draftBounds(draft);
    const creating = proposed && clipAt(proposed, at);
    const bounds = proposed && creating ? proposed : adapter.clipBounds;
    const clip = clipAt(bounds, at);
    if (!clip) {
      startDraft(at);
      return;
    }
    const pitch = rows[row]?.pitch;
    if (pitch === undefined) return;
    const first = snap ? loopBeat(at, {
      ...snap, lines: (from, to) => lines(from, to).filter(line => clipAt(bounds, line)?.id === clip.id),
    }) : at;
    const edit = {
      kind: 'insert' as const, draft: creating ? draft : undefined, beats: [first],
      pitch, velocity: drawVelocity(), durationBeats: snap?.step ?? 0.25,
    };
    void previewHit(pitch, edit.velocity).catch(report);
    return { row, first, step: step(), edit };
  }

  function point(event: MouseEvent) {
    const rect = canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left + main.scrollLeft, y: event.clientY - rect.top + main.scrollTop };
  }

  function handleAt(p: Point) {
    if (drawing || !selected.size) return;
    const row = yRow(p.y);
    if (Math.abs(p.y - rowY(row)) > 5) return;
    for (const hit of hits) {
      if (!hit.showLength || row !== hit.row || !selected.has(hit.id)) continue;
      const end = Math.min(hit.stop, hit.beat + hit.duration);
      if (Math.abs(p.x - x(end)) <= 5 && !previewHitAt(p)) return { end, actual: hit.beat + hit.duration };
    }
  }

  canvas.addEventListener('pointermove', event => {
    const origin = point(event);
    const group = rows[yRow(origin.y)];
    canvas.classList.toggle('length-handle', !!gesture?.length || (!gesture && !!handleAt(origin)));
    const hit = group?.collapsed && !gesture && previewHitAt(origin);
    const child = hit && group.children.find(row => row.pitch === hit.pitch);
    canvas.title = child ? engine.customNames[child.key] ?? child.name : '';
  }, options);

  canvas.addEventListener('dblclick', event => {
    if (event.button || drawing || event.altKey || blocking()) return;
    const origin = point(event);
    const group = rows[yRow(origin.y)];
    if (group?.collapsed) return collapse([group], false);
    if (handleAt(origin) || hits.some(hit => hitDiamond(origin, center(hit)))) return;
    const paint = startPaint(origin, event);
    if (paint) editHits('Draw hit', paint.edit);
  }, options);

  canvas.addEventListener('pointerdown', event => {
    canvas.focus({ preventScroll: true });
    if (!runningQueued && (rowStep || stepQueue) && event.button === 0) {
      const origin = point(event);
      const { shiftKey, altKey, metaKey, ctrlKey } = event;
      const erase = drawing;
      const clicked = previewHitAt(origin);
      const clickedRow = rows[yRow(origin.y)];
      const clickedPitch = clickedRow?.pitch;
      if (afterRowStep(() => {
        if (erase && clickedRow?.children && !(altKey && clickedRow.collapsed && clicked)) {
          if (clickedRow.collapsed) collapse([clickedRow], false);
          return;
        }
        const anchor = clicked && hits.find(hit => hit.id === clicked.id);
        if (erase && anchor && !altKey) {
          editHits('Delete hit', { kind: 'delete', noteIds: [anchor.id] });
          return;
        }
        if (erase && !clicked) {
          const row = rows.findIndex(item => item.pitch === clickedPitch);
          const paint = row < 0 ? null : startPaint({ x: origin.x, y: rowY(row) }, { metaKey, ctrlKey });
          if (paint) editHits('Draw hit', paint.edit);
          return;
        }
        if (clicked && !anchor) return;
        const toggle = selectOnPointerDown(selected, anchor?.id, shiftKey);
        selectOnClick(selected, anchor?.id, shiftKey, false, toggle);
        updateBar();
        redraw();
      })) return;
    }
    if (flushRowStep()) return;
    if (event.button !== 0 || blocking() || engine.pendingPlan) return;
    const origin = point(event);
    const row = yRow(origin.y);
    const lane = rows[row];
    const anchor = hits.find(hit => hit.row === row && hitDiamond(origin, center(hit)));
    if (drawing && lane?.collapsed && !(event.altKey && anchor)) return collapse([lane], false);
    if (anchor && drawing && !event.altKey) {
      editHits('Delete hit', { kind: 'delete', noteIds: [anchor.id] });
      return;
    }
    if (drawing && !anchor) {
      const paint = startPaint(origin, event);
      if (!paint || !lock.begin('grid')) return;
      try { canvas.setPointerCapture(event.pointerId); } catch {}
      gesture = { pointer: event.pointerId, origin, paint, before: new Set(selected), delta: 0 };
      return redraw();
    }
    if (!lock.begin('grid')) return;
    const length = !anchor && handleAt(origin);
    if (length) {
      try { canvas.setPointerCapture(event.pointerId); } catch {}
      const plan = prepareLength(engine.getRenderedNotes(), [...selected], adapter.clipBounds);
      gesture = { pointer: event.pointerId, origin, before: new Set(selected), delta: 0, length: { ...length, plan } };
      return;
    }
    const before = anchor && event.altKey ? new Set(selected) : undefined;
    const toggle = selectOnPointerDown(selected, anchor?.id, event.shiftKey);
    velocityLane.readout();
    try { canvas.setPointerCapture(event.pointerId); } catch {}
    gesture = { pointer: event.pointerId, origin, before: before ?? new Set(selected), delta: 0 };
    if (anchor) {
      const group = hits.filter(hit => selected.has(hit.id));
      const copy = event.altKey;
      // Copies may cross clip boundaries. Moves stay relative to each source clip.
      const earliest = group.reduce((min, hit) => Math.min(min, copy ? hit.beat : hit.start), Infinity);
      gesture.drag = {
        anchor, group, earliest, copy, last: origin, shiftClick: event.shiftKey, toggle, moved: false, offset: 0,
      };
    }
    if (anchor && !event.altKey && !event.shiftKey) {
      const x = event.clientX, y = event.clientY;
      armLongPress(gesture, anchor, hits, selected, x, y, openVelocityFader, draw);
    }
    redraw();
  }, options);

  function previewFader(fader: ReturnType<typeof openVelocityFader>, clientY: number) {
    const result = fader.move(clientY);
    previewVelocities = new Map(result.updates.map(note => [note.id, note.velocity]));
    velocityLane.readout();
    draw();
    return velocitiesToSave(result);
  }

  function previewDrag(state: Gesture, p: Point, shift: boolean) {
    const { drag } = state;
    if (!drag) return;
    const { anchor, earliest, group, copy } = drag;
    const dx = p.x - state.origin.x, dy = p.y - state.origin.y;
    drag.last = p;
    drag.moved ||= Math.hypot(dx, dy) >= 4;
    drag.axis = dragAxis(dx, dy, shift, drag.axis);
    if (state.press && (shift || drag.moved)) endLongPress(state);

    const offset = yRow(p.y) - anchor.row;
    drag.offset = drag.axis === 'horizontal' || (copy && lockCopyLane.checked)
      ? 0 : dragRowOffset(group, rows.length, offset);
    if (group.some(hit => rows[hit.row].collapsed || rows[hit.row + drag.offset].children)) drag.offset = 0;

    if (drag.axis === 'vertical' || Math.abs(dx) < 3 || (!drag.moved && (copy || drag.shiftClick))) {
      state.delta = 0;
    } else {
      const delta = dx / zoom;
      const target = Math.max(0, anchor.beat + delta);
      const grid = input('snap').checked ? lines(target - 2, target + 2) : [];
      state.delta = dragDelta(anchor.beat, delta, earliest, grid);
    }
    redraw();
  }

  for (const type of ['keydown', 'keyup'] as const) {
    window.addEventListener(type, event => {
      if (event.key === 'Shift' && gesture?.drag && !gesture.fader)
        previewDrag(gesture, gesture.drag.last, type === 'keydown');
    }, options);
  }

  function move(event: PointerEvent) {
    if (gesture?.pointer !== event.pointerId) return;
    const fader = moveLongPress(gesture, event.clientX, event.clientY);
    if (fader) {
      previewFader(fader, event.clientY);
      return;
    }
    const p = point(event);
    const { drag, origin, before, paint } = gesture;
    if (gesture.length) {
      const handle = gesture.length;
      const dx = p.x - origin.x;
      handle.edit = undefined;
      lengthPreview = undefined;
      report('');
      if (!dx) return redraw();
      const target = loopBeat(handle.end + dx / zoom, event.metaKey || event.ctrlKey ? undefined : { step: step(), lines });
      const edit: ExpressionEdit = { kind: 'length', noteIds: [...selected],
        length: { kind: 'drag', deltaBeats: target - handle.actual } };
      try {
        lengthPreview = handle.plan(edit.length).changes;
        handle.edit = edit;
      } catch (error) { report(error); }
      return redraw();
    }
    if (drag) return previewDrag(gesture, p, event.shiftKey);
    if (paint) {
      const dx = p.x - origin.x, dy = p.y - origin.y;
      if (!paint.direction && Math.max(Math.abs(dx), Math.abs(dy)) >= 4)
        paint.direction = Math.abs(dx) >= Math.abs(dy) ? 'horizontal' : 'vertical';
      if (paint.direction === 'vertical') paint.edit.velocity = shiftedVelocity(drawVelocity(), -Math.round(dy));
      if (paint.direction === 'horizontal') {
        const count = Math.round((beat(p.x) - paint.first) / paint.step);
        const bounds = paint.edit.draft ? draftBounds(paint.edit.draft) : adapter.clipBounds;
        paint.edit.beats = Array.from({ length: Math.abs(count) + 1 },
          (_, i) => paint.first + Math.sign(count) * i * paint.step).filter(at => clipAt(bounds, at));
      }
      return redraw();
    }
    const box = gesture.box = marquee(origin, p);
    for (const hit of hits) {
      if (before.has(hit.id) || box.contains(center(hit))) selected.add(hit.id);
      else selected.delete(hit.id);
    }
    velocityLane.readout();
    redraw();
  }

  function dropHits(drag: HitDrag, delta: number) {
    const { anchor, group, offset, copy } = drag;
    if (!copy && !offset) {
      lock.commit(async () => {
        const result = await adapter.engine.moveNotes([...selected], delta, adapter.clipBounds);
        if (result && 'clamped' in result && result.clamped)
          report('Cannot nudge past the clip boundary.', true);
      });
      return;
    }
    if (!copy && !delta) return changeRows(offset, undefined, anchor);

    const pitches = rowPitches(group, rows, offset);
    if (!pitches) return;
    if (copy) {
      try {
        editHits('Copy hits', prepareDragCopy(adapter, selected, pitches, delta, draft));
      } catch (error) { report(error); }
    } else {
      editHits('Move hits', { kind: 'move', pitches, deltaBeats: delta }, anchor);
    }
  }

  window.addEventListener('pointermove', move, options);
  window.addEventListener('pointerup', event => {
    if (gesture?.pointer !== event.pointerId) return;
    if (gesture.fader) {
      const updates = previewFader(gesture.fader, event.clientY);
      if (!updates) previewVelocities = undefined;
      finishGridGesture();
      if (updates) void lock.commit(() => adapter.engine.setVelocities(updates)).then(velocityLane.readout);
      return;
    }
    move(event);
    if (gesture.length) {
      const { edit } = gesture.length;
      finishGridGesture();
      if (edit) applyExpression(edit);
      return;
    }
    const { delta, drag, paint } = gesture;
    if (drag) {
      const changed = !!(delta || drag.offset);
      selectOnClick(selected, drag.anchor.id, drag.shiftClick, changed || drag.moved, drag.toggle);
      finishGridGesture();
      if (changed && (!drag.copy || drag.moved)) dropHits(drag, delta);
      return;
    }
    finishGridGesture();
    if (paint) editHits('Draw hits', paint.edit);
  }, options);

  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
    window.addEventListener(type, event => {
      if (held?.pointer === event.pointerId) release();
      if (type === 'pointercancel' && gesture?.pointer === event.pointerId) cancel();
    }, options);
  }
  window.addEventListener('resize', resize, options);
  window.addEventListener('blur', cancel, options);
  document.addEventListener('visibilitychange', zoomSlider.cancel, options);
  document.addEventListener('visibilitychange', cancel, options);
  main.addEventListener('scroll', draw, options);
  follow.addEventListener('change', () => {
    try { localStorage.setItem(followKey, String(follow.checked)); } catch {}
  }, options);
  lockCopyLane.addEventListener('change', () => {
    try { localStorage.setItem(lockCopyKey, String(lockCopyLane.checked)); } catch {}
  }, options);
  colors.addEventListener('change', () => {
    try { localStorage.setItem(colorsKey, String(colors.checked)); } catch {}
    draw();
  }, options);
  for (const field of [division, modifier]) field.addEventListener('change', redraw, options);
  for (const id of ['unmapped', 'unused']) input(id).addEventListener('change', () => refreshView(), options);
  const observer = new ResizeObserver(resize);
  observer.observe(main);
  const unsubscribe = adapter.subscribeView(refresh, report);
  const stopTransport = adapter.onTransportChange(transportChanged);
  report('');
  setTool(false);
  void catalog();
  return () => {
    source.hidden = emptyClip.hidden = cancelClip.hidden = true;
    tools.remove();
    clearTimeout(rowStep?.timer);
    clearTimeout(statusTimer);
    clearTimeout(pendingTimer);
    controller.abort();
    unsubscribe();
    stopTransport();
    observer.disconnect();
    cancel();
    cancelAnimationFrame(frame);
    transforms.dispose();
    velocityLane.dispose();
    canvas.width = 0;
    labels.replaceChildren();
    track.textContent = '';
  };
}
