import type { DrumMarker, LunaAdapter, SessionMarker } from '../luna/lunaAdapter';
import { chipLefts, loopBeat, minChipWidth, type LoopSnap } from './gridMath';

type Marker = SessionMarker | DrumMarker;
type Chip = { element: HTMLElement; label: HTMLButtonElement; beat: number };

export function mountMarkerLanes(main: HTMLElement, grid: HTMLCanvasElement, adapter: LunaAdapter,
                                 toBeat: (pixel: number) => number, pixel: (beat: number) => number,
                                 getSnap: () => LoopSnap | undefined, resize: () => void,
                                 report: (error: unknown) => void, signal: AbortSignal) {
  function rename(id: string, label: HTMLButtonElement) {
    const input = document.createElement('input');
    input.type = 'text';
    input.value = label.textContent ?? '';
    input.setAttribute('aria-label', 'Rename Drum Marker');
    label.before(input);
    let done = false;
    function finish(cancel: boolean) {
      if (done) return;
      done = true;
      input.remove();
      if (!cancel && input.value.trim() !== label.textContent)
        void adapter.renameDrumMarker(id, input.value).catch(report);
    }
    input.onkeydown = event => {
      event.stopPropagation();
      if (event.isComposing || (event.key !== 'Enter' && event.key !== 'Escape')) return;
      event.preventDefault();
      finish(event.key === 'Escape');
      label.focus({ preventScroll: true });
    };
    input.onblur = () => finish(false);
    input.focus({ preventScroll: true });
    input.select();
  }

  function createChip(id: Marker['id']) {
    const element = document.createElement('div');
    element.className = 'marker-chip';
    const label = document.createElement('button');
    element.append(label);
    const chip: Chip = { element, label, beat: 0 };
    const seek = () => void adapter.seekPlayhead(chip.beat).catch(report);
    if (typeof id === 'number') {
      label.onclick = seek;
    } else {
      const remove = () => void adapter.deleteDrumMarker(id).catch(report);
      const close = document.createElement('button');
      close.className = 'delete-marker';
      close.textContent = '×';
      close.title = 'Delete Drum Marker';
      close.onclick = remove;
      element.append(close);
      label.onclick = event => {
        if (event.altKey) remove();
        else if (event.detail < 2) seek();
      };
      label.ondblclick = () => rename(id, label);
      element.oncontextmenu = event => {
        if (event.target instanceof HTMLInputElement) return;
        event.preventDefault();
        remove();
      };
    }
    return chip;
  }

  function lane(kind: 'session' | 'drum', title: string) {
    const row = document.createElement('div');
    row.id = kind + '-markers';
    row.className = 'marker-lane';
    row.innerHTML = '<div class="controls"></div><div class="marker-track"></div>';
    const controls = row.querySelector<HTMLElement>('.controls')!;
    controls.textContent = title;
    const track = row.querySelector<HTMLElement>('.marker-track')!;
    main.before(row);
    const clickBeat = (event: MouseEvent) =>
      Math.max(0, toBeat(main.scrollLeft + event.clientX - track.getBoundingClientRect().left));
    let firstClickBeat: number | undefined;
    track.onclick = event => {
      if (event.target !== track || event.detail >= 2) return;
      const beat = clickBeat(event);
      // Follow can scroll the grid between clicks.
      if (kind === 'drum' && event.detail === 1) firstClickBeat = beat;
      void adapter.seekPlayhead(beat).catch(report);
    };
    if (kind === 'drum') track.ondblclick = event => {
      if (event.target === track) add(firstClickBeat ?? clickBeat(event));
      firstClickBeat = undefined;
    };

    const toggle = document.querySelector<HTMLButtonElement>('#' + row.id + '-toggle')!;
    const key = 'drum-programmer:show-' + row.id;
    let visible = kind === 'session';
    try { visible = (localStorage.getItem(key) ?? String(visible)) === 'true'; } catch {}
    function updateToggle() {
      row.hidden = !visible;
      toggle.setAttribute('aria-pressed', String(visible));
    }
    updateToggle();
    toggle.addEventListener('click', () => {
      visible = !visible;
      updateToggle();
      try { localStorage.setItem(key, String(visible)); } catch {}
      resize();
    }, { signal });

    // Keep chip nodes in place so a live update preserves the active rename input.
    const chips = new Map<Marker['id'], Chip>();
    let end = 0;
    function update(markers: Marker[]) {
      const stale = new Set(chips.keys());
      end = 0;
      for (const marker of markers) {
        const { id, name, beat } = marker;
        stale.delete(id);
        let chip = chips.get(id);
        if (!chip) {
          chip = createChip(id);
          chips.set(id, chip);
          track.append(chip.element);
        }
        chip.beat = beat;
        chip.label.title = chip.label.textContent = name;
        chip.element.style.setProperty('--accent', 'color' in marker ? marker.color ?? '' : '');
        end = Math.max(end, beat);
      }
      for (const id of stale) {
        chips.get(id)!.element.remove();
        chips.delete(id);
      }
    }

    function layout(toX: (beat: number) => number) {
      const sorted = [...chips.values()].sort((a, b) => a.beat - b.beat);
      return { sorted, lefts: chipLefts(sorted.map(chip => toX(chip.beat))) };
    }

    function draw(width: number) {
      if (!visible) return;
      controls.style.flexBasis = grid.getBoundingClientRect().left - row.getBoundingClientRect().left + 'px';
      track.style.width = width + 'px';
      // Clip each chip to the gap before the next one, so every marker keeps a clickable
      // sliver; hovering a chip shows it whole.
      const { sorted, lefts } = layout(pixel);
      sorted.forEach((chip, i) => {
        chip.element.style.left = lefts[i] + 'px';
        chip.element.style.maxWidth = i + 1 < lefts.length ? lefts[i + 1] - lefts[i] + 'px' : '';
      });
    }

    // Content x of the last chip's clickable sliver after nudging, so scrolling can reach it.
    function endPixel(toX: (beat: number) => number) {
      if (!visible || chips.size === 0) return 0;
      const { lefts } = layout(toX);
      return lefts[lefts.length - 1] + minChipWidth;
    }

    return { row, controls, track, update, draw, endPixel, get end() { return visible ? end : 0; } };
  }

  const session = lane('session', 'Session');
  const drum = lane('drum', 'Drum');
  function add(beat: number) {
    void adapter.addDrumMarker(loopBeat(beat, getSnap())).catch(report);
  }
  const plus = document.createElement('button');
  plus.className = 'add-marker';
  plus.title = 'Add Drum Marker at playhead';
  plus.setAttribute('aria-label', 'Add Drum Marker');
  plus.textContent = '+';
  plus.onclick = () => add(adapter.playheadBeats);
  drum.controls.append(plus);

  function update() {
    session.update(adapter.sessionMarkers);
    drum.update(adapter.drumMarkers);
  }
  update();
  const stop = adapter.onMarkersChange(() => {
    update();
    resize();
  });
  signal.addEventListener('abort', () => {
    stop();
    session.row.remove();
    drum.row.remove();
  }, { once: true });

  return {
    rows: [session.row, drum.row],
    get end() { return Math.max(session.end, drum.end); },
    endPixel: (toX: (beat: number) => number) => Math.max(session.endPixel(toX), drum.endPixel(toX)),
    draw(width: number) { session.draw(width); drum.draw(width); },
  };
}
