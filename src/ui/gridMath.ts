export const rowHeight = 26;
export const radius = 8;
export const rowY = (row: number) => (row + 0.5) * rowHeight;
export const yRow = (y: number) => Math.floor(y / rowHeight);
export const beatX = (beat: number, zoom: number) => radius + beat * zoom;
export const xBeat = (x: number, zoom: number) => (x - radius) / zoom;

export function zoomScrollLeft(scrollLeft: number, viewportWidth: number, oldZoom: number, newZoom: number, pinStart = true) {
  if ((pinStart && scrollLeft <= 0) || viewportWidth <= 0) return 0;
  return zoomScrollLeftAt(scrollLeft, viewportWidth / 2, oldZoom, newZoom);
}

export function zoomScrollLeftAt(scrollLeft: number, cursorOffsetX: number, oldZoom: number, newZoom: number) {
  const anchorBeat = xBeat(scrollLeft + cursorOffsetX, oldZoom);
  return Math.max(0, beatX(anchorBeat, newZoom) - cursorOffsetX);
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

// Snap only the grabbed hit in session time. Clip boundaries constrain the whole group.
export function dragDelta(anchor: number, delta: number, earliestStart: number, lines: number[] = []) {
  const target = anchor + delta;
  const nearest = lines.reduce((best, line) =>
    Math.abs(line - target) <= Math.abs(best - target) ? line : best, lines[0] ?? target);
  return Math.max(-earliestStart, nearest - anchor);
}
