import { radius, type Point } from './gridMath';
import { shiftedVelocity, stemTop, velocityColor, velocityDelta, type Velocity } from './velocityMath';

const width = 34;
const maxTrackHeight = 96;
const badgeAndPadding = 30;

type Viewport = Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>;

// The note center is local to the visible canvas. The overlay uses fixed coordinates.
export function faderPlacement(rect: Viewport, note: Point) {
  const gap = radius + 5;
  const trackHeight = Math.max(16, Math.min(maxTrackHeight, Math.floor(rect.height) - badgeAndPadding));
  const height = trackHeight + badgeAndPadding;
  const x = note.x + gap + width <= rect.width ? note.x + gap : note.x - gap - width;
  return {
    left: rect.left + Math.max(0, Math.min(x, rect.width - width)),
    top: rect.top + Math.max(0, Math.min(Math.round(note.y - height / 2), rect.height - height)),
    trackHeight,
  };
}

export function velocityUpdates(targets: Velocity[], delta: number) {
  const updates = targets.map(({ id, velocity }) => ({ id, velocity: shiftedVelocity(velocity, delta) }));
  const changed = updates.some((update, i) => update.velocity !== targets[i].velocity);
  return { updates, changed };
}

export function openVelocityFader(anchor: Velocity, targets: Velocity[], originY: number) {
  const panel = document.createElement('div');
  panel.className = 'inline-velocity';
  panel.style.width = width + 'px';
  panel.innerHTML = '<span></span><div><i></i></div>';
  const badge = panel.querySelector('span')!;
  const track = panel.querySelector('div')!;
  const fill = panel.querySelector('i')!;
  document.body.append(panel);

  let trackHeight = maxTrackHeight;
  let value = anchor.velocity;

  function paint() {
    badge.textContent = String(value);
    fill.style.backgroundColor = velocityColor(value);
    fill.style.top = stemTop(value, trackHeight) + 'px';
  }

  function position(rect: Viewport, note: Point) {
    const placement = faderPlacement(rect, note);
    panel.style.left = placement.left + 'px';
    panel.style.top = placement.top + 'px';
    if (trackHeight !== placement.trackHeight) {
      trackHeight = placement.trackHeight;
      track.style.height = trackHeight + 'px';
      paint();
    }
  }

  track.style.height = trackHeight + 'px';
  paint();
  return {
    position,
    move(clientY: number) {
      const delta = velocityDelta(originY - clientY, trackHeight);
      value = shiftedVelocity(anchor.velocity, delta);
      paint();
      return velocityUpdates(targets, delta);
    },
    close: () => panel.remove(),
  };
}
