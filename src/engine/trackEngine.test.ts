import { expect, it, vi } from 'vitest';
import { LUNA_TICKS_PER_BEAT as beat } from '../domain/transform';
import { getBuiltInMap } from '../domain/builtInMaps';
import { drumMapEntry } from '../domain/mapParser';
import { TrackEngine } from './trackEngine';

it('edits canonical bases and reconciles external changes independently of scoped renders', async () => {
  const engine = new TrackEngine();
  const gm = getBuiltInMap('gm')!;
  const rows = [35, 120].map((pitch, i) => ({
    id: String(i), clipId: String(i), pitch, channel: 9, muted: false,
    startBeats: 0.3, velocity: 80, durationBeats: 0.1,
  }));
  engine.loadFromClips('kit', rows, gm);
  expect(engine.getRenderedNotes()).toMatchObject([
    { pitch: 35, articulationId: 'kick' }, { pitch: 120, articulationId: null },
  ]);
  await engine.moveNotes(['0'], 0.5);
  await engine.setVelocities([{ id: '0', velocity: 95 }]);
  const q = { gridBeats: 1, strength: 1, swing: 0 };
  await engine.setQuantize(q);
  await engine.setQuantize(q, { kind: 'clips', clipIds: ['0'] });
  await engine.setQuantize({ ...q, strength: 0 });
  expect(engine.getRenderedNotes()).toMatchObject([
    { startBeats: 1, baseStartBeats: 0.8, baseVelocity: 95 }, { startBeats: 0.3 },
  ]);
  engine.loadFromClips('kit', [{ ...rows[0], startBeats: 1, velocity: 55 }, rows[1]], gm);
  expect(engine.document.notes[0]).toMatchObject({ originalMidi: 35, baseStartBeats: 0.8, baseVelocity: 55 });
});

it('moves a quantized hit off grid from its rendered position', async () => {
  const engine = new TrackEngine();
  engine.loadFromClips('kit', [{
    id: 'a', clipId: 'clip', pitch: 36, channel: 9, muted: false,
    startBeats: 0.8, velocity: 90, durationBeats: 0.1,
  }], getBuiltInMap('gm')!);
  await engine.setQuantize({ gridBeats: 1, strength: 1, swing: 0 });
  await engine.moveNotes(['a'], 0.25);
  expect(engine.getRenderedNotes()).toMatchObject([{ startBeats: 1.25, velocity: 90 }]);
});

it('keeps a manually moved hit in place when resetting quantize with humanize active', async () => {
  const engine = new TrackEngine();
  engine.loadFromClips('kit', [{
    id: 'a', clipId: 'clip', pitch: 36, channel: 9, muted: false,
    startBeats: 1, velocity: 90, durationBeats: 0.1,
  }], getBuiltInMap('gm')!);
  await engine.setHumanize({ seed: 4, maxOffsetBeats: 0.1, maxVelocityChange: 0 });
  await engine.moveNotes(['a'], 0.25);
  const [moved] = engine.getRenderedNotes();
  await engine.setQuantize({ gridBeats: 1, strength: 0, swing: 0 });
  expect(engine.getRenderedNotes()[0].startBeats).toBe(moved.startBeats);
});

it('preserves humanized spacing and velocities when a group stops at the clip start', async () => {
  const engine = new TrackEngine();
  engine.loadFromClips('kit', ['a', 'b'].map((id, i) => ({
    id, clipId: 'clip', pitch: 36, channel: 9, muted: false,
    startBeats: i + 1, velocity: 80, durationBeats: 0.1,
  })), getBuiltInMap('gm')!);
  await engine.setHumanize({ seed: 4, maxOffsetBeats: 0.1, maxVelocityChange: 20 });
  const [a, b] = engine.getRenderedNotes();
  await engine.moveNotes(['a', 'b'], -3);
  expect(engine.getRenderedNotes()).toMatchObject([
    { startBeats: 0, velocity: a.velocity },
    { startBeats: b.startBeats - a.startBeats, velocity: b.velocity },
  ]);
});

it('keeps external values through unrelated edits and reload until explicitly transformed', async () => {
  const engine = new TrackEngine();
  const gm = getBuiltInMap('gm')!;
  const rows = ['a', 'b', 'c'].map(id => ({
    id, clipId: 'kit', pitch: 36, channel: 9, muted: false,
    startBeats: 0.3, velocity: 80, durationBeats: 0.1,
  }));
  const q = { gridBeats: 1, strength: 1, swing: 0 };
  const h = { seed: 4, maxOffsetBeats: 0, maxVelocityChange: 20 };
  engine.loadFromClips('kit', rows.slice(0, 2), gm);
  await engine.setQuantize(q);
  await engine.setHumanize(h);
  const [a, b] = engine.getRenderedNotes();
  expect(a.velocity).not.toBe(80);
  const external = [{ ...a, startBeats: 0.4 }, { ...b, velocity: 55 }, rows[2]];
  engine.loadFromClips('kit', external, gm);
  const expected = [
    { startBeats: 0.4, velocity: a.velocity, baseVelocity: 80 },
    { startBeats: 0, velocity: 55, baseStartBeats: 0.3 },
    { startBeats: 0.3, velocity: 80 },
  ];
  expect(engine.getRenderedNotes()).toMatchObject(expected);
  await engine.setVelocities([{ id: 'c', velocity: 60 }]);
  expected[2].velocity = 60;
  expect(engine.getRenderedNotes()).toMatchObject(expected);
  engine.loadFromClips('kit', engine.getRenderedNotes(), gm, JSON.parse(JSON.stringify(engine.document)));
  expect(engine.getRenderedNotes()).toMatchObject(expected);
  await engine.setHumanize(h);
  expect(engine.getRenderedNotes()[0].startBeats).toBe(0.4);
  expect(engine.getRenderedNotes()[1].velocity).not.toBe(55);
  await engine.setQuantize(q, { kind: 'selection', noteIds: ['a'] });
  expect(engine.getRenderedNotes().map(n => n.startBeats)).toEqual([0, 0, 0.3]);
});

it('replaces reordered legacy scopes in place without changing precedence', async () => {
  const engine = new TrackEngine();
  const gm = getBuiltInMap('gm')!;
  const q = { gridBeats: 1, strength: 1, swing: 0 };
  engine.loadFromClips('kit', [], gm);
  const saved = engine.document;
  saved.transforms.push({ scope: { kind: 'clips', clipIds: ['b', 'a', 'b'] }, quantize: q, humanize: null });
  engine.loadFromClips('kit', [], gm, saved);
  await engine.setQuantize(q);
  await engine.setQuantize({ ...q, strength: 0 }, { kind: 'clips', clipIds: ['a', 'b', 'a'] });
  expect(engine.document.transforms).toMatchObject([
    { scope: { kind: 'clips', clipIds: ['a', 'b'] }, quantize: { strength: 0 } },
    { scope: { kind: 'track' }, quantize: q },
  ]);
});

it('persists independent instrument names per track and clears whitespace overrides', async () => {
  const engine = new TrackEngine();
  const gm = getBuiltInMap('gm')!;
  engine.loadFromClips('kit', [], gm);
  await engine.setCustomName('articulation:kick', '  Main  ');
  await engine.setCustomName('articulation:kick:alternative', 'Spare');
  await engine.setCustomName('pitch:120', 'Extra');
  await engine.requestMapSwitch(getBuiltInMap('ml-drums')!);
  const saved = engine.document;
  engine.loadFromClips('other', [], gm);
  expect(engine.customNames).toEqual({});
  engine.loadFromClips('kit', [], gm, saved);
  expect(engine.customNames).toEqual({
    'articulation:kick': 'Main', 'articulation:kick:alternative': 'Spare', 'pitch:120': 'Extra',
  });
  await engine.setCustomName('articulation:kick', '  ');
  expect(engine.customNames).toEqual({ 'articulation:kick:alternative': 'Spare', 'pitch:120': 'Extra' });
});

it('adopts a map copy without changing alternative pitches', async () => {
  const gm = getBuiltInMap('gm')!;
  const rows = [35, 36].map((pitch, i) => ({
    id: String(i), clipId: 'c', pitch, channel: 9, muted: false,
    startBeats: i, velocity: 80, durationBeats: 0.1,
  }));
  const commit = vi.fn(async () => {});
  const engine = new TrackEngine(commit);
  engine.loadFromClips('kit', rows, gm);
  const copy = { ...gm, id: 'custom-copy', name: 'Copy', vendor: 'Custom' };
  await engine.adoptMapCopy(copy);
  expect(engine.activeMapId).toBe(copy.id);
  expect(commit).toHaveBeenCalledWith('Copy map', expect.anything(), null);
  expect(engine.getRenderedNotes().map(n => n.pitch)).toEqual([35, 36]);
});

it('confirms an imported source without writing MIDI or collapsing alternative pitches', async () => {
  const gm = getBuiltInMap('gm')!;
  const custom = { ...getBuiltInMap('ml-drums')!, id: 'custom' };
  const rows = [42, 67, 120].map((pitch, i) => ({
    id: String(i), clipId: 'c', pitch, channel: 9, muted: false,
    startBeats: i, velocity: 80, durationBeats: 0.1,
  }));
  const engine = new TrackEngine(async (_, doc, notes) => {
    expect(notes).toBeNull();
    expect(doc.map.id).toBe(doc.sourceMapConfirmed ? custom.id : gm.id);
  });
  engine.loadFromClips('kit', rows, gm);
  await engine.setCustomName('key', 'My kit');
  engine.loadFromClips('kit', rows, gm, engine.document);
  expect(engine.sourceMapConfirmed).toBe(false);
  engine.preview(custom);
  await engine.setInitialSourceMap(custom.id, [custom]);
  expect(engine.document).toMatchObject({
    sourceMapConfirmed: true, sourceMapId: custom.id, targetMapId: null, decisions: [],
  });
  expect(engine.pendingPlan).toBeUndefined();
  expect(engine.getRenderedNotes()).toMatchObject([
    { pitch: 42, articulationId: 'hi-hat closed edge' },
    { pitch: 67, articulationId: 'hi-hat closed edge' },
    { pitch: 120, articulationId: null },
  ]);
  const legacy = engine.document;
  delete legacy.sourceMapConfirmed;
  engine.loadFromClips('kit', rows, gm, legacy);
  expect(engine.sourceMapConfirmed).toBe(true);
});

it('previews swing on a manually moved selection without editing until commit', async () => {
  const commit = vi.fn(async () => {});
  const engine = new TrackEngine(commit);
  engine.loadFromClips('kit', ['a', 'b'].map(id => ({
    id, clipId: 'clip', pitch: 36, channel: 9, muted: false,
    startBeats: 1, velocity: 80, durationBeats: 0.1,
  })), getBuiltInMap('gm')!);
  await engine.moveNotes(['a'], 0.125);
  commit.mockClear();
  const before = engine.document;
  const config = { gridBeats: 1, strength: 0, swing: 0.5 };
  const scope = { kind: 'selection' as const, noteIds: ['a'] };
  const preview = engine.previewQuantize(config, scope).map(n => n.startBeats);
  expect(preview).toEqual([1.375, 1]);
  expect(engine.document).toEqual(before);
  expect(commit).not.toHaveBeenCalled();

  await engine.setQuantize(config, scope);
  expect(commit).toHaveBeenCalledTimes(1);
  expect(engine.getRenderedNotes().map(n => n.startBeats)).toEqual(preview);
});

it('previews scoped humanize over manual velocities without saving or changing the document', async () => {
  const commit = vi.fn(async () => {});
  const engine = new TrackEngine(commit);
  engine.loadFromClips('kit', ['a', 'b'].map(id => ({
    id, clipId: 'clip', pitch: 36, channel: 9, muted: false,
    startBeats: 1, velocity: 80, durationBeats: 0.1,
  })), getBuiltInMap('gm')!);
  await engine.setVelocities([{ id: 'a', velocity: 90 }]);
  commit.mockClear();
  const before = engine.document;
  const config = { seed: 4, maxOffsetBeats: 0, maxVelocityChange: 30 };
  const scope = { kind: 'selection' as const, noteIds: ['a'] };
  const preview = engine.previewHumanize(config, scope).map(n => n.velocity);
  expect(preview[0]).not.toBe(90);
  expect(preview[1]).toBe(80);
  expect(engine.document).toEqual(before);
  expect(commit).not.toHaveBeenCalled();
  await engine.setHumanize(config, scope);
  expect(engine.getRenderedNotes().map(n => n.velocity)).toEqual(preview);
});

const bounds = new Map([['c', { id: 'c', absoluteStart: 4, lengthBeats: 2, layer: 0, active: true }]]);
const draw = { kind: 'insert' as const, pitch: 36, beats: [4.5], durationBeats: 0.25, velocity: 100 };

it('keeps compression stable through drawing and selection pruning until Humanize is reapplied', async () => {
  const engine = new TrackEngine();
  engine.loadFromClips('kit', [40, 80].map((velocity, i) => ({
    id: String(i), clipId: 'c', pitch: 42, channel: 1, muted: false, startBeats: i, durationBeats: 0.1, velocity,
  })), getBuiltInMap('gm')!);
  const humanize = { seed: 3, maxVelocityChange: -30, maxOffsetBeats: 0 };
  await engine.setHumanize(humanize);
  await engine.setQuantize({ gridBeats: 1, strength: 1, swing: 0 }, { kind: 'selection', noteIds: ['0'] });
  await engine.applyNoteEdit('Draw', draw, bounds);
  expect(engine.getRenderedNotes().map(n => n.velocity)).toEqual([60, 60, 100]);
  await engine.applyNoteEdit('Delete', { kind: 'delete', noteIds: ['0'] }, bounds);
  expect(engine.transforms).toMatchObject([{ meanVelocity: 60 }]);
  expect(engine.getRenderedNotes().map(n => n.velocity)).toEqual([60, 100]);
  await engine.setHumanize(humanize);
  expect(engine.getRenderedNotes().map(n => n.velocity)).toEqual([90, 90]);
});

it('limits group nudge to visible starts and rejects collisions before committing', async () => {
  const engine = new TrackEngine();
  const rows = [-1, 0.2, 1.2, 2, 1.5].map((startBeats, i) => ({
    id: String(i), clipId: 'c', pitch: 36, channel: 9, muted: false, startBeats, durationBeats: 0.1, velocity: 80,
  }));
  engine.loadFromClips('kit', rows, getBuiltInMap('gm')!);
  const nudge = (deltaBeats: number) => engine.applyNoteEdit('Nudge', {
    kind: 'nudge', noteIds: ['0', '1', '2', '3'], deltaBeats,
  }, bounds);
  await expect(nudge(0.3)).rejects.toThrow('overlap');
  await nudge(-1);
  expect(engine.getRenderedNotes().map(n => n.startBeats)).toEqual([-1, 0, 1, 2, 1.5]);
  expect((await nudge(-1)).clamped).toBe(true);
  // The unselected hit at 1.5 sustains across the nudged hit that lands one tick before 2.
  await expect(nudge(2)).rejects.toThrow('same pitch');
  expect(engine.getRenderedNotes().map(n => n.startBeats)).toEqual([-1, 0, 1, 2, 1.5]);
});

it('preserves a drawn alternative pitch through a map copy and releases it on switch', async () => {
  const engine = new TrackEngine();
  const gm = getBuiltInMap('gm')!;
  engine.loadFromClips('kit', [], gm);
  const kick = gm.entries.find(e => e.midi === 36)!;
  const map = { ...gm, id: 'kit', entries: [kick, { ...kick, midi: 37, alternative: true }] };
  await engine.requestMapSwitch(map);
  await engine.applyNoteEdit('Draw', { ...draw, pitch: 37 }, bounds);
  await engine.adoptMapCopy({ ...map, id: 'copy' });
  expect(engine.getRenderedNotes()[0]).toMatchObject({ pitch: 37, exactPitch: 37, channel: 0 });
  await engine.requestMapSwitch(gm);
  expect(engine.document.notes[0].exactPitch).toBeUndefined();
  expect(engine.getRenderedNotes()[0].pitch).not.toBe(37);
});

it('preserves timing precedence when deletion makes selection scopes identical', async () => {
  const engine = new TrackEngine();
  engine.loadFromClips('kit', ['a', 'b', 'c', 'd'].map(id => ({
    id, clipId: 'c', pitch: 36, channel: 9, muted: false, startBeats: 0.1, durationBeats: 0.1, velocity: 80,
  })), getBuiltInMap('gm')!);
  const q = { gridBeats: 1, strength: 1, swing: 0 };
  const humanize = { seed: 1, maxOffsetBeats: 0, maxVelocityChange: 10 };
  await engine.setHumanize(humanize, { kind: 'selection', noteIds: ['a', 'b'] });
  await engine.setQuantize(q, { kind: 'selection', noteIds: ['a', 'b'] });
  await engine.setQuantize({ ...q, strength: 0 });
  await engine.setQuantize(q, { kind: 'selection', noteIds: ['c', 'a'] });
  await engine.applyNoteEdit('Delete', { kind: 'delete', noteIds: ['b', 'c'] }, bounds);
  await engine.setHumanize({ ...humanize, maxVelocityChange: 0 }, { kind: 'selection', noteIds: ['d'] });
  expect(engine.getRenderedNotes()[0]).toMatchObject({ id: 'a', startBeats: 0 });
  expect(engine.transforms.map(t => [t.scope, t.quantize?.strength ?? null])).toEqual([
    [{ kind: 'selection', noteIds: ['a'] }, null],
    [{ kind: 'track' }, 0],
    [{ kind: 'selection', noteIds: ['a'] }, 1],
    [{ kind: 'selection', noteIds: ['d'] }, null],
  ]);
});

it('moves row mute and solo with notes matched by alias or redirected decisions', async () => {
  const engine = new TrackEngine();
  const source = { id: 'local', name: 'Local', entries: [drumMapEntry('Snare Hit', 'C3', 60)] };
  engine.loadFromClips('kit', [60, 120].map((pitch, i) => ({
    id: String(i), clipId: 'c', pitch, channel: 9, muted: false,
    startBeats: i, velocity: 80, durationBeats: 0.1,
  })), source);
  await engine.toggleRowSolo(60);
  await engine.toggleRowMute(120);
  const gm = getBuiltInMap('gm')!;
  const [group] = await engine.requestMapSwitch(gm);
  await engine.applyUnmatchedDecisions([{
    targetMapId: gm.id, source: group.source, decision: { kind: 'redirect', midi: 49 },
  }]);
  expect(engine.getRenderedNotes().map(n => [n.pitch, n.muted])).toEqual([[38, false], [49, true]]);
  expect(engine.rowMix).toEqual({ muted: [49], solo: [38] });
});

it('restores a remap mute when host undo reverts a host unmute', async () => {
  const engine = new TrackEngine();
  const gm = getBuiltInMap('gm')!;
  const hit = { id: 'a', clipId: 'c', pitch: 36, channel: 9, muted: false, startBeats: 0, velocity: 90, durationBeats: 0.1 };
  engine.loadFromClips('kit', [hit], gm);
  const target = { ...gm, id: 'no-kick', entries: gm.entries.filter(e => e.articulationId !== 'kick') };
  const [group] = await engine.requestMapSwitch(target);
  await engine.applyUnmatchedDecisions([{ targetMapId: target.id, source: group.source, decision: { kind: 'mute' } }]);
  expect(engine.getRenderedNotes()[0]).toMatchObject({ pitch: 36, muted: true });

  engine.loadFromClips('kit', [{ ...hit, muted: false }], target);
  expect(engine.getRenderedNotes()[0].muted).toBe(false);
  engine.loadFromClips('kit', [{ ...hit, muted: true }], target);
  expect(engine.getRenderedNotes()[0].muted).toBe(true);
  expect(engine.document.notes[0].userMuted).toBe(false);

  await engine.requestMapSwitch(gm);
  expect(engine.getRenderedNotes()[0].muted).toBe(false);
  expect(engine.document.notes[0].userMuted).toBe(false);
});
