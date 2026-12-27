export type Velocity = { id: string; velocity: number };

export const stemTop = (velocity: number, height: number) =>
  Math.round((127 - velocity) * (height - 4) / 126);

export const velocityDelta = (rise: number, height: number) =>
  Math.round(rise * 126 / (height - 4));

export function shiftedVelocity(velocity: number, delta: number) {
  return Math.max(1, Math.min(127, velocity + delta));
}
