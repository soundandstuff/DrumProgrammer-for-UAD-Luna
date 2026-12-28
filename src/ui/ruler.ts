import type { LunaAdapter } from '../luna/lunaAdapter';
import { loopBeat, resizeLoop, type LoopRange, type LoopSnap } from './gridMath';

type Drag = { kind: 'seek' }
  | { kind: 'draw'; anchor: number; snap?: LoopSnap }
  | { kind: 'start' | 'stop'; loop: LoopRange; snap?: LoopSnap };

export function mountRuler(main: HTMLElement, grid: HTMLCanvasElement, lane: HTMLElement,
                           adapter: LunaAdapter, toBeat: (pixel: number) => number,
                           pixel: (beat: number) => number, getSnap: () => LoopSnap | undefined,
                           onLoopPreview: () => void,
                           report: (error: unknown) => void, signal: AbortSignal) {
  const row = document.createElement('div');
  row.id = 'ruler';
  row.innerHTML = `<div class="controls">
      <button title="Play From Stop Location On/Off">Play From Stop</button>
      <button title="Toggle session looping">Loop</button>
    </div>
    <canvas aria-label="Bars and beats" title="Drag the top strip or Shift-drag to set a loop. Drag below to seek."></canvas>
    <div id="playhead" hidden></div>`;
  main.before(row);
  const controls = row.querySelector<HTMLElement>('.controls')!;
  const [toggle, loopToggle] = controls.querySelectorAll('button');
  const canvas = row.querySelector('canvas')!;
  const ctx = canvas.getContext('2d')!;
  const head = row.querySelector<HTMLElement>('#playhead')!;
  let drag: (Drag & { pointer: number; origin: number }) | undefined;
  let loopPreview: LoopRange | undefined;
  let preview: number | undefined;
  let pending: number | undefined;
  let sending = false;
  let frame = 0;
  let width = 0;

  function position() {
    const left = pixel(preview ?? adapter.playheadBeats);
    head.hidden = left < 0 || left >= width;
    head.style.transform = `translateX(${left}px)`;
  }

  function updateToggle() {
    loopToggle.setAttribute('aria-pressed', String(adapter.loopRange.active));
    const enabled = adapter.playFromStopLocation;
    toggle.disabled = !adapter.hasPlayFromStopLocation;
    toggle.setAttribute('aria-pressed', String(enabled === true));
  }

  toggle.addEventListener('click', () => {
    void adapter.setPlayFromStopLocation(!adapter.playFromStopLocation).catch(report).finally(updateToggle);
  }, { signal });

  function toggleLoop() {
    void adapter.setLooping(!adapter.loopRange.active).catch(report).finally(updateToggle);
  }
  loopToggle.addEventListener('click', toggleLoop, { signal });

  // Keep only the latest request while LUNA confirms the previous play start.
  async function flush() {
    frame = 0;
    if (sending || pending === undefined || signal.aborted) return;
    sending = true;
    const target = pending;
    pending = undefined;
    try {
      await adapter.seekPlayhead(target);
    } catch (error) {
      report(error);
    } finally {
      sending = false;
      if (!signal.aborted && pending !== undefined && !frame) frame = requestAnimationFrame(flush);
      if (drag?.kind !== 'seek' && pending === undefined) {
        preview = undefined;
        position();
      }
    }
  }

  function hitTest(event: MouseEvent) {
    const rect = canvas.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const strip = event.clientY - rect.top <= 11;
    const loop = adapter.loopRange;
    const start = pixel(loop.startBeats), stop = pixel(loop.stopBeats);
    const valid = loop.stopBeats > loop.startBeats;
    const left = Math.abs(x - start), right = Math.abs(x - stop);
    const kind: Drag['kind'] = event.shiftKey ? 'draw'
      : valid && Math.min(left, right) <= 6 ? (left <= right ? 'start' : 'stop')
      : strip ? 'draw' : 'seek';
    return { kind, inside: valid && strip && x >= start && x <= stop };
  }

  function pointerBeat(event: PointerEvent) {
    const offset = event.clientX - canvas.getBoundingClientRect().left;
    return Math.max(0, toBeat(main.scrollLeft + offset));
  }

  function seek(event: PointerEvent) {
    pending = preview = pointerBeat(event);
    position();
  }

  function draggedLoop(event: PointerEvent) {
    if (!drag || drag.kind === 'seek' || Math.abs(event.clientX - drag.origin) < 4) return;
    const beat = pointerBeat(event);
    if (drag.kind !== 'draw') return resizeLoop(drag.loop, drag.kind, beat, drag.snap);
    const current = loopBeat(beat, drag.snap);
    if (current === drag.anchor) return;
    return { active: true, startBeats: Math.min(drag.anchor, current), stopBeats: Math.max(drag.anchor, current) };
  }

  function previewLoop(range?: LoopRange) {
    if (loopPreview === range) return;
    loopPreview = range;
    onLoopPreview();
  }

  async function commitLoop(loop: LoopRange, enable: boolean) {
    previewLoop(loop);
    try {
      await adapter.setLoop(loop.startBeats, loop.stopBeats);
      if (enable && !adapter.loopRange.active) await adapter.setLooping(true);
    } finally {
      // Keep the preview until confirmation, unless a newer gesture has replaced it.
      if (!signal.aborted && loopPreview === loop) previewLoop();
    }
  }

  canvas.addEventListener('dblclick', event => {
    if (hitTest(event).inside) toggleLoop();
  }, { signal });
  canvas.addEventListener('pointerdown', event => {
    if (event.button !== 0 || drag) return;
    const { kind } = hitTest(event);
    const base = { pointer: event.pointerId, origin: event.clientX };
    canvas.setPointerCapture(event.pointerId);
    if (kind === 'seek') {
      drag = { ...base, kind };
      seek(event);
    } else {
      const snap = getSnap();
      drag = kind === 'draw'
        ? { ...base, kind, snap, anchor: loopBeat(pointerBeat(event), snap) }
        : { ...base, kind, snap, loop: adapter.loopRange };
    }
  }, { signal });
  canvas.addEventListener('pointermove', event => {
    if (!drag) {
      const { kind } = hitTest(event);
      canvas.style.cursor = kind === 'seek' ? 'pointer' : kind === 'draw' ? 'crosshair' : 'ew-resize';
      return;
    }
    if (drag.pointer !== event.pointerId) return;
    if (drag.kind !== 'seek') return previewLoop(draggedLoop(event));
    seek(event);
    if (!frame && !sending) frame = requestAnimationFrame(flush);
  }, { signal });
  canvas.addEventListener('pointerup', event => {
    if (drag?.pointer !== event.pointerId) return;
    const { kind } = drag;
    const loop = draggedLoop(event);
    drag = undefined;
    if (kind === 'seek') {
      seek(event);
      cancelAnimationFrame(frame);
      void flush();
    } else if (loop) {
      void commitLoop(loop, kind === 'draw').catch(report);
    } else {
      previewLoop();
    }
  }, { signal });

  function cancel() {
    if (!drag) return;
    const { pointer } = drag;
    drag = undefined;
    if (canvas.hasPointerCapture(pointer)) canvas.releasePointerCapture(pointer);
    previewLoop();
    pending = preview = undefined;
    cancelAnimationFrame(frame);
    frame = 0;
    position();
  }
  canvas.addEventListener('lostpointercapture', cancel, { signal });
  canvas.addEventListener('pointercancel', cancel, { signal });
  window.addEventListener('blur', cancel, { signal });
  signal.addEventListener('abort', () => {
    cancelAnimationFrame(frame);
    row.remove();
  }, { once: true });

  function draw(viewWidth: number, beats: number[], bars: number[], loop: LoopRange) {
    width = viewWidth;
    const scale = devicePixelRatio, height = canvas.clientHeight;
    const rect = row.getBoundingClientRect();
    controls.style.flexBasis = grid.getBoundingClientRect().left - rect.left + 'px';
    canvas.style.width = width + 'px';
    head.style.height = lane.getBoundingClientRect().bottom - rect.top + 'px';
    position();
    const w = Math.round(width * scale), h = Math.round(height * scale);
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = '#77828A';
    for (const beat of beats) ctx.fillRect(pixel(beat), height - 5, 1, 5);
    ctx.fillStyle = '#D4DCE2';
    ctx.font = 'bold 11px Helvetica, Arial, sans-serif';
    let nextLabel = -Infinity;
    for (const bar of bars) {
      const x = pixel(bar);
      ctx.fillRect(x, 7, 1, height - 7);
      if (x < nextLabel) continue;
      const label = String(adapter.barNumber(bar));
      ctx.fillText(label, x + 4, 18);
      nextLabel = x + ctx.measureText(label).width + 9;
    }
    if (loop.stopBeats > loop.startBeats) {
      const from = pixel(loop.startBeats), to = pixel(loop.stopBeats);
      ctx.fillStyle = loop.active ? '#FFBB00' : '#897D5C';
      ctx.fillRect(from, 0, to - from, loop.active ? 4 : 2);
      ctx.fillRect(from, 0, 2, 7);
      ctx.fillRect(to, 0, 2, 7);
    }
  }

  updateToggle();
  return {
    row, draw, position, updateToggle,
    get loopPreview() { return loopPreview; },
    isDragging: () => !!drag || preview !== undefined,
  };
}
