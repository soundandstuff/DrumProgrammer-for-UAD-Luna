import { selectedVelocity, velocityColor, shiftedVelocity, stemTop, velocityDelta, type Velocity } from './velocityMath';
import type { EditLock } from './drumGrid';

type Stem = Velocity & { x: number; active: boolean };

export function mountVelocityLane(main: HTMLElement, lock: EditLock,
                                  selected: () => Velocity[], save: (updates: Velocity[]) => Promise<void>, signal: AbortSignal) {
  const lane = document.createElement('div');
  lane.id = 'velocity';
  lane.innerHTML = '<span>Velocity<br><output aria-live="off"></output></span><canvas aria-label="Note velocities"></canvas>';
  main.after(lane);
  const canvas = lane.querySelector('canvas')!;
  const ctx = canvas.getContext('2d')!;
  let stems: Stem[] = [];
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
    for (const { id, velocity, x, active } of stems) {
      const value = drag?.targets.has(id) ? shiftedVelocity(velocity, drag.delta) : velocity;
      const left = Math.round(x * scale), top = Math.round(stemTop(value, height) * scale);
      const unit = Math.max(1, Math.round(scale));
      if (active) {
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(left - unit * 5, top - unit, unit * 10, unit * 5);
      }
      ctx.fillStyle = velocityColor(value);
      ctx.fillRect(left - unit, top, unit * 2, canvas.height - top);
      ctx.fillRect(left - unit * 3, top, unit * 6, unit * 3);
    }
  }

  function draw(width: number, visible: Stem[]) {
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
    // Prefer the closest cap when several hits share a beat.
    let anchor: Stem | undefined, best = Infinity;
    for (const stem of stems) {
      const dx = Math.abs(stem.x - x), dy = y - stemTop(stem.velocity, rect.height);
      const distance = dx * 4 + Math.abs(dy);
      if (dx <= 5 && dy >= -3 && distance <= best) {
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
    readout();
    paint();
  }

  canvas.addEventListener('pointermove', event => {
    if (drag?.pointer !== event.pointerId) return;
    drag.delta = velocityDelta(drag.origin - event.clientY, canvas.clientHeight);
    readout();
    paint();
  }, { signal });
  canvas.addEventListener('pointerup', event => {
    if (drag?.pointer !== event.pointerId) return;
    const delta = velocityDelta(drag.origin - event.clientY, canvas.clientHeight);
    const { targets } = drag;
    const updates = Array.from(targets, ([id, value]) => ({ id, velocity: shiftedVelocity(value, delta) }));
    const changed = updates.some(update => targets.get(update.id) !== update.velocity);
    if (!changed) return cancel();
    drag.delta = delta;
    readout();
    paint();
    finish();
    void lock.commit(() => save(updates)).then(readout);
  }, { signal });
  for (const type of ['pointercancel', 'lostpointercapture'] as const) {
    canvas.addEventListener(type, event => {
      if (drag?.pointer === event.pointerId) cancel();
    }, { signal });
  }
  return { draw, readout, cancel, dispose: () => lane.remove() };
}
