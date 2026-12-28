import type { LunaAdapter } from '../luna/lunaAdapter';

export function mountRuler(main: HTMLElement, grid: HTMLCanvasElement, lane: HTMLElement,
                           adapter: LunaAdapter, toBeat: (pixel: number) => number,
                           pixel: (beat: number) => number, report: (error: unknown) => void, signal: AbortSignal) {
  const row = document.createElement('div');
  row.id = 'ruler';
  row.innerHTML = `<button title="Play From Stop Location On/Off">Play From Stop</button>
    <canvas aria-label="Bars and beats" title="Click or drag to move the playhead"></canvas>
    <div id="playhead" hidden></div>`;
  main.before(row);
  const toggle = row.querySelector('button')!;
  const canvas = row.querySelector('canvas')!;
  const ctx = canvas.getContext('2d')!;
  const head = row.querySelector<HTMLElement>('#playhead')!;
  let pointer: number | undefined;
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
    const enabled = adapter.playFromStopLocation;
    toggle.disabled = !adapter.hasPlayFromStopLocation;
    toggle.setAttribute('aria-pressed', String(enabled === true));
  }

  toggle.addEventListener('click', () => {
    void adapter.setPlayFromStopLocation(!adapter.playFromStopLocation).catch(report).finally(updateToggle);
  }, { signal });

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
      if (pointer === undefined && pending === undefined) {
        preview = undefined;
        position();
      }
    }
  }

  function seek(event: PointerEvent) {
    const offset = event.clientX - canvas.getBoundingClientRect().left;
    pending = preview = Math.max(0, toBeat(main.scrollLeft + offset));
    position();
  }

  canvas.addEventListener('pointerdown', event => {
    if (event.button !== 0 || pointer !== undefined) return;
    pointer = event.pointerId;
    canvas.setPointerCapture(pointer);
    seek(event);
  }, { signal });
  canvas.addEventListener('pointermove', event => {
    if (pointer !== event.pointerId) return;
    seek(event);
    if (!frame && !sending) frame = requestAnimationFrame(flush);
  }, { signal });
  canvas.addEventListener('pointerup', event => {
    if (pointer !== event.pointerId) return;
    seek(event);
    pointer = undefined;
    cancelAnimationFrame(frame);
    void flush();
  }, { signal });

  function cancel() {
    if (pointer === undefined) return;
    if (canvas.hasPointerCapture(pointer)) canvas.releasePointerCapture(pointer);
    pointer = pending = preview = undefined;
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

  function draw(viewWidth: number, beats: number[], bars: number[]) {
    width = viewWidth;
    const scale = devicePixelRatio, height = canvas.clientHeight;
    const rect = row.getBoundingClientRect();
    toggle.style.flexBasis = grid.getBoundingClientRect().left - rect.left + 'px';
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
    const loop = adapter.loopRange;
    if (loop.stopBeats > loop.startBeats) {
      const from = pixel(loop.startBeats), to = pixel(loop.stopBeats);
      ctx.fillStyle = loop.active ? '#FFBB00' : '#897D5C';
      ctx.fillRect(from, 0, to - from, loop.active ? 4 : 2);
      ctx.fillRect(from, 0, 2, 7);
      ctx.fillRect(to, 0, 2, 7);
    }
  }

  updateToggle();
  return { row, draw, position, updateToggle };
}
