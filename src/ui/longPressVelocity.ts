import type { Velocity } from './velocityMath';

export const longPressDelay = 220;
const moveLimit = 4;

type Fader = {
  move(clientY: number): { updates: Velocity[]; changed: boolean };
  close(): void;
};

export type LongPress<F extends Fader = Fader> = {
  press?: { timer: ReturnType<typeof setTimeout>; x: number; y: number };
  fader?: F;
  delta: number;
};

/** Defer toggling a selected hit until release so Shift can also lock a group drag. */
export function selectOnPointerDown(selected: Set<string>, anchorId: string | undefined, shift: boolean) {
  const toggle = !!anchorId && shift && selected.has(anchorId);
  if (!shift && (!anchorId || !selected.has(anchorId))) selected.clear();
  if (anchorId) selected.add(anchorId);
  return toggle;
}

export function armLongPress<F extends Fader>(
  state: LongPress<F>,
  anchor: Velocity,
  hits: readonly Velocity[],
  selected: ReadonlySet<string>,
  x: number,
  y: number,
  open: (anchor: Velocity, targets: Velocity[], originY: number) => F,
  onOpen: () => void,
) {
  const timer = setTimeout(() => {
    if (!state.press) return;
    state.press = undefined;
    state.delta = 0;
    const targets = selected.size > 1 ? hits.filter(hit => selected.has(hit.id)) : [anchor];
    state.fader = open(anchor, targets, y);
    onOpen();
  }, longPressDelay);
  state.press = { timer, x, y };
}

/** Returns the open fader while it owns the pointer, so the note is not dragged. */
export function moveLongPress<F extends Fader>(state: LongPress<F>, clientX: number, clientY: number) {
  if (state.fader) return state.fader;
  if (state.press && Math.hypot(clientX - state.press.x, clientY - state.press.y) > moveLimit) {
    clearTimeout(state.press.timer);
    state.press = undefined;
  }
  return undefined;
}

/** Returns the updates to save, or null when the preview matches the original velocities. */
export function velocitiesToSave({ updates, changed }: { updates: Velocity[]; changed: boolean }) {
  return changed ? updates : null;
}

/** A plain click on a note without a drag reduces the selection to that note. */
export function selectOnClick(selected: Set<string>, anchorId: string | undefined, shift: boolean,
                              moved: boolean, toggle = false) {
  if (!anchorId || moved) return;
  if (toggle) selected.delete(anchorId);
  else if (!shift) {
    selected.clear();
    selected.add(anchorId);
  }
}

export function endLongPress(state: LongPress) {
  clearTimeout(state.press?.timer);
  state.press = undefined;
  state.fader?.close();
  state.fader = undefined;
}

/** Escape cancels only an open fader; the caller then drops the preview. */
export function escapeFader(state: LongPress | undefined) {
  if (!state?.fader) return false;
  endLongPress(state);
  return true;
}
