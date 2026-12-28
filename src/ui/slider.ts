import type { EditLock } from './drumGrid';

type SliderOptions = {
  label: string;
  min: number;
  max: number;
  center?: number;
  snapRadius?: number;
  value: number;
  output?: HTMLOutputElement;
  format?: (value: number) => string;
  preview?: (value: number) => void;
  onDragStart?: () => void;
  onDisabledReset?: () => void;
  onCancel?: () => void;
  onPreviewEnd?: () => void;
  lock?: EditLock;
  save?: (value: number) => void;
};

export function bindSlider(root: HTMLElement, signal: AbortSignal, config: SliderOptions) {
  const { min, max, center, snapRadius = 1, lock, format = String } = config;
  const tick = center === undefined ? '' : '<div class="center-tick"></div>';
  root.innerHTML = `<div class="track">${tick}<div class="fill"></div><div class="thumb"></div></div>`;
  const percent = (v: number) => (v - min) * 100 / (max - min);
  if (center !== undefined) {
    root.classList.add('bipolar');
    root.style.setProperty('--center', percent(center) + '%');
  }
  root.setAttribute('role', 'slider');
  root.setAttribute('aria-label', config.label);
  root.setAttribute('aria-valuemin', String(min));
  root.setAttribute('aria-valuemax', String(max));
  let value = Math.max(min, Math.min(max, Math.round(config.value)));
  let disabled = false;
  let drag: { pointer: number; before: number; listeners: AbortController } | undefined;

  function render() {
    root.style.setProperty('--position', percent(value) + '%');
    if (center !== undefined) {
      root.style.setProperty('--fill-left', percent(Math.min(value, center)) + '%');
      root.style.setProperty('--fill-width', Math.abs(value - center) * 100 / (max - min) + '%');
    }
    root.setAttribute('aria-valuenow', String(value));
    const text = format(value);
    root.setAttribute('aria-valuetext', text);
    if (config.output) config.output.textContent = text;
  }

  function setValue(next: number) {
    next = Math.max(min, Math.min(max, next));
    if (value === next) return false;
    value = next;
    render();
    return true;
  }

  function update(next: number) {
    if (setValue(Math.round(next))) config.preview?.(value);
  }

  function finish(cancelled = false) {
    if (!drag) return;
    const { pointer, before, listeners } = drag;
    drag = undefined;
    listeners.abort();
    if (root.hasPointerCapture(pointer)) root.releasePointerCapture(pointer);
    if (cancelled) {
      if (setValue(before)) config.preview?.(value);
      config.onCancel?.();
    }
    if (cancelled || value === before) config.onPreviewEnd?.();
    lock?.end();
    if (!cancelled && value !== before) config.save?.(value);
  }

  function cancel() { finish(true); }

  function setDisabled(state: boolean) {
    disabled = state;
    if (disabled) cancel();
    root.tabIndex = disabled ? -1 : 0;
    root.setAttribute('aria-disabled', String(disabled));
  }

  function move(event: PointerEvent) {
    if (event.pointerId !== drag?.pointer) return;
    const { left, width } = root.getBoundingClientRect();
    if (!width) return;
    const raw = min + (event.clientX - left) / width * (max - min);
    update(center !== undefined && Math.abs(raw - center) <= snapRadius ? center : raw);
  }

  root.addEventListener('pointerdown', event => {
    if (disabled || drag || event.button !== 0 || (lock && !lock.begin('slider'))) return;
    event.preventDefault();
    root.focus({ preventScroll: true });
    const listeners = new AbortController();
    drag = { pointer: event.pointerId, before: value, listeners };
    const options = { capture: true, signal: listeners.signal };
    window.addEventListener('pointermove', move, options);
    window.addEventListener('pointerup', e => {
      if (e.pointerId === drag?.pointer) finish();
    }, options);
    window.addEventListener('mouseup', e => { if (e.button === 0) finish(); }, options);
    window.addEventListener('pointercancel', e => {
      if (e.pointerId === drag?.pointer) cancel();
    }, options);
    window.addEventListener('blur', e => { if (e.target === window) cancel(); }, options);
    if (root.isConnected) root.setPointerCapture(event.pointerId);
    config.onDragStart?.();
    move(event);
  }, { signal });

  function reset() {
    if (center === undefined || drag || disabled) return;
    update(center);
    config.onPreviewEnd?.();
    config.save?.(center);
  }

  if (center !== undefined) root.addEventListener('dblclick', () => {
    if (drag) return;
    if (disabled) config.onDisabledReset?.();
    else if (value !== center) reset();
  }, { signal });

  root.addEventListener('keydown', event => {
    if (disabled || drag) return;
    const page = Math.max(1, Math.round((max - min) / 10));
    const keys: Record<string, number> = {
      ArrowLeft: value - 1, ArrowDown: value - 1, ArrowRight: value + 1, ArrowUp: value + 1,
      PageDown: value - page, PageUp: value + page, Home: min, End: max,
    };
    if (!Object.hasOwn(keys, event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    const before = value;
    update(keys[event.key]);
    if (value === before) config.onPreviewEnd?.();
    else config.save?.(value);
  }, { signal });
  signal.addEventListener('abort', cancel, { once: true });
  render();
  setDisabled(false);
  return { cancel, setDisabled, reset, setValue };
}
