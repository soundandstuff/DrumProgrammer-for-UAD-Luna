import { initialDecision } from '../domain/remapper';
import { midiToYamahaNote } from '../domain/mapParser';
import { speakerButton } from './instrumentLabels';
import type { DrumMap, TrackDocument, UnmatchedGroup, UnmatchedDecision } from '../domain/types';

type Decisions = TrackDocument['decisions'];

export { initialDecision };

export function panelChoice(targetMapId: string, source: UnmatchedGroup['source'],
  action: string, pitch: string): Decisions[number] {
  const decision: UnmatchedDecision = action === 'redirect' ? { kind: 'redirect', midi: Number(pitch) }
    : action === 'mute' ? { kind: 'mute' } : { kind: 'keep' };
  return { targetMapId, source, decision };
}

export function unmatchedLabel(active: DrumMap, { source, noteIds }: UnmatchedGroup) {
  const name = source.articulationId === null
    ? `${midiToYamahaNote(source.originalMidi)} (${source.originalMidi})`
    : active.entries.find(e => e.articulationId === source.articulationId && !e.alternative)?.name
      ?? source.articulationId;
  return `${name} · ${noteIds.length} ${noteIds.length === 1 ? 'note' : 'notes'}`;
}

export function mountRemapPanel(main: HTMLElement, apply: (choices: Decisions) => void,
  cancel: () => void, signal: AbortSignal) {
  const panel = document.createElement('fieldset');
  panel.id = 'remap';
  panel.hidden = true;
  panel.innerHTML = '<strong></strong><div></div><button>Apply</button><button>Cancel</button>';
  main.before(panel);
  const rows = panel.querySelector('div')!;
  const [save, discard] = panel.querySelectorAll('button');
  let read: (() => Decisions[number])[] = [];
  let key = '';
  save.addEventListener('click', () => apply(read.map(choice => choice())), { signal });
  discard.addEventListener('click', cancel, { signal });
  signal.addEventListener('abort', () => panel.remove());

  function update(active: DrumMap, map?: DrumMap, groups: UnmatchedGroup[] = [], notes: TrackDocument['notes'] = []) {
    const next = JSON.stringify([map?.id, groups.map(g => [g.source, g.noteIds.length])]);
    if (next === key) return;
    key = next;
    rows.replaceChildren();
    read = [];
    panel.hidden = !map || !groups.length;
    if (!map || panel.hidden) return;
    panel.querySelector('strong')!.textContent = 'Unmatched articulations · ' + map.name;
    read = renderUnmatched(rows, active, map, groups, notes);
  }
  return { panel, update };
}

export function renderUnmatched(rows: HTMLElement, active: DrumMap, map: DrumMap,
  groups: UnmatchedGroup[], notes: TrackDocument['notes']) {
  rows.onchange = event => {
    const action = event.target as HTMLSelectElement;
    const target = action.nextElementSibling as HTMLSelectElement | null;
    if (target) target.disabled = action.value !== 'redirect';
  };
  const pitches = new Map(notes.map(n => [n.id, n.originalMidi]));
  return groups.map(group => {
    const { source, noteIds } = group;
    const pitch = source.articulationId === null ? source.originalMidi : pitches.get(noteIds[0])!;
    const row = document.createElement('div');
    row.innerHTML = `<span></span><select aria-label="Action">
      <option value="redirect">Redirect</option><option value="mute">Mute</option>
      <option value="keep">Keep Pitch</option></select><select aria-label="Target articulation"></select>`;
    const label = row.querySelector('span')!;
    label.textContent = unmatchedLabel(active, group);
    if (source.articulationId === null) label.title = `MIDI ${pitch} · Ch ${source.channel + 1}`;
    const speaker = speakerButton();
    speaker.dataset.pitch = String(pitch);
    speaker.title = 'Audition ' + label.textContent;
    speaker.setAttribute('aria-label', speaker.title);
    row.prepend(speaker);
    const [action, target] = row.querySelectorAll('select');
    for (const entry of map.entries) {
      const option = document.createElement('option');
      option.textContent = `${entry.name} (${entry.note} / ${entry.midi})`;
      option.value = String(entry.midi);
      target.add(option);
    }
    const choice = initialDecision(group);
    action.value = choice.kind;
    target.disabled = choice.kind !== 'redirect';
    if (choice.kind === 'redirect') target.value = String(choice.midi);
    rows.append(row);
    return () => panelChoice(map.id, source, action.value, target.value);
  });
}
