import { mountVariantsBar } from './variantsBar';
import { mountGuide } from './guideWaveform';
import { mountMarkerLanes } from './markerLanes';
import { mountRuler } from './ruler';
import { bindSlider } from './slider';
import { detectBestSourceMap } from '../domain/remapper';
import { BUILT_IN_MAPS } from '../domain/builtInMaps';
import type { MapStore } from '../luna/mapStore';
import { mountRemapPanel } from './remapPanel';
import { gridBeats, type GridDivision, type GridModifier, type RenderedNote } from '../domain/transform';
import type { LunaAdapter } from '../luna/lunaAdapter';
import { velocityColor } from './velocityMath';
import { mountVelocityLane } from './velocityLane';
import { openVelocityFader } from './inlineVelocityFader';
import { mountTransformBar } from './transformBar';
import { mountInstrumentLabels } from './instrumentLabels';
import { visibleRows } from './rowFilter';
import { beatX, dragDelta, followScrollLeft, hitDiamond, marquee, radius, rowHeight, rowY, xBeat, yRow, zoomScrollLeft, zoomScrollLeftAt, type Point } from './gridMath';

type Owner = 'grid' | 'velocity' | 'slider' | 'rename';
export type EditLock = {
  begin(owner: Owner): boolean;
  end(): void;
  commit(edit: () => Promise<unknown>): Promise<void>;
};

type Hit = { clipId: string; id: string; row: number; beat: number; start: number; velocity: number };
type Gesture = {
  pointer: number;
  origin: Point;
  before: Set<string>;
  anchor?: Hit;
  press?: { timer: number; x: number; y: number };
  fader?: ReturnType<typeof openVelocityFader>;
  earliest: number;
  box?: ReturnType<typeof marquee>;
  delta: number;
};

export function mountGrid(adapter: LunaAdapter, status: HTMLElement, store: MapStore) {
  const main = document.querySelector('main')!;
  const canvas = document.querySelector('canvas')!;
  const ctx = canvas.getContext('2d')!;
  const labels = document.getElementById('labels')!;
  const track = document.getElementById('track')!;
  const extent = document.getElementById('extent')!;
  const input = (id: string) => document.querySelector<HTMLInputElement>('#' + id)!;
  let zoom = 96;
  const followButton = document.querySelector<HTMLButtonElement>('#follow')!;
  const followKey = 'drum-programmer.follow-playhead';
  let follow = true;
  try { follow = localStorage.getItem(followKey) !== 'false'; } catch {}
  followButton.setAttribute('aria-pressed', String(follow));
  const colors = input('velocity-colors');
  const colorsKey = 'drum-programmer.velocity-colors';
  try { colors.checked = localStorage.getItem(colorsKey) === 'true'; } catch {}
  const division = document.querySelector<HTMLSelectElement>('#division')!;
  const modifier = document.querySelector<HTMLSelectElement>('#modifier')!;
  const controller = new AbortController();
  const options = { signal: controller.signal };
  const selected = new Set<string>();
  let trackId: string | undefined;
  let hits: Hit[] = [];
  let previewBeats: Map<string, number> | undefined;
  let previewVelocities: Map<string, number> | undefined;
  const velocityOf = (hit: Hit) => previewVelocities?.get(hit.id) ?? hit.velocity;
  let gesture: Gesture | undefined;
  let owner: Owner | 'pending' | undefined;
  let held: { pointer: number; pitch: number } | undefined;
  let refreshPending = false;
  let frame = 0;
  let end = 0;

  const { engine } = adapter;
  const tools = document.createElement('div');
  tools.id = 'maps';
  tools.innerHTML = `<select aria-label="Drum map"></select><button>Import Map</button>
    <input hidden type="file" accept=".csv,.json">`;
  track.after(tools);
  const picker = tools.querySelector('select')!;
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
    library.replaceChildren(...ranked.map(({ map, percent }) =>
      new Option(map.name + ' (' + percent + '% matched)', map.id)));
    if (choice) library.value = choice;
  }

  function updatePicker() {
    const active = trackId && engine.activeMap;
    const available = active && !maps.some(m => m.id === active.id) ? [...maps, active] : maps;
    picker.replaceChildren(...available.map(map => {
      const option = document.createElement('option');
      option.value = map.id;
      option.textContent = map.name;
      return option;
    }));
    picker.value = active ? active.id : '';
  }

  async function catalog(upload?: File) {
    try {
      const custom = await (upload ? store.importFile(upload) : store.load());
      if (options.signal.aborted) return;
      maps = [...BUILT_IN_MAPS, ...custom];
      updatePicker();
      updateSource();
      if (upload) status.textContent = 'Imported ' + custom.at(-1)!.name;
    } catch (error) {
      report((upload ? 'Map import failed' : 'Cannot load drum maps') + ' — ' + error);
    }
  }
  tools.querySelector('button')!.addEventListener('click', () => file.click(), options);
  file.addEventListener('change', () => {
    const upload = file.files?.[0];
    file.value = '';
    if (upload) void catalog(upload);
  }, options);
  picker.addEventListener('change', () => {
    const map = maps.find(m => m.id === picker.value);
    picker.value = engine.activeMapId;
    if (map) void lock.commit(() => engine.requestMapSwitch(map));
  }, options);

  function blocking() {
    return !!owner || engine.saving || !trackId || options.signal.aborted;
  }

  function updateLock() {
    variants(blocking());
    transforms.setDisabled(engine.saving || (!!owner && owner !== 'slider'));
    source.disabled = picker.disabled = remap.panel.disabled = blocking();
  }

  const lock: EditLock & { readonly active: boolean } = {
    get active() { return blocking(); },
    begin(source) {
      if (blocking()) return false;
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
      owner = undefined;
      updateLock();
    },
    async commit(edit) {
      if (blocking()) return;
      owner = 'pending';
      updateLock();
      status.textContent = '';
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
  const updateLabels = mountInstrumentLabels(labels, adapter, lock, options.signal);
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
    choices => lock.commit(() => engine.applyUnmatchedDecisions(choices)),
    () => { if (!blocking()) engine.preview(); }, options.signal);
  const velocityLane = mountVelocityLane(main, canvas, lock,
    () => hits.filter(hit => selected.has(hit.id)).map(hit => ({ id: hit.id, velocity: velocityOf(hit) })),
    updates => adapter.engine.setVelocities(updates), options.signal, velocities => {
      previewVelocities = velocities ?? undefined;
      draw();
    });

  function selectTrack() {
    if (blocking()) return;
    selected.clear();
    updateBar(transforms.selectTrackScope);
    draw();
  }
  track.addEventListener('click', selectTrack, options);
  track.addEventListener('keydown', event => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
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

  function report(error: unknown) {
    if (!options.signal.aborted) status.textContent = String(error);
  }

  const x = (beat: number) => beatX(beat, zoom);
  const beat = (pixel: number) => xBeat(pixel, zoom);
  const center = (hit: Hit) => ({ x: x(hit.beat), y: rowY(hit.row) });
  const lines = (start: number, stop: number) => adapter.gridLines(start, stop,
    division.value as '1_4' | '1_8' | '1_16' | '1_32' | '1_64', modifier.value as GridModifier);

  let viewportLeft = 0;
  const pixel = (beats: number) => Math.round((x(beats) - viewportLeft) * devicePixelRatio) / devicePixelRatio;
  function getSnap() {
    if (!input('snap').checked) return;
    return { step: gridBeats(division.value as GridDivision, modifier.value as GridModifier), lines };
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
    if (!follow || lock.active || ruler.isDragging()) return;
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
    vertical(lines(start, stop), '#2B2D2F');
    vertical(beats, '#3D454B');
    vertical(bars, '#AEB8C0');
    if (loop.stopBeats > loop.startBeats) {
      const from = pixel(loop.startBeats), to = pixel(loop.stopBeats);
      ctx.fillStyle = loop.active ? '#FFBB0012' : '#C5B38409';
      ctx.fillRect(left + from, top, to - from, height);
      vertical([loop.startBeats, loop.stopBeats], loop.active ? '#FFBB00' : '#897D5C');
    }
    const stems = [];
    for (const hit of hits) {
      const active = selected.has(hit.id);
      const start = previewBeats?.get(hit.id) ?? hit.beat;
      // Share the stem's device-pixel center even at fractional beats and scroll offsets.
      const viewportX = pixel(start + (active && gesture ? gesture.delta : 0));
      const px = left + viewportX, py = rowY(hit.row);
      if (px < left - radius || px > left + width + radius) continue;
      const velocity = velocityOf(hit);
      stems.push({ id: hit.id, velocity, active, x: viewportX });
      if (py < top - radius || py > top + height + radius) continue;
      ctx.fillStyle = colors.checked ? velocityColor(velocity)
        : active ? '#FFBB00' : `rgba(229,245,255,${0.3 + velocity / 182})`;
      ctx.beginPath();
      ctx.moveTo(px, py - radius);
      ctx.lineTo(px + radius, py);
      ctx.lineTo(px, py + radius);
      ctx.lineTo(px - radius, py);
      ctx.closePath();
      ctx.fill();
      if (colors.checked && active) {
        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.lineWidth = 1;
      }
    }
    velocityLane.draw(width, stems, selected.size > 0);
    if (gesture?.fader && gesture.anchor) {
      gesture.fader.position(canvas.getBoundingClientRect(), {
        x: pixel(gesture.anchor.beat), y: rowY(gesture.anchor.row) - top,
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
    if (held) void adapter.audition(held.pitch, 0, false).catch(report);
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

  window.addEventListener('keydown', event => {
    if (event.key === 'Escape' && gesture?.fader) {
      event.preventDefault();
      return cancel();
    }
    if (event.altKey || event.isComposing || event.defaultPrevented) return;
    for (const target of [event.target, document.activeElement]) {
      if (target instanceof HTMLElement && (target.matches('input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=range]), textarea, select') || target.isContentEditable)) return;
    }
    const key = event.key.toLowerCase();
    if (event.metaKey || event.ctrlKey) {
      if (key !== 'a' || lock.active) return;
      event.preventDefault();
      selected.clear();
      for (const hit of hits) selected.add(hit.id);
      updateBar(view => transforms.update(view, selected.size ? 'Selection' : undefined));
      draw();
      return;
    }
    if (key !== 't' && key !== 'z') return;
    event.preventDefault();
    setZoom(key === 't' ? zoom * 1.25 : zoom / 1.25);
  }, options);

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
    release();
    velocityLane.cancel();
    transforms.cancel();
    clearPreview();
    finishGridGesture();
  }

  function finishGridGesture() {
    if (!gesture) return;
    clearTimeout(gesture.press?.timer);
    gesture.fader?.close();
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
    if (owner === 'slider' && trackId === adapter.trackId) {
      refreshPending = true;
      return;
    }
    refreshPending = false;
    cancel();
    if (trackId !== adapter.trackId) {
      choice = undefined;
      selected.clear();
      main.scrollTo(0, 0);
      status.textContent = '';
    }
    trackId = adapter.trackId;
    const map = adapter.engine.activeMap;
    track.textContent = trackId ? adapter.trackName ?? '' : 'No focused track';
    updatePicker();
    remap.update(map, trackId ? engine.pendingMap : undefined, trackId ? engine.pendingPlan?.unmatched : []);
    updateLock();
    track.title = track.textContent + ' — Click to switch scope to the whole track';
    const notes = trackId ? adapter.engine.getRenderedNotes() : [];
    pitches = engine.sourceMapConfirmed ? [] : notes.map(n => n.pitch);
    updateSource();
    const rows = trackId ? visibleRows(map, notes, input('unmapped').checked, input('unused').checked) : [];
    const indices = new Map(rows.map(({ pitch }, i) => [pitch, i]));
    updateLabels(trackId, rows);
    const offsets = adapter.clipOffsets;
    hits = [];
    end = 0;
    const visible = new Set<string>();
    for (const { id, pitch, clipId, startBeats, velocity } of notes) {
      const row = indices.get(pitch);
      const beat = offsets.get(clipId)! + startBeats;
      end = Math.max(end, beat);
      if (row === undefined) continue;
      hits.push({ id, clipId, row, beat, start: startBeats, velocity });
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

  labels.addEventListener('keydown', event => {
    if (!(event.target instanceof HTMLButtonElement) || event.isComposing) return;
    if (event.key !== ' ' && event.key !== 'Enter') return;
    event.stopPropagation();
    if (!event.target.matches('.speaker')) return;
    event.preventDefault();
    if (!held && !event.repeat) void audition(event.target, -1).catch(report);
  }, options);
  labels.addEventListener('keyup', event => {
    if (event.key !== ' ' && event.key !== 'Enter') return;
    event.stopPropagation();
    if (held?.pointer === -1) release();
  }, options);
  labels.addEventListener('focusout', () => {
    if (held?.pointer === -1) release();
  }, options);
  labels.addEventListener('pointerdown', event => {
    const speaker = event.target instanceof Element && event.target.closest<HTMLButtonElement>('.speaker');
    if (!speaker || event.button !== 0 || held) return;
    event.stopPropagation();
    speaker.setPointerCapture(event.pointerId);
    void audition(speaker, event.pointerId).catch(report);
  }, options);

  function point(event: PointerEvent) {
    const rect = canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left + main.scrollLeft, y: event.clientY - rect.top + main.scrollTop };
  }

  canvas.addEventListener('pointerdown', event => {
    if (event.button !== 0 || !lock.begin('grid')) return;
    const origin = point(event);
    const row = yRow(origin.y);
    const anchor = hits.find(hit => hit.row === row && hitDiamond(origin, center(hit)));
    if (anchor && event.shiftKey && selected.delete(anchor.id)) {
      lock.end();
      updateBar();
      return redraw();
    }
    if (!event.shiftKey && (!anchor || !selected.has(anchor.id))) selected.clear();
    if (anchor) selected.add(anchor.id);
    velocityLane.readout();
    let earliest = Infinity;
    for (const hit of hits) if (selected.has(hit.id)) earliest = Math.min(earliest, hit.start);
    canvas.setPointerCapture(event.pointerId);
    gesture = { pointer: event.pointerId, origin, anchor, earliest, before: new Set(selected), delta: 0 };
    if (anchor && !event.shiftKey) {
      const x = event.clientX, y = event.clientY;
      const timer = window.setTimeout(() => {
        if (!gesture?.press) return;
        gesture.press = undefined;
        gesture.delta = 0;
        const targets = selected.size > 1 ? hits.filter(hit => selected.has(hit.id)) : [anchor];
        gesture.fader = openVelocityFader(anchor, targets, y);
        draw();
      }, 220);
      gesture.press = { timer, x, y };
    }
    redraw();
  }, options);

  function previewFader(fader: ReturnType<typeof openVelocityFader>, clientY: number) {
    const { updates, changed } = fader.move(clientY);
    previewVelocities = new Map(updates.map(note => [note.id, note.velocity]));
    velocityLane.readout();
    redraw();
    return changed ? updates : null;
  }

  function move(event: PointerEvent) {
    if (gesture?.pointer !== event.pointerId) return;
    const { press, fader } = gesture;
    if (fader) {
      previewFader(fader, event.clientY);
      return;
    }
    if (press && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 4) {
      clearTimeout(press.timer);
      gesture.press = undefined;
    }
    const p = point(event);
    const { anchor, origin, earliest, before } = gesture;
    if (anchor) {
      const dx = p.x - origin.x;
      const delta = dx / zoom;
      const target = Math.max(0, anchor.beat + delta);
      const grid = input('snap').checked ? lines(target - 2, target + 2) : [];
      gesture.delta = Math.abs(dx) < 3 ? 0 : dragDelta(anchor.beat, delta, earliest, grid);
    } else {
      const box = gesture.box = marquee(origin, p);
      for (const hit of hits) {
        if (before.has(hit.id) || box.contains(center(hit))) selected.add(hit.id);
        else selected.delete(hit.id);
      }
      velocityLane.readout();
    }
    redraw();
  }

  canvas.addEventListener('pointermove', move, options);
  canvas.addEventListener('pointerup', event => {
    if (gesture?.pointer !== event.pointerId) return;
    if (gesture.fader) {
      const updates = previewFader(gesture.fader, event.clientY);
      if (!updates) previewVelocities = undefined;
      finishGridGesture();
      if (updates) void lock.commit(() => adapter.engine.setVelocities(updates)).then(velocityLane.readout);
      return;
    }
    move(event);
    const { delta, anchor } = gesture;
    if (!delta && anchor && !event.shiftKey) {
      selected.clear();
      selected.add(anchor.id);
    }
    finishGridGesture();
    if (delta) lock.commit(() => adapter.engine.moveNotes([...selected], delta));
  }, options);

  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
    labels.addEventListener(type, event => {
      if (held?.pointer === event.pointerId) release();
    }, options);
    if (type !== 'pointerup') canvas.addEventListener(type, event => {
      if (gesture?.pointer === event.pointerId) cancel();
    }, options);
  }
  window.addEventListener('resize', resize, options);
  window.addEventListener('blur', cancel, options);
  document.addEventListener('visibilitychange', zoomSlider.cancel, options);
  document.addEventListener('visibilitychange', cancel, options);
  main.addEventListener('scroll', draw, options);
  followButton.addEventListener('click', () => {
    follow = !follow;
    followButton.setAttribute('aria-pressed', String(follow));
    try { localStorage.setItem(followKey, String(follow)); } catch {}
  }, options);
  colors.addEventListener('change', () => {
    try { localStorage.setItem(colorsKey, String(colors.checked)); } catch {}
    draw();
  }, options);
  for (const field of [division, modifier]) field.addEventListener('change', redraw, options);
  for (const id of ['unmapped', 'unused']) input(id).addEventListener('change', refresh, options);
  const observer = new ResizeObserver(resize);
  observer.observe(main);
  const unsubscribe = adapter.subscribeView(refresh, report);
  const stopTransport = adapter.onTransportChange(transportChanged);
  status.textContent = '';
  refresh();
  void catalog();
  return () => {
    source.hidden = true;
    tools.remove();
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
