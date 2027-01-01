export const rowHeight = 26;
export const radius = 8;
export const rowY = (row: number) => (row + 0.5) * rowHeight;
export const yRow = (y: number) => Math.floor(y / rowHeight);
export const beatX = (beat: number, zoom: number) => radius + beat * zoom;
export const xBeat = (x: number, zoom: number) => (x - radius) / zoom;
export const minChipWidth = 16;

/** Nudges each chip at a sorted pixel to start at least minChipWidth after the previous one. */
export function chipLefts(pixels: number[]) {
  let previous = -Infinity;
  return pixels.map(pixel => previous = Math.max(pixel, previous + minChipWidth));
}

export function zoomScrollLeft(scrollLeft: number, viewportWidth: number, oldZoom: number, newZoom: number, pinStart = true) {
  if ((pinStart && scrollLeft <= 0) || viewportWidth <= 0) return 0;
  return zoomScrollLeftAt(scrollLeft, viewportWidth / 2, oldZoom, newZoom);
}

export function zoomScrollLeftAt(scrollLeft: number, cursorOffsetX: number, oldZoom: number, newZoom: number) {
  const anchorBeat = xBeat(scrollLeft + cursorOffsetX, oldZoom);
  return Math.max(0, beatX(anchorBeat, newZoom) - cursorOffsetX);
}

export function followScrollLeft(playheadX: number, left: number, width: number, maxLeft: number, playing: boolean) {
  const offset = playheadX - left;
  if (width <= 0 || (offset >= (playing ? 0 : 24) && offset < width - 24)) return null;
  const target = playheadX - width * (playing ? 0.18 : 0.5);
  return Math.min(maxLeft, Math.max(0, target));
}

export type LoopRange = { startBeats: number; stopBeats: number; active: boolean };
export type LoopSnap = { step: number; lines: (start: number, stop: number) => number[] };

function nearestLine(target: number, lines: number[]) {
  return lines.reduce((best, line) =>
    Math.abs(line - target) <= Math.abs(best - target) ? line : best, lines[0] ?? target);
}

export function loopBeat(beat: number, snap?: LoopSnap, min = 0, max = Infinity) {
  const target = Math.max(min, Math.min(max, beat));
  if (!snap) return target;
  const span = Math.max(2, snap.step * 2);
  const lines = snap.lines(target - span, target + span)
    .filter(line => line >= min - 1e-9 && line <= max + 1e-9);
  return nearestLine(target, lines);
}

export function resizeLoop(loop: LoopRange, edge: 'start' | 'stop', beat: number, snap?: LoopSnap) {
  const step = snap?.step ?? 0.25;
  if (edge === 'start') {
    if (loop.stopBeats < step) return undefined;
    return { ...loop, startBeats: loopBeat(beat, snap, 0, loop.stopBeats - step) };
  }
  return { ...loop, stopBeats: loopBeat(beat, snap, loop.startBeats + step) };
}

export type Point = { x: number; y: number };

export function hitDiamond(point: Point, center: Point) {
  return Math.abs(point.x - center.x) + Math.abs(point.y - center.y) <= radius;
}

export function marquee(a: Point, b: Point) {
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
  const right = Math.max(a.x, b.x), bottom = Math.max(a.y, b.y);
  return {
    x, y, width: right - x, height: bottom - y,
    contains: (p: Point) => x <= p.x && p.x <= right && y <= p.y && p.y <= bottom,
  };
}

export type DragAxis = 'horizontal' | 'vertical';

export function dragAxis(dx: number, dy: number, shift: boolean, latched?: DragAxis): DragAxis | undefined {
  if (!shift) return;
  if (latched || Math.hypot(dx, dy) < 4) return latched;
  return Math.abs(dx) >= Math.abs(dy) ? 'horizontal' : 'vertical';
}

export function dragRowOffset(group: readonly { row: number }[], rowCount: number, offset: number) {
  let minRow = Infinity, maxRow = -Infinity;
  for (const { row } of group) {
    minRow = Math.min(minRow, row);
    maxRow = Math.max(maxRow, row);
  }
  return Math.max(-minRow, Math.min(rowCount - 1 - maxRow, offset));
}

// Snap only the grabbed hit in session time. Clip boundaries constrain the whole group.
// Hidden notes before a clip start never force a move, matching TrackEngine.moveNotes.
export function dragDelta(anchor: number, delta: number, earliestStart: number, lines: number[] = []) {
  const target = anchor + delta;
  return Math.max(-Math.max(0, earliestStart), nearestLine(target, lines) - anchor);
}

export function rowPitches(hits: readonly { id: string; row: number; pitch?: number }[], rows: readonly { pitch?: number }[],
                           offset: number, pitch?: number) {
  const pitches = new Map<string, number>();
  for (const hit of hits) {
    const target = pitch ?? (offset === 0 ? hit.pitch : undefined) ?? rows[hit.row + offset]?.pitch;
    if (target == null) return;
    pitches.set(hit.id, target);
  }
  return pitches;
}
