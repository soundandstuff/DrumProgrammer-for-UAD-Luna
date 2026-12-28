import type { GuideSegment } from '../luna/audioGuide';
import type { LunaAdapter } from '../luna/lunaAdapter';
import { beatX, xBeat } from './gridMath';
import { bindSlider } from './slider';

type GuideView = { left: number; zoom: number; width: number; scale: number };

export async function guideColumns(segment: GuideSegment, { left, zoom, width, scale }: GuideView) {
  // Use the same device-pixel boundaries as the grid lines and diamond centres.
  const pixel = (position: number) => Math.round((beatX(position, zoom) - left) * scale);
  const x = Math.max(0, pixel(segment.start));
  const count = Math.min(width, pixel(segment.stop)) - x;
  if (count <= 0) return;
  const nsAt = (i: number) => segment.nsAt(xBeat(left + (x + i) / scale, zoom));
  const from = nsAt(0), to = nsAt(count);
  if (!(to > from)) return;
  const kind = (to - from) / count >= Luna.COARSE_PAIR_NS ? 'coarse' : 'fine';
  const range = await segment.range(from, to, kind);
  if (range?.count) return { x, ...Luna.waveformColumns(range, count, nsAt) };
}

export function mountGuide(adapter: LunaAdapter, redraw: () => void, resize: () => void, signal: AbortSignal) {
  const picker = document.querySelector<HTMLSelectElement>('#guide-track')!;
  const root = document.getElementById('guide-opacity')!;
  const trackKey = 'drum-programmer.guide-track', opacityKey = 'drum-programmer.guide-opacity';
  let selected = '', opacity = 25;
  try {
    selected = localStorage.getItem(trackKey) ?? '';
    const saved = Number(localStorage.getItem(opacityKey));
    if (Number.isInteger(saved) && saved >= 5 && saved <= 60) opacity = saved;
  } catch {}
  const slider = bindSlider(root, signal, {
    label: 'Opacity', min: 5, max: 60, value: opacity, format: v => v + '%',
    output: document.querySelector<HTMLOutputElement>('#guide output')!,
    preview(value) { opacity = value; redraw(); },
    save(value) { try { localStorage.setItem(opacityKey, String(value)); } catch {} },
  });

  let segments: GuideSegment[] = [];
  let generation = 0;
  let viewport = '';
  let path: Path2D | undefined;
  let stopGuide: (() => void) | undefined;

  function update(next: GuideSegment[]) {
    if (!next.length && !segments.length) return;
    generation++;
    segments = next;
    viewport = '';
    path = undefined;
    resize();
  }

  function select(id: string) {
    stopGuide?.();
    selected = id;
    picker.value = id;
    root.parentElement!.hidden = !id;
    slider.setDisabled(!id);
    update([]);
    stopGuide = id ? adapter.watchGuide(id, update) : undefined;
  }

  function tracks() {
    const list = adapter.audioTracks;
    picker.replaceChildren(new Option('Guide: Off', ''), ...list.map(t => new Option('Guide: ' + t.name, t.id)));
    const id = list.some(t => t.id === selected) ? selected : '';
    if (!stopGuide || id !== selected) select(id);
    else picker.value = id;
  }
  tracks();
  const stopTracks = adapter.onAudioTracksChange(tracks);
  picker.addEventListener('change', () => {
    select(picker.value);
    try { localStorage.setItem(trackKey, selected); } catch {}
  }, { signal });
  signal.addEventListener('abort', () => {
    stopTracks();
    stopGuide?.();
    generation++;
    picker.replaceChildren(new Option('Guide: Off', ''));
    root.parentElement!.hidden = true;
  });

  async function build(view: GuideView, height: number, request: number) {
    const first = xBeat(view.left, view.zoom);
    const last = xBeat(view.left + view.width / view.scale, view.zoom);
    const visible = segments.filter(s => s.stop > first && s.start < last);
    const results = await Promise.all(visible.map(s => guideColumns(s, view).catch(() => undefined)));
    if (generation !== request || !results.some(Boolean)) return;
    const next = new Path2D();
    for (const result of results) {
      if (!result) continue;
      const lanes = Luna.waveformLanes(result.channels.length, 0, height);
      result.channels.forEach((ch, i) => Luna.traceWaveform(next, ch, lanes[i], result.x));
    }
    path = next;
    redraw();
  }

  return {
    get end() { return segments.reduce((end, s) => Math.max(end, s.stop), 0); },
    draw(ctx: CanvasRenderingContext2D, view: GuideView, height: number) {
      if (!segments.length) return;
      const key = [view.left, view.zoom, view.width, view.scale, height].join(':');
      if (viewport !== key) {
        viewport = key;
        path = undefined;
        void build(view, height, ++generation);
      }
      if (!path) return;
      ctx.fillStyle = `rgba(96, 178, 255, ${opacity / 100})`;
      ctx.fill(path);
    },
  };
}
