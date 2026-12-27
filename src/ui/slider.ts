import type { EditLock } from './drumGrid';

// Zoom is local. Transform sliders also hold the grid lock until release.
export function bindSlider(input: HTMLInputElement, signal: AbortSignal,
  edit?: { lock: EditLock; save: (value: number) => void }) {
  let pointer: number | undefined;
  let previous = input.value;
  const options = { signal };

  function finish(cancel = false) {
    const id = pointer;
    if (id === undefined) return;
    pointer = undefined;
    if (cancel) {
      input.value = previous;
      input.dispatchEvent(new Event('input'));
    }
    // Remember the value before releasing capture or focus. Either can fire change.
    const changed = input.value !== previous;
    previous = input.value;
    if (input.hasPointerCapture(id)) input.releasePointerCapture(id);
    input.blur();
    edit?.lock.end();
    if (changed) edit?.save(Number(previous));
  }

  input.addEventListener('pointerdown', event => {
    if (event.button !== 0 || pointer !== undefined || (edit && !edit.lock.begin('slider')))
      return event.preventDefault();
    previous = input.value;
    pointer = event.pointerId;
    input.setPointerCapture(pointer);
  }, options);
  input.addEventListener('change', () => {
    if (pointer !== undefined) return finish();
    // Ignore a late native change, but keep focus for repeated keyboard edits.
    if (input.value === previous) return;
    previous = input.value;
    edit?.save(input.valueAsNumber);
  }, options);
  for (const type of ['pointerup', 'pointercancel'] as const) {
    window.addEventListener(type, event => {
      if (event.pointerId === pointer) finish(type === 'pointercancel');
    }, { signal, capture: true });
  }
  window.addEventListener('mouseup', () => finish(), { signal, capture: true });
  input.addEventListener('lostpointercapture', event => {
    if (event.pointerId === pointer) finish();
  }, options);
  const cancel = () => finish(true);
  window.addEventListener('blur', cancel, options);
  signal.addEventListener('abort', cancel, { once: true });
  return cancel;
}
