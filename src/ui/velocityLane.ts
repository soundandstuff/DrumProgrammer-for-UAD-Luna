import { selectedVelocity, velocityColor, shiftedVelocity, stemTop, velocityDelta, type Velocity } from './velocityMath';
import type { EditLock } from './drumGrid';

type Stem = Velocity & { x: number; active: boolean };

export function mountVelocityLane(main: HTMLElement, grid: HTMLCanvasElement, lock: EditLock,
                                  selected: () => Velocity[], save: (updates: Velocity[]) => Promise<void>, signal: AbortSignal,
                                  onPreview?: (velocities: Map<string, number> | null) => void) {
  const lane = document.createElement('div');
  lane.id = 'velocity';
  lane.innerHTML = '<span>Velocity<br><output aria-live="off"></output></span><canvas aria-label="Note velocities"></canvas>';
  main.after(lane);
  const canvas = lane.querySelector('canvas')!;
  const ctx = canvas.getContext('2d')!;
  const label = lane.querySelector('span')!;
  let stems: Stem[] = [];
  let hasSelection = false;
  let drag: { pointer: number; origin: number; targets: Map<string, number>; delta: number } | undefined;

  const output = lane.querySelector('output')!;
  function readout() {
    const preview = drag;
    const values = preview ? Array.from(preview.targets.values(), v => shiftedVelocity(v, preview.delta))
      : selected().map(hit => hit.velocity);
    output.textContent = selectedVelocity(values);
  }

  function paint() {
    const height = canvas.clientHeight, scale = window.devicePixelRatio;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const unit = Math.max(1, Math.round(scale));
    // Draw selected caps last so stems sharing a beat cannot cover them.
    const caps = [];
    for (const { id, velocity, x, active } of stems) {
      const base = drag?.targets.get(id);
      const value = drag && base !== undefined ? shiftedVelocity(base, drag.delta) : velocity;
      const left = Math.round(x * scale), top = Math.round(stemTop(value, height) * scale);
      const color = velocityColor(value);
      const half = active ? 2 * unit : unit;
      ctx.globalAlpha = hasSelection && !active ? 0.5 : 1;
      ctx.fillStyle = color;
      ctx.fillRect(left - half, top, half * 2, canvas.height - top);
      if (active) caps.push({ left, top, color });
      else ctx.fillRect(left - unit * 3, top, unit * 6, unit * 3);
    }
    ctx.globalAlpha = 1;
    for (const { left, top, color } of caps) {
      const capY = Math.max(0, Math.min(top - unit, canvas.height - unit * 6));
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(left - unit * 6, capY, unit * 12, unit * 6);
      ctx.fillStyle = color;
      ctx.fillRect(left - unit * 4, capY + unit * 2, unit * 8, unit * 2);
    }
  }

  function draw(width: number, visible: Stem[], selection: boolean) {
    hasSelection = selection;
    label.style.flexBasis = grid.getBoundingClientRect().left - lane.getBoundingClientRect().left + 'px';
    canvas.style.width = width + 'px';
    const w = Math.round(width * devicePixelRatio), h = Math.round(canvas.clientHeight * devicePixelRatio);
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    stems = visible.sort((a, b) => Number(a.active) - Number(b.active));
    paint();
  }

  canvas.addEventListener('pointerdown', event => {
    if (event.button !== 0 || !lock.begin('velocity')) return;
    const rect = canvas.getBoundingClientRect();
    const x = event.clientX - rect.left, y = event.clientY - rect.top;
    // Selected stems win overlaps, then choose the closest cap.
    let anchor: Stem | undefined, best = Infinity;
    for (const stem of stems) {
      const dx = Math.abs(stem.x - x), dy = y - stemTop(stem.velocity, rect.height);
      const distance = dx * 4 + Math.abs(dy);
      if (dx > 6 || dy < -3 || (anchor?.active && !stem.active)) continue;
      if ((stem.active && !anchor?.active) || distance <= best) {
        anchor = stem;
        best = distance;
      }
    }
    if (!anchor) return lock.end();
    canvas.setPointerCapture(event.pointerId);
    const targets = new Map((anchor.active ? selected() : [anchor]).map(note => [note.id, note.velocity]));
    drag = { pointer: event.pointerId, origin: event.clientY, targets, delta: 0 };
    readout();
  }, { signal });

  function finish() {
    if (!drag) return;
    const { pointer } = drag;
    drag = undefined;
    if (canvas.hasPointerCapture(pointer)) canvas.releasePointerCapture(pointer);
    lock.end();
  }

  function cancel() {
    if (!drag) return;
    finish();
    onPreview?.(null);
    readout();
    paint();
  }

  canvas.addEventListener('pointermove', event => {
    if (drag?.pointer !== event.pointerId) return;
    drag.delta = velocityDelta(drag.origin - event.clientY, canvas.clientHeight);
    const { targets, delta } = drag;
    if (onPreview) onPreview(new Map(Array.from(targets, ([id, base]) => [id, shiftedVelocity(base, delta)])));
    else paint();
    readout();
  }, { signal });
  canvas.addEventListener('pointerup', event => {
    if (drag?.pointer !== event.pointerId) return;
    const delta = velocityDelta(drag.origin - event.clientY, canvas.clientHeight);
    const { targets } = drag;
    const updates = Array.from(targets, ([id, value]) => ({ id, velocity: shiftedVelocity(value, delta) }));
    const changed = updates.some(update => targets.get(update.id) !== update.velocity);
    if (!changed) return cancel();
    drag.delta = delta;
    if (onPreview) onPreview(new Map(updates.map(u => [u.id, u.velocity])));
    else paint();
    readout();
    finish();
    void lock.commit(() => save(updates)).then(readout);
  }, { signal });
  for (const type of ['pointercancel', 'lostpointercapture'] as const) {
    canvas.addEventListener(type, event => {
      if (drag?.pointer === event.pointerId) cancel();
    }, { signal });
  }
  return { lane, draw, readout, cancel, dispose: () => lane.remove() };
}
