export type Velocity = { id: string; velocity: number };

export const stemTop = (velocity: number, height: number) =>
  Math.round((127 - velocity) * (height - 4) / 126);

export const velocityDelta = (rise: number, height: number) =>
  Math.round(rise * 126 / (height - 4));

export function shiftedVelocity(velocity: number, delta: number) {
  return Math.max(1, Math.min(127, velocity + delta));
}

export function selectedVelocity(values: number[]) {
  let low = 127, high = 1;
  for (const value of values) {
    low = Math.min(low, value);
    high = Math.max(high, value);
  }
  return 'Note Vel: ' + (!values.length ? '—' : low === high ? low : low + '–' + high);
}

// Interpolate once per MIDI value, outside the canvas paint loop.
const stops = [
  [1, 100, 144, 182], [45, 58, 197, 192], [46, 93, 207, 147],
  [95, 255, 187, 0], [96, 255, 163, 30], [118, 252, 109, 39],
  [119, 249, 81, 54], [127, 239, 68, 68],
];
const colors = stops.flatMap(([start, ...rgb], i) => {
  const next = stops[i + 1];
  const length = next ? next[0] - start : 1;
  return Array.from({ length }, (_, step) => '#' + rgb.map((channel, j) => {
    const value = step ? channel + (next[j + 1] - channel) * step / length : channel;
    return Math.round(value).toString(16).padStart(2, '0');
  }).join('').toUpperCase());
});

export const velocityColor = (velocity: number) => colors[velocity - 1];
