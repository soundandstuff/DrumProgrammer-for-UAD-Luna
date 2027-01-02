import { expect, it, vi } from 'vitest';
import { TrackEngine } from '../engine/trackEngine';
import { getBuiltInMap } from './builtInMaps';
import { chokeRow, type ChokeOptions } from './choke';
import { LUNA_TICKS_PER_BEAT as beat } from './transform';

const map = getBuiltInMap('ml-drums')!;
const bounds = new Map([['c', { id: 'c', absoluteStart: 8, lengthBeats: 4, active: true, layer: 0 }]]);
const hit = { id: 'a', clipId: 'c', pitch: 50, startBeats: 1, durationBeats: 1, channel: 9, velocity: 90, muted: false };
const auto: ChokeOptions = { method: 'auto', unit: 'grid', value: 0.5 };
function setup(...notes: typeof hit[]) {
  const write = vi.fn(), engine = new TrackEngine(write);
  engine.loadFromClips('kit', notes.length ? notes : [hit], map);
  const choke = (options: ChokeOptions | null = auto) =>
    engine.applyExpression('Choke', { kind: 'choke', noteIds: ['a'], options }, bounds);
  return { engine, choke, write };
}

it('matches the same numbered cymbal and checks later strikes across its rows by channel', async () => {
  expect(chokeRow(map, 50)?.name).toBe('Crash 2 Choke');
  expect(chokeRow(getBuiltInMap('sd3')!, 53)?.name).toBe('Ride Choke');
  const ride = { ...hit, pitch: 52 };
  const bell = { ...hit, pitch: 53, startBeats: 1.5, id: 'b' };
  const { choke, write } = setup(ride, bell);
  expect((await choke()).message).toContain('Next hit');
  expect(write).not.toHaveBeenCalled();
  const other = setup(ride, { ...bell, channel: 1 });
  await other.choke();
  expect(other.engine.document.notes[0]).toMatchObject({ durationBeats: 0.5, chokedByLength: true });
});

it('restores the original length and leaves manual edits to Note Length', async () => {
  const { engine, choke } = setup({ ...hit, pitch: 52 });
  await choke();
  await choke({ ...auto, value: 0.25 });
  await choke(null);
  expect(engine.document.notes[0].durationBeats).toBe(1);
  await choke();
  await engine.applyExpression('Length', { kind: 'length', noteIds: ['a'],
    length: { kind: 'scale', percent: 50 } }, bounds);
  await choke(null);
  expect(engine.document.notes[0]).toMatchObject({ durationBeats: 0.25, lengthEdit: { originalBeats: 1 } });
});

it('keeps timing, mute and articulation linked until the child moves alone', async () => {
  const { engine, choke, write } = setup();
  await choke();
  await choke();
  expect(write).toHaveBeenCalledTimes(1);
  const change = (pitch: number) =>
    engine.applyNoteEdit('Change', { kind: 'articulation', pitches: new Map([['a', pitch]]) }, bounds);
  await expect(change(52)).rejects.toThrow(/Remove the choke/);
  await change(49);
  await engine.toggleRowMute(49);
  await engine.setHumanize({ seed: 2, maxOffsetBeats: 0.1, maxVelocityChange: 10 });
  const [parent, child] = engine.getRenderedNotes();
  expect(child).toMatchObject({ pitch: 61, muted: true, velocity: 100, tick: parent.tick + beat / 2 });
  await engine.applyNoteEdit('Move', { kind: 'nudge', noteIds: [child.id], deltaBeats: 0.25 }, bounds);
  await engine.applyNoteEdit('Delete', { kind: 'delete', noteIds: ['a'] }, bounds);
  expect(engine.getRenderedNotes().map(n => [n.link, n.tick])).toEqual([[undefined, child.tick + beat / 4]]);
});

it('detaches at the live position after an external parent move without writing', async () => {
  const { engine, choke, write } = setup();
  await choke();
  const [parent, child] = engine.getRenderedNotes();
  engine.loadFromClips('kit', [{ ...parent, startBeats: 0 }, child], map);
  expect(engine.document.notes[1].link).toBeUndefined();
  expect(engine.getRenderedNotes()[1].tick).toBe(child.tick);
  expect(write).toHaveBeenCalledTimes(1);
});

it('links copies to fresh parents and keeps a lone copied choke independent', async () => {
  const { engine, choke } = setup();
  await choke({ ...auto, by: 66 });
  const hits = engine.getRenderedNotes().map(n => ({
    ...n, sourceId: n.id, absoluteTick: 9 * beat + n.tick, userMuted: false,
  }));
  await engine.applyNoteEdit('Paste', { kind: 'paste', hits }, bounds);
  const [, , copy, child] = engine.document.notes;
  expect(child.link?.parentId).toBe(copy.id);
  await engine.applyNoteEdit('Change', { kind: 'articulation', pitches: new Map([[copy.id, 52]]) }, bounds);
  expect(engine.getRenderedNotes()[3].pitch).toBe(66);
  await engine.applyNoteEdit('Paste', { kind: 'paste', hits: [{ ...hits[1], absoluteTick: 11 * beat }] }, bounds);
  await engine.applyNoteEdit('Delete', { kind: 'delete', noteIds: ['a', copy.id] }, bounds);
  expect(engine.document.notes.map(n => n.link)).toEqual([undefined]);
});

it('replaces a linked choke even when the parent already ends before the requested stop', async () => {
  const { engine, choke } = setup({ ...hit, pitch: 49, durationBeats: 0.25 });
  const length = { ...auto, method: 'length' } as const;
  expect((await choke(length)).message).toContain('Already short enough');
  await choke();
  expect((await choke(length)).skipped).toBe(0);
  expect(engine.document.notes).toHaveLength(1);
  await choke(null);
  expect(engine.document.notes[0].durationBeats).toBe(0.25);
});

it('pairs Cymbal Bell with Bell 1 Choke', () => {
  expect(chokeRow(getBuiltInMap('odeholm-drums')!, 72)?.midi).toBe(73);
});
