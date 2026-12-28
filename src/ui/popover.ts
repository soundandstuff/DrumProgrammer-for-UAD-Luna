export function mountPopover(root: HTMLElement, signal: AbortSignal, onClose?: () => void) {
  const trigger = root.querySelector('button')!;
  const panel = root.querySelector<HTMLElement>('.popover')!;
  const options = { signal };

  function close() {
    if (panel.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
    trigger.blur();
    trigger.setAttribute('aria-expanded', 'false');
    panel.hidden = true;
    onClose?.();
  }

  function position() {
    if (panel.hidden) return;
    const { left, bottom } = trigger.getBoundingClientRect();
    panel.style.left = Math.max(4, Math.min(left, innerWidth - panel.offsetWidth - 4)) + 'px';
    panel.style.top = Math.max(4, Math.min(bottom + 3, innerHeight - panel.offsetHeight - 4)) + 'px';
  }

  function open() {
    trigger.blur();
    trigger.setAttribute('aria-expanded', 'true');
    panel.hidden = false;
    position();
  }

  close();
  trigger.addEventListener('click', () => panel.hidden ? open() : close(), options);
  panel.addEventListener('click', event => {
    const target = event.target;
    if (target instanceof HTMLElement && target.matches('button, input[type=checkbox]')) target.blur();
  }, options);
  function outside(event: Event) {
    if (!panel.hidden && !root.contains(event.target as Node)) close();
  }
  document.addEventListener('pointerdown', outside, { signal, capture: true });
  document.addEventListener('click', outside, { signal, capture: true });
  document.addEventListener('focusin', outside, options);
  document.addEventListener('keydown', event => {
    if (panel.hidden || event.key !== 'Escape' || event.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    close();
  }, options);
  root.addEventListener('keydown', event => {
    const field = event.target;
    if (field instanceof HTMLButtonElement || field instanceof HTMLInputElement && field.type === 'checkbox') {
      // Let Space reach transport even after tabbing through the menu.
      if (event.key === ' ') field.blur();
      if (event.key === 'Enter' && field instanceof HTMLInputElement && !event.isComposing) field.click();
      return;
    }
    if (!(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement)) return;
    if (event.key === 'Escape' && !event.isComposing) return;
    event.stopPropagation();
    if (event.isComposing || event.key !== 'Enter') return;
    if (field instanceof HTMLTextAreaElement && !event.metaKey && !event.ctrlKey) return;
    event.preventDefault();
    field.blur();
  }, options);
  const observer = new ResizeObserver(position);
  observer.observe(panel);
  window.addEventListener('resize', position, options);
  signal.addEventListener('abort', () => { observer.disconnect(); close(); });
  return { trigger, panel, open, close };
}
