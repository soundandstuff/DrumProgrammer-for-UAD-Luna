import type { OrnamentOptions } from '../domain/ornaments';
import { resetRowOrder, rowMove, layoutRows, visibleRows } from '../ui/rowFilter';
import { smf } from '../../tests/smf';
import { parseMidiFile, planMidiImport } from '../domain/midiImport';
import { buildMidiFile } from '../domain/midiExport';
import { captureHits, pasteTargetTick, prepareDragCopy, preparePaste, readClipboard } from '../ui/hitClipboard';
import { Luna } from '@uaudio/luna-builder-sdk';
import { expect, it, onTestFinished, vi } from 'vitest';
import { getBuiltInMap } from '../domain/builtInMaps';
import { parseMlDrumsMpreset } from '../domain/mapParser';
import { LunaAdapter } from './lunaAdapter';

async function setup(pitches = [42, 120], incomplete = false, options?: { settleTimeoutMs?: number }, hidden: number[] = []) {
  vi.stubGlobal('Luna', Luna);
  const mock = new Luna.MockEngine({ holdBatchPushes: true });
  mock.addSession('s', { name: 'Demo', tracks: [] });
  mock.addTrack('s', 'kit', { trackType: 'instrument' });
  mock.addMidiClip('s', 'kit');
  await mock.settled();
  const client = await Luna.connect({ port_: mock.port() });
  const session = await client.session();
  const track = session.tracks.byId('kit')!;
  const lane = session.playlistFor(track)!;
  await lane.clips.load();
  const clip = lane.clips.items[0];
  await clip.addNotes(pitches.map((pitch, i) => ({
    pitch, tick: Math.round(Luna.TICKS_PER_BEAT * (i + 0.3)), lengthTicks: 1000, velocity: 83, channel: 9,
  })));
  await clip.midi.ready();
  if (hidden.length) {
    await clip.addNotes(hidden.map((pitch, i) => ({
      pitch, tick: -Luna.TICKS_PER_BEAT * (i + 1) / 2, lengthTicks: 1000, velocity: 30 + i, channel: 9,
    })));
    await clip.midi.refresh();
  }
  if (incomplete) await clip.addMidi([{ tick: 2 * Luna.TICKS_PER_BEAT, status: 0x99, data1: 38, data2: 83 }]);
  await mock.settled();
  const adapter = new LunaAdapter(session, undefined, options);
  onTestFinished(async () => {
    adapter.dispose();
    await client.close();
    vi.unstubAllGlobals();
  });
  await adapter.start();
  return { adapter, engine: adapter.engine, mock, client, session, track, clip, midi: clip.midi };
}

it('follows native marker membership and property edits in session beats', async () => {
  const { adapter, session } = await setup();
  const changed = vi.fn();
  const stop = adapter.onMarkersChange(changed);
  expect(adapter.sessionMarkers).toEqual([]);
  await session.addMarker(2 * Luna.TICKS_PER_BEAT, 'Intro', { color: 0xff00ab12 });
  await session.client.settled();
  const marker = session.markers.sorted[0];
  expect(changed).toHaveBeenCalled();
  expect(adapter.sessionMarkers).toEqual([{ id: marker.rowid.value, name: 'Intro', beat: 2, color: '#00AB12' }]);
  changed.mockClear();
  await marker.rename('Verse');
  await marker.moveTo(Luna.TICKS_PER_BEAT / 2);
  expect(changed).toHaveBeenCalled();
  expect(adapter.sessionMarkers[0]).toMatchObject({ name: 'Verse', beat: 0.5 });
  stop();
  changed.mockClear();
  await marker.delete();
  expect(changed).not.toHaveBeenCalled();
});

it('stores each drum marker as its own session record independently of native markers', async () => {
  const { adapter, session } = await setup();
  await session.addMarker(0, 'Intro');
  const native = adapter.sessionMarkers;
  const store = session.storage.context('drum-programmer.markers');
  const changed = vi.fn();
  const stop = adapter.onMarkersChange(changed);
  const [later, first] = await Promise.all([adapter.addDrumMarker(3.125), adapter.addDrumMarker(-2, 'Intro')]);
  expect(later.name).toBe('Marker 1');
  expect(first.beat).toBe(0);
  expect(adapter.drumMarkers).toEqual([first, later]);
  expect(changed).toHaveBeenCalled();
  changed.mockClear();
  await adapter.renameDrumMarker(later.id, ' Fill ');
  await session.client.settled();
  expect(changed).toHaveBeenCalled();
  stop();
  changed.mockClear();
  await adapter.renameDrumMarker(later.id, ' ');
  await adapter.deleteDrumMarker(first.id);
  expect(adapter.drumMarkers).toEqual([{ ...later, name: 'Fill' }]);
  expect(store.records.value).toEqual([later.id]);
  expect(changed).not.toHaveBeenCalled();
  expect(adapter.sessionMarkers).toEqual(native);
  await store.set(later.id, 'marker', 'invalid');
  expect(adapter.drumMarkers).toEqual([]);
});

it('keeps concurrent drum marker edits from two windows', async () => {
  const { adapter, session } = await setup();
  const other = new LunaAdapter(session);
  onTestFinished(() => other.dispose());
  await other.start();
  const kept = await adapter.addDrumMarker(1, 'Verse');
  const [added] = await Promise.all([adapter.addDrumMarker(2, 'Fill'), other.addDrumMarker(4, 'Chorus'),
    other.renameDrumMarker(kept.id, 'Verse 1')]);
  await other.deleteDrumMarker(added.id);
  const expected = [{ ...kept, name: 'Verse 1' }, { id: expect.any(String), name: 'Chorus', beat: 4 }];
  expect(adapter.drumMarkers).toEqual(expected);
  expect(other.drumMarkers).toEqual(expected);
});

it('writes valid loop ranges in ticks and toggles looping independently', async () => {
  const { adapter, session } = await setup();
  const start = vi.spyOn(session.transport.loopStart, 'set');
  const stop = vi.spyOn(session.transport.loopStop, 'set');
  await adapter.setLoop(3, 3);
  await adapter.setLoop(4, 2);
  await adapter.setLoop(-1, 2.125);
  expect(start).toHaveBeenCalledExactlyOnceWith(0);
  expect(stop).toHaveBeenCalledExactlyOnceWith(Math.round(2.125 * Luna.TICKS_PER_BEAT));
  await adapter.setLooping(true);
  expect(adapter.loopRange).toEqual({ active: true, startBeats: 0, stopBeats: 2.125 });
  await adapter.setLooping(false);
  expect(adapter.loopRange.active).toBe(false);
});

it('selects the timeline range before writing a ruler loop', async () => {
  const { adapter, session } = await setup();
  const beat = Luna.TICKS_PER_BEAT;
  const order: string[] = [];
  const select = session.context.select.bind(session.context);
  vi.spyOn(session.context, 'select').mockImplementation(async options => {
    order.push('select');
    await select(options);
  });
  const setStart = session.transport.loopStart.set.bind(session.transport.loopStart);
  vi.spyOn(session.transport.loopStart, 'set').mockImplementation(async tick => {
    order.push('start');
    await setStart(tick);
  });
  await adapter.setLoop(0, 8);
  expect(session.context.select).toHaveBeenCalledWith({ startTick: 0, stopTick: 8 * beat });
  expect(order[0]).toBe('select');
  expect(order).toContain('start');
  expect(session.context.selectionStart.value).toBe(0);
  expect(session.context.selectionStop.value).toBe(8 * beat);
  expect(session.transport.loopStart.value).toBe(0);
  expect(session.transport.loopStop.value).toBe(8 * beat);
  expect(adapter.loopRange).toMatchObject({ startBeats: 0, stopBeats: 8 });
});

it('unlinks edit and play selections during an articulation write and restores the link', async () => {
  const { adapter, session, engine, midi, mock } = await setup([46]);
  const beat = Luna.TICKS_PER_BEAT;
  const context = session.context;
  mock.setValue(context.path, 'link_edit_and_play', true);
  await context.linkEditAndPlay.set(true);
  await session.transport.setLoop(0, 8 * beat);
  await session.transport.looping.set(true);
  const hit = engine.getRenderedNotes()[0];
  const remove = midi.deleteNotes.bind(midi);
  vi.spyOn(midi, 'deleteNotes').mockImplementationOnce(async notes => {
    // MockEngine does not link the edit selection to the loop. Model that link here.
    expect(context.linkEditAndPlay.value).toBe(false);
    if (context.linkEditAndPlay.value === true) {
      await session.transport.setLoop(hit.tick, hit.tick + Math.round(0.25 * beat));
    }
    await remove(notes);
  });
  await engine.applyNoteEdit('Change articulation', { kind: 'articulation', pitches: new Map([[hit.id, 42]]) }, adapter.clipBounds);
  expect(midi.deleteNotes).toHaveBeenCalledOnce();
  expect(context.linkEditAndPlay.value).toBe(true);
  expect(session.transport.loopStart.value).toBe(0);
  expect(session.transport.loopStop.value).toBe(8 * beat);
  expect(adapter.loopRange).toEqual({ active: true, startBeats: 0, stopBeats: 8 });

  await context.linkEditAndPlay.set(false);
  const link = vi.spyOn(context.linkEditAndPlay, 'set');
  await engine.applyNoteEdit('Change articulation', { kind: 'articulation', pitches: new Map([[engine.getRenderedNotes()[0].id, 46]]) }, adapter.clipBounds);
  expect(link).not.toHaveBeenCalled();
  expect(context.linkEditAndPlay.value).toBe(false);
});

it('keeps edit and play selections unlinked until overlapping adapter writes finish', async () => {
  const { adapter, session, midi, mock } = await setup([46]);
  const context = session.context;
  mock.setValue(context.path, 'link_edit_and_play', true);
  await context.linkEditAndPlay.set(true);
  const other = new LunaAdapter(session);
  onTestFinished(() => other.dispose());
  await other.start();

  const gates = [0, 1].map(() => {
    let open!: () => void, enter!: () => void;
    const opened = new Promise<void>(resolve => { open = resolve; });
    const entered = new Promise<void>(resolve => { enter = resolve; });
    return { open, opened, enter, entered };
  });
  const remove = midi.deleteNotes.bind(midi);
  for (const gate of gates) {
    vi.spyOn(midi, 'deleteNotes').mockImplementationOnce(async notes => {
      gate.enter();
      await gate.opened;
      await remove(notes);
    });
  }
  const edit = (target: LunaAdapter, pitch: number) => target.engine.applyNoteEdit('Change articulation', {
    kind: 'articulation', pitches: new Map([[target.engine.getRenderedNotes()[0].id, pitch]]),
  }, target.clipBounds);
  const first = edit(adapter, 42);
  await gates[0].entered;
  const second = edit(other, 44);
  const settled = Promise.allSettled([first, second]);
  try {
    await gates[1].entered;
    gates[0].open();
    await Promise.allSettled([first]);
    expect(context.linkEditAndPlay.value).toBe(false);
  } finally {
    gates.forEach(gate => gate.open());
    await settled;
  }
  await first;
  expect(context.linkEditAndPlay.value).toBe(true);
});

it('waits for the loop start before writing the stop to LUNA', async () => {
  const { adapter, session } = await setup();
  const { loopStart, loopStop } = session.transport;
  const setStart = loopStart.set.bind(loopStart);
  const stop = vi.spyOn(loopStop, 'set');
  vi.spyOn(loopStart, 'set').mockImplementationOnce(async tick => {
    await setStart(tick);
    expect(stop).not.toHaveBeenCalled();
  });

  await adapter.setLoop(0, 8);
  expect(loopStart.value).toBe(0);
  expect(loopStop.value).toBe(8 * Luna.TICKS_PER_BEAT);
});

it('saves overlapping loop drags in order and keeps the newest range', async () => {
  const { adapter, session } = await setup();
  const { loopStart, loopStop } = session.transport;
  const beat = Luna.TICKS_PER_BEAT;
  const setStart = loopStart.set.bind(loopStart);
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  const start = vi.spyOn(loopStart, 'set').mockImplementationOnce(async tick => {
    await held;
    await setStart(tick);
  });
  const stop = vi.spyOn(loopStop, 'set');

  const first = adapter.setLoop(0, 4);
  await vi.waitFor(() => expect(start).toHaveBeenCalledOnce());
  const newer = [adapter.setLoop(2, 6), adapter.setLoop(4, 8)];
  release();
  await Promise.all([first, ...newer]);
  expect(start.mock.calls).toEqual([[0], [4 * beat]]);
  expect(stop.mock.calls).toEqual([[4 * beat], [8 * beat]]);
  expect(adapter.loopRange).toMatchObject({ startBeats: 4, stopBeats: 8 });
});

it('retries the stop once and follows an empty host loop and later host changes', async () => {
  const { adapter, session, mock } = await setup();
  const beat = Luna.TICKS_PER_BEAT;
  const { loopStop } = session.transport;
  const setStop = loopStop.set.bind(loopStop);
  const stop = vi.spyOn(loopStop, 'set').mockImplementation(async tick => {
    await setStop(tick);
    mock.setValue(session.path, 'loop_stop', beat);
  });

  await adapter.setLoop(1, 9);
  expect(stop).toHaveBeenCalledTimes(2);
  expect(adapter.loopRange).toEqual({ active: false, startBeats: 1, stopBeats: 1 });

  const unsubscribe = adapter.onTransportChange(vi.fn());
  await session.client.settled();
  mock.setValue(session.path, 'loop_start', 2 * beat);
  mock.setValue(session.path, 'loop_stop', 6 * beat);
  mock.setValue(session.path, 'looping', true);
  await mock.settled();
  await session.client.settled();
  expect(adapter.loopRange).toEqual({ active: true, startBeats: 2, stopBeats: 6 });
  unsubscribe();
});

it('seeks in session ticks without moving the subscribed loop range', async () => {
  const { adapter, session } = await setup();
  const transport = session.transport, beat = Luna.TICKS_PER_BEAT;
  const changed = vi.fn();
  const stop = adapter.onTransportChange(changed);
  await transport.setLoop(beat, 5 * beat);
  await transport.looping.set(true);
  await session.client.settled();
  expect(changed).toHaveBeenCalled();
  expect(adapter.loopRange).toEqual({ active: true, startBeats: 1, stopBeats: 5 });
  const seek = vi.spyOn(transport, 'setPlayStart');
  await adapter.seekPlayhead(1.25);
  expect(seek).toHaveBeenCalledWith(Math.round(1.25 * beat));
  expect(adapter.playheadBeats).toBeCloseTo(1.25);
  await adapter.seekPlayhead(-1);
  expect(seek).toHaveBeenLastCalledWith(0);
  expect(adapter.loopRange).toEqual({ active: true, startBeats: 1, stopBeats: 5 });
  stop();
});

it('follows Play From Stop in both directions and tolerates a missing client', async () => {
  const { adapter, session, client, mock } = await setup();
  expect(adapter.playFromStopLocation).toBeUndefined();
  await adapter.setPlayFromStopLocation(true);

  const connected = new LunaAdapter(session, client);
  const changed = vi.fn();
  const stop = connected.onTransportChange(changed);
  await Luna.settle(() => connected.playFromStopLocation === false, 'load preferences');
  await connected.setPlayFromStopLocation(true);
  expect(client.preferences.playFromStopLocation.value).toBe(true);
  changed.mockClear();
  mock.setValue('/preferences', 'play_from_stop_location', false);
  await mock.settled();
  await client.settled();
  expect(changed).toHaveBeenCalled();
  expect(connected.playFromStopLocation).toBe(false);
  stop();
});

it('writes session state as JSON on add and set and still opens legacy objects', async () => {
  const { adapter, session, engine } = await setup([36]);
  const store = session.storage.context('drum-programmer');
  const state = store.value<string>('kit', 'state');
  await engine.setCustomName('articulation:kick', 'First');
  expect(typeof state.value).toBe('string');
  const legacy = JSON.parse(state.value!);
  for (const name of ['Second', 'Third']) {
    await engine.setCustomName('articulation:kick', name);
    expect(JSON.parse(state.value!).doc.customNames['articulation:kick']).toBe(name);
  }
  await adapter.dispose();
  await store.set('kit', 'state', legacy);
  const reopened = new LunaAdapter(session);
  onTestFinished(() => reopened.dispose());
  await reopened.start();
  expect(reopened.engine.document).toEqual(legacy.doc);
});

it('restores canonical timing, IDs and velocities after reopening transformed MIDI', async () => {
  const { adapter, engine, mock, client, midi } = await setup();
  const original = midi.notes.items;
  const id = engine.document.notes[0].id;
  const q = { gridBeats: 0.25, strength: 1, swing: 0 };
  const h = { seed: 4, maxOffsetBeats: 0.02, maxVelocityChange: 12 };
  await engine.setQuantize(q);
  expect(midi.notes.items[0].startTick).toBe(Luna.TICKS_PER_BEAT / 4);
  await engine.setHumanize(h, { kind: 'selection', noteIds: [id] });
  expect(midi.notes.items[0].startTick).not.toBe(Luna.TICKS_PER_BEAT / 4);
  expect(midi.notes.items[0].velocity).toBe(engine.getRenderedNotes()[0].velocity);
  expect(midi.notes.items[1].velocity).toBe(83);
  adapter.dispose();
  await mock.settled();
  const reopened = await Luna.connect({ port_: mock.port() });
  const session = await reopened.session();
  const next = new LunaAdapter(session);
  try {
    await next.start();
    expect(next.engine.document).toEqual(engine.document);
    await next.engine.setQuantize({ ...q, strength: 0 });
    await next.engine.setHumanize({ ...h, maxOffsetBeats: 0, maxVelocityChange: 0 });
    await mock.settled();
    await client.settled();
    expect(midi.notes.items).toMatchObject(original.map(({ startTick, stopTick, velocity, channel }) =>
      ({ startTick, stopTick, velocity, channel })));
  } finally {
    next.dispose();
    await reopened.close();
  }
});

it('defers a matching instrument switch during a save and commits it once', async () => {
  const { engine, mock, track, midi } = await setup([42]);
  await engine.setInitialSourceMap('gm');
  mock.transactions.length = 0;
  const save = engine.setVelocities([{ id: engine.document.notes[0].id, velocity: 95 }]);
  mock.setValue(track.effects.byId('instrument')!.path, 'plugin_name', 'ML Drums');
  await save;
  await vi.waitFor(() => expect(engine.activeMapId).toBe('ml-drums'));
  expect(midi.notes.items).toMatchObject([{ pitch: 66, velocity: 95 }]);
  expect(mock.transactions).toEqual(['begin', 'commit', 'begin', 'commit']);
});

it('restores the source map on first-switch undo without following the still-loaded plugin', async () => {
  const { adapter, engine, mock, session, track, midi } = await setup([42]);
  const original = mock.value(midi.path, 'row_data');
  mock.setValue(track.effects.byId('instrument')!.path, 'plugin_name', 'ML Drums');
  await vi.waitFor(() => expect(adapter.sourceHint).toBe('ml-drums'));
  expect(engine.activeMapId).toBe('gm');
  expect(mock.transactions).toEqual([]);
  await engine.requestMapSwitch(getBuiltInMap('ml-drums')!);
  expect(engine.sourceMapConfirmed).toBe(true);
  mock.setValue(midi.path, 'row_data', original);
  await session.storage.context('drum-programmer').remove('kit', 'state');
  mock.setValue(session.path, 'undo_uid', 'previous');
  await vi.waitFor(() => expect(engine.activeMapId).toBe('gm'));
  expect(engine.pendingPlan).toBeUndefined();
  expect(engine.document.notes[0].articulationId).toBe('hi-hat closed');
  expect(mock.transactions).toEqual(['begin', 'commit']);
});

it('restores the unconfirmed source map when undoing the initial source choice', async () => {
  const { engine, mock, session, midi } = await setup([42]);
  const original = mock.value(midi.path, 'row_data');
  expect(engine.activeMapId).toBe('gm');
  await engine.setInitialSourceMap('ml-drums');
  expect(engine.activeMapId).toBe('ml-drums');
  mock.setValue(midi.path, 'row_data', original);
  await session.storage.context('drum-programmer').remove('kit', 'state');
  mock.setValue(session.path, 'undo_uid', 'previous');
  await vi.waitFor(() => expect(engine.activeMapId).toBe('gm'));
  expect(engine.sourceMapConfirmed).toBe(false);
  expect(engine.document.notes[0].articulationId).toBe('hi-hat closed');
});

it('previews instrument changes and waits for all choices before one remap transaction', async () => {
  const { engine, mock, client, track, midi } = await setup();
  await engine.setInitialSourceMap('gm');
  mock.transactions.length = 0;
  mock.setValue(track.effects.byId('instrument')!.path, 'plugin_name', 'ML Drums');
  await mock.settled();
  await client.settled();
  await vi.waitFor(() => expect(engine.pendingPlan?.targetMapId).toBe('ml-drums'));
  const groups = engine.pendingPlan!.unmatched;
  expect(groups).toMatchObject([{ source: { articulationId: null, originalMidi: 120, channel: 9 } }]);
  expect(mock.transactions).toEqual([]);
  expect(midi.notes.items[0].pitch).toBe(42);
  await engine.applyUnmatchedDecisions([{
    targetMapId: 'ml-drums', source: groups[0].source, decision: { kind: 'mute' },
  }]);
  expect(mock.transactions).toEqual(['begin', 'commit']);
  expect(midi.notes.items).toMatchObject([{ pitch: 66, channel: 9 }, { pitch: 120, muted: true }]);
  expect(engine.document.notes[0].originalMidi).toBe(42);
});

it('uses native note mute for row changes, including multiple solos and new hits', async () => {
  const { adapter, engine, clip, midi } = await setup([36, 38, 42]);
  const mute = vi.spyOn(midi, 'setMuted');
  const remove = vi.spyOn(midi, 'deleteNotes');
  const add = vi.spyOn(clip, 'addNotes');
  const states = () => midi.notes.items.map(n => n.muted);
  await engine.toggleRowSolo(38);
  expect(states()).toEqual([true, false, true]);
  await engine.toggleRowSolo(36);
  expect(engine.rowMix.solo).toEqual([36, 38]);
  expect(states()).toEqual([false, false, true]);
  await engine.toggleRowMute(36);
  expect(states()).toEqual([true, false, true]);
  await engine.toggleRowMute(36);
  await engine.toggleRowSolo(38);
  expect(states()).toEqual([false, true, true]);
  expect(mute).toHaveBeenCalled();
  expect(remove).not.toHaveBeenCalled();
  expect(add).not.toHaveBeenCalled();

  await engine.applyNoteEdit('Draw', { ...stroke, pitch: 38, beats: [3] }, adapter.clipBounds);
  expect(states()).toEqual([false, true, true, true]);
  await engine.clearRowMix();
  expect(engine.document.rowMix).toBeUndefined();
  expect(states()).toEqual([false, false, false, false]);
});

async function flushSync({ mock, client, adapter }: Pick<Awaited<ReturnType<typeof setup>>, 'mock' | 'client' | 'adapter'>) {
  await mock.settled();
  await client.settled();
  await adapter['work'];
}

it('leaves hits added directly in LUNA untouched and derives mute and solo read-only', async () => {
  const ctx = await setup([36, 38]);
  const { engine, clip, midi, mock, session } = ctx;
  await engine.toggleRowMute(36);
  await engine.toggleRowMute(42); // Empty rows keep their stored controls.
  await engine.toggleRowSolo(38);
  const state = session.storage.context('drum-programmer').value('kit', 'state');
  const saved = state.value;
  mock.transactions.length = 0;
  await clip.addNotes([36, 38].map((pitch, i) => ({
    pitch, tick: (i + 3) * Luna.TICKS_PER_BEAT, lengthTicks: 1000, velocity: 83,
  })));
  await flushSync(ctx);
  expect(mock.transactions).toEqual([]);
  const flags = [true, false, false, false];
  expect(midi.notes.items.map(n => n.muted)).toEqual(flags);
  expect(engine.rowMix).toEqual({ muted: [42], solo: [] });
  expect(engine.getRenderedNotes().map(n => n.muted)).toEqual(flags);
  const reopened = new LunaAdapter(session);
  onTestFinished(() => reopened.dispose());
  await reopened.start();
  expect(reopened.engine.rowMix).toEqual({ muted: [42], solo: [] });
  expect(reopened.engine.getRenderedNotes().map(n => n.muted)).toEqual(flags);
  expect(mock.transactions).toEqual([]);
  expect(state.value).toEqual(saved);
  await engine.toggleRowMute(36);
  await engine.toggleRowMute(36);
  expect(midi.notes.items.map(n => n.muted)).toEqual(flags);
});

it.each(['restored storage', 'multiple chunks', 'reopened window', 'Mute Selection'])(
  'keeps late row mute undo and redo read-only with %s', async scenario => {
    const ctx = await setup([36, 36]);
    const { mock, session, midi } = ctx;
    const path = session.storage.context('drum-programmer').path + '/kit';
    const data = () => mock.value(midi.path, 'row_data');
    const individual = scenario === 'Mute Selection';
    await ctx.engine.setInitialSourceMap('gm');
    const before = mock.value(path, 'state');
    const unmuted = data();
    if (individual || scenario === 'multiple chunks') {
      await midi.setMuted([midi.notes.items[0]], true);
      await flushSync(ctx);
    }
    const partial = data();
    if (scenario === 'multiple chunks') {
      mock.setValue(midi.path, 'row_data', unmuted);
      await flushSync(ctx);
    }
    await ctx.engine.toggleRowMute(36);
    const after = mock.value(path, 'state'), muted = data();
    if (scenario === 'reopened window') {
      await ctx.adapter.dispose();
      ctx.adapter = new LunaAdapter(session);
      onTestFinished(() => ctx.adapter.dispose());
      await ctx.adapter.start();
    }
    const engine = ctx.adapter.engine;
    expect(engine.rowMix.muted).toEqual([36]);
    mock.transactions.length = 0;

    // MockEngine doesn't replay transactions. Storage can still describe the muted row.
    async function history(undo: boolean, state: unknown) {
      mock.setValue(session.path, 'can_redo', undo);
      mock.setValue(session.path, 'undo_uid', undo ? 'before-mute' : 'after-mute');
      mock.setValue(path, 'state', state);
      await flushSync(ctx);
    }
    async function restore(rows: unknown, flags: boolean[]) {
      mock.setValue(midi.path, 'row_data', rows);
      await flushSync(ctx);
      expect(mock.transactions).toEqual([]);
      expect(midi.notes.items.map(n => n.muted)).toEqual(flags);
      expect(engine.getRenderedNotes().map(n => n.muted)).toEqual(flags);
      expect(engine.rowMix.muted).toEqual(flags.every(Boolean) ? [36] : []);
    }

    await history(true, scenario === 'restored storage' ? before : after);
    if (scenario === 'multiple chunks') await restore(partial, [true, false]);
    await restore(individual ? partial : unmuted, [individual, false]);
    expect(engine.document.notes.map(n => n.userMuted)).toEqual([individual, false]);
    await history(false, after);
    expect(engine.hasRowMix).toBe(false);
    if (scenario === 'multiple chunks') await restore(partial, [true, false]);
    await restore(muted, [true, true]);
    await engine.clearRowMix();
    expect(midi.notes.items.map(n => n.muted)).toEqual([individual, false]);
  });

it('preserves user and remap mutes while MIDI export ignores the row mix', async () => {
  const { engine, midi, mock, client, session } = await setup([42, 36, 120]);
  await midi.setMuted([midi.notes.items[1]], true);
  await mock.settled();
  await client.settled();
  await vi.waitFor(() => expect(engine.document.notes[1].userMuted).toBe(true));
  await engine.toggleRowMute(42);
  await engine.setInitialSourceMap('gm');
  const target = getBuiltInMap('ml-drums')!;
  const [group] = await engine.requestMapSwitch(target);
  await engine.applyUnmatchedDecisions([{
    targetMapId: target.id, source: group.source, decision: { kind: 'mute' },
  }]);
  const reopened = new LunaAdapter(session);
  onTestFinished(() => reopened.dispose());
  await reopened.start();
  expect(reopened.engine.rowMix.muted).toEqual([66]);
  const notes = reopened.engine.getRenderedNotes();
  expect(notes.map(n => n.muted)).toEqual([true, true, true]);
  expect(notes.map(n => n.ownMuted)).toEqual([false, true, true]);
  expect(buildMidiFile({ notes, sourceMap: target, trackName: 'Kit' }).exportedCount).toBe(1);
  await reopened.engine.clearRowMix();
  expect(midi.notes.items.map(n => n.muted)).toEqual([false, true, true]);
});

it('redirects mapped rows, drops unmatched rows and keeps unmapped pitches', async () => {
  const { engine } = await setup([38]);
  await engine.setInitialSourceMap('gm');
  await engine.toggleRowSolo(38);
  await engine.toggleRowMute(42);
  await engine.toggleRowMute(120);
  const target = { ...engine.activeMap, id: 'empty', entries: [] };
  const [group] = await engine.requestMapSwitch(target);
  await engine.applyUnmatchedDecisions([{
    targetMapId: target.id, source: group.source, decision: { kind: 'redirect', midi: 60 },
  }]);
  expect(engine.rowMix).toEqual({ muted: [120], solo: [60] });
});

it('keeps user mutes through moves and recovers from a failed replacement', async () => {
  const { engine, mock, client, midi } = await setup();
  await midi.setMuted([midi.notes.items[0]], true);
  await mock.settled();
  await client.settled();
  await vi.waitFor(() => expect(engine.document.notes[0].userMuted).toBe(true));
  const { id } = engine.document.notes[0];
  await engine.moveNotes([id], 0.25);
  const saved = engine.document;
  mock.fail('/sessions/s/add_midi', 'uasrv.invalid_value', 1);
  await expect(engine.moveNotes([id], 0.25)).rejects.toThrow();
  expect(engine.document).toEqual(saved);
  expect(midi.notes.items[0]).toMatchObject({ startTick: Math.round(0.55 * Luna.TICKS_PER_BEAT), muted: true });
});

it('follows focus and ignores the previous instrument after a track switch', async () => {
  const { engine, mock, client, track } = await setup();
  await engine.requestMapSwitch(getBuiltInMap('sd3')!);
  expect(engine.pendingPlan?.unmatched).toHaveLength(1);
  mock.addTrack('s', 'other', { trackType: 'instrument' });
  mock.selectTrack('s', 'other');
  await mock.settled();
  await client.settled();
  await vi.waitFor(() => expect(engine.document.trackId).toBe('other'));
  mock.setValue(track.effects.byId('instrument')!.path, 'plugin_name', 'ML Drums');
  await mock.settled();
  await client.settled();
  expect(engine.pendingPlan).toBeUndefined();
  expect(engine.document.notes).toEqual([]);
});

it('follows restored revisions and a silent first-edit undo', async () => {
  const { engine, session, mock, midi } = await setup();
  const store = session.storage.context('drum-programmer');
  const original = mock.value(midi.path, 'row_data');
  const q = { gridBeats: 0.25, strength: 1, swing: 0 };
  await engine.setQuantize(q);
  const saved = store.value('kit', 'state').value;
  const quantized = mock.value(midi.path, 'row_data');
  const doc = engine.document;
  await engine.setQuantize({ ...q, strength: 0 });

  // MockEngine does not replay MIDI or storage transactions.
  mock.setValue(midi.path, 'row_data', quantized);
  await store.set('kit', 'state', saved);
  await vi.waitFor(() => expect(engine.document).toEqual(doc));
  const peer = await Luna.connect({ port_: mock.port() });
  await (await peer.session()).storage.context(store.name).remove('kit', 'state');
  await peer.close();
  mock.setValue(midi.path, 'row_data', original);
  mock.setValue(session.path, 'undo_uid', 'earlier');
  await vi.waitFor(() => expect(engine.document.transforms).toEqual([]));
  mock.setValue(midi.path, 'row_data', quantized);
  await store.add('kit', 'state', saved);
  await vi.waitFor(() => expect(engine.document).toEqual(doc));
});

it('releases auditions on their original tracks, including pending starts at disposal', async () => {
  const { adapter, engine, mock } = await setup();
  const send = vi.spyOn(Luna.SendMidi.prototype, 'sendMidiNote').mockResolvedValue(undefined);
  onTestFinished(() => send.mockRestore());
  await adapter.audition(36, 90, true);
  await adapter.audition(38, 90, true);
  mock.addTrack('s', 'other', { trackType: 'instrument' });
  mock.selectTrack('s', 'other');
  await vi.waitFor(() => expect(engine.document.trackId).toBe('other'));
  await adapter.audition(36, 0, false);
  expect(send).toHaveBeenLastCalledWith('s', 'kit', 36, 0, false);

  let finish!: () => void;
  send.mockReturnValueOnce(new Promise<void>(resolve => { finish = resolve; }));
  const start = adapter.audition(42, 90, true);
  const disposed = adapter.dispose();
  await Promise.resolve();
  expect(send).not.toHaveBeenCalledWith('s', 'other', 42, 0, false);
  finish();
  await Promise.all([start, disposed]);
  expect(send).toHaveBeenCalledWith('s', 'kit', 38, 0, false);
  expect(send).toHaveBeenCalledWith('s', 'other', 42, 0, false);
});

it('reopens a reset instrument name without reviving cached overrides or editing MIDI', async () => {
  const { adapter, engine, mock, session, midi } = await setup([36]);
  const original = midi.notes.items[0];
  await engine.setCustomName('articulation:kick', 'Main');
  expect(engine.document.customNames).toEqual({ 'articulation:kick': 'Main' });
  await engine.setCustomName('articulation:kick', '');
  await adapter.dispose();
  await mock.settled();
  const reopened = new LunaAdapter(session);
  onTestFinished(() => reopened.dispose());
  await reopened.start();
  expect(reopened.engine.document.customNames).toEqual({});
  expect(midi.notes.items[0]).toEqual(original);
});

it('humanizes complete notes without rewriting a note that has no note-off', async () => {
  const { engine, midi } = await setup([36, 42], true);
  const [kick, hat, incomplete] = midi.notes.items;
  expect(incomplete.stopTick).toBeUndefined();
  await engine.setHumanize({ seed: 4, maxOffsetBeats: 0.02, maxVelocityChange: 0 });
  const notes = midi.notes.items;
  expect(notes[0].startTick).not.toBe(kick.startTick);
  expect(notes[1].startTick).not.toBe(hat.startTick);
  expect(notes[2]).toEqual(incomplete);
});

it('keeps an incomplete hit at its MIDI pitch and tick across remapping and quantizing', async () => {
  const { engine, midi } = await setup([36], true);
  const hit = midi.notes.items[1];
  const map = engine.activeMap;
  map.id = 'shifted';
  map.entries.find(entry => entry.midi === hit.pitch)!.midi = 90;
  await engine.requestMapSwitch(map);
  await engine.setQuantize({ gridBeats: 1.5, strength: 1, swing: 0 });
  expect(engine.getRenderedNotes()[1]).toMatchObject({ tick: hit.startTick, pitch: hit.pitch });
});

it('ignores temporary selection pushes while writing and resumes after the edit', async () => {
  const { adapter, session, engine, mock, client, track } = await setup([36]);
  const refresh = vi.fn();
  onTestFinished(adapter.subscribeView(refresh, vi.fn()));
  const transaction = session.transaction.bind(session);
  vi.spyOn(session, 'transaction').mockImplementationOnce(async (name, run) => {
    const path = session.context.path;
    mock.setValue(path, 'selection_start', 10);
    mock.setValue(path, 'selection_stop', 20);
    mock.setValue(path, 'selection_tracks', [track.id]);
    mock.setValue(path, 'selection_playlists', [session.playlistFor(track)!.id]);
    await mock.settled();
    await client.settled();
    expect(session.context.selectionStart.value).toBe(10);
    expect(refresh).not.toHaveBeenCalled();
    return transaction(name, run);
  });
  const pitches = new Map([[engine.document.notes[0].id, 38]]);
  await engine.applyNoteEdit('Change articulation', { kind: 'articulation', pitches }, adapter.clipBounds);
  expect(refresh).toHaveBeenCalled();
  refresh.mockClear();
  mock.setValue(session.context.path, 'selection_start', 15);
  await mock.settled();
  await client.settled();
  expect(refresh).toHaveBeenCalled();
});

it('matches timeline clips by playlist first, then track, excluding the stop boundary', async () => {
  const { adapter, session, track, mock, client } = await setup();
  const lane = session.playlistFor(track)!;
  const clip = lane.clips.items[0];
  const path = session.context.path;
  mock.setValue(path, 'selection_start', 0);
  mock.setValue(path, 'selection_stop', Luna.TICKS_PER_BEAT);
  mock.setValue(path, 'selection_tracks', [track.id]);
  await mock.settled();
  await client.settled();
  expect(adapter.selectedClipIds).toEqual([clip.id]);
  mock.setValue(path, 'selection_playlists', ['other']);
  await mock.settled();
  await client.settled();
  expect(adapter.selectedClipIds).toEqual([]);
  mock.setValue(path, 'selection_playlists', [lane.id]);
  mock.setValue(path, 'selection_stop', clip.stop.value! + 1);
  mock.setValue(path, 'selection_start', clip.stop.value);
  await mock.settled();
  await client.settled();
  expect(adapter.selectedClipIds).toEqual([]);
});

it('duplicates live MIDI into separate variant records and restores edits on rapid switches', async () => {
  const { adapter, engine, session, track, midi } = await setup([42], true);
  const store = session.storage.context('drum-programmer.variants');
  const original = engine.document;
  const changed = vi.fn();
  const stop = adapter.onVariantsChange(changed);
  const created = await adapter.createVariant();
  const [first, second] = adapter.variants;
  expect(adapter.variants.map(v => v.name)).toEqual(['V1', 'V2']);
  expect(created).toEqual(second);
  expect(adapter.activeVariantId).toBe(second.id);
  expect(new Set(store.records.value)).toEqual(new Set(['active:kit', 'kit:' + first.id, 'kit:' + second.id]));
  expect(store.value('active:kit', 'active').value).toBe(JSON.stringify({ id: second.id }));
  for (const v of [first, second]) {
    const raw = store.value<string>('kit:' + v.id, 'variant').value!;
    expect(typeof raw).toBe('string');
    expect(JSON.parse(raw).doc).toEqual(original);
  }
  await engine.setQuantize({ gridBeats: 0.25, strength: 1, swing: 0 });
  await engine.setVelocities([{ id: original.notes[1].id, velocity: 65 }]);
  await engine.setCustomName('42', 'Hat');
  const clip = session.playlistFor(track)!.clips.items[0];
  await clip.addNotes([{ pitch: 36, tick: 3 * Luna.TICKS_PER_BEAT, lengthTicks: 120, velocity: 90 }]);
  await vi.waitFor(() => expect(midi.notes.items).toHaveLength(3));
  await midi.setMuted([midi.notes.items[2]], true);
  await vi.waitFor(() => expect(engine.document.notes[2]?.userMuted).toBe(true));
  const edited = engine.document;
  changed.mockClear();
  await adapter.switchVariant(first.id);
  expect(changed).toHaveBeenCalled();
  stop();
  expect(engine.transforms).toEqual([]);
  expect(engine.customNames).toEqual({});
  expect(midi.notes.items).toHaveLength(2);
  expect(midi.notes.items[0].startTick).toBe(0.3 * Luna.TICKS_PER_BEAT);
  expect(midi.notes.items[1].velocity).toBe(83);
  await Promise.all([second, first, second].map(v => adapter.switchVariant(v.id)));
  expect(adapter.activeVariantId).toBe(second.id);
  expect(engine.transforms).toEqual(edited.transforms);
  expect(engine.customNames).toEqual(edited.customNames);
  expect(midi.notes.items[0].startTick).toBe(Luna.TICKS_PER_BEAT / 4);
  expect(midi.notes.items[1].velocity).toBe(65);
  expect(midi.notes.items[2]).toMatchObject({ pitch: 36, muted: true });
});

async function overlappingClips(startTick = 0) {
  const kit = await setup([36, 36]);
  const { mock, session, track, adapter, clip } = kit;
  const lane = session.playlistFor(track)!;
  const id = mock.addMidiClip('s', 'kit', { startTick, stopTick: clip.stop.value });
  mock.setValue(lane.path + '/clips/' + id, 'layer', 1);
  await vi.waitFor(() => expect(adapter.clipBounds.get(id)?.layer).toBe(1));
  return { ...kit, upper: lane.clips.byId(id)! };
}

function watchWrites(session: Luna.Session, clips: Luna.Clip[]) {
  const writes = [vi.spyOn(session, 'transaction'), vi.spyOn(session.context.linkEditAndPlay, 'set'),
    ...clips.flatMap(c => [vi.spyOn(c, 'addNotes'), vi.spyOn(c.midi, 'deleteNotes'),
      vi.spyOn(c.midi, 'setMuted'), vi.spyOn(c.midi, 'setVelocities')])];
  return () => { for (const write of writes) expect(write).not.toHaveBeenCalled(); };
}

it('mutes covered hits but refuses Clear Mute/Solo across clips until the upper clip moves', async () => {
  const { adapter, engine, mock, session, clip, midi, upper } = await overlappingClips();
  const drawn = await engine.applyNoteEdit('Draw', { ...stroke, beats: [2, 3] }, adapter.clipBounds);
  expect(upper.midi.notes.items).toHaveLength(2);
  await engine.applyNoteEdit('Erase', { kind: 'delete', noteIds: [drawn.selected![0]] }, adapter.clipBounds);
  expect(upper.midi.notes.items).toHaveLength(1);
  await engine.toggleRowMute(36);
  const notes = () => [...midi.notes.items, ...upper.midi.notes.items];
  expect(notes().map(n => n.muted)).toEqual([true, true, true]);
  const before = structuredClone(notes());
  const doc = engine.document;
  const noWrites = watchWrites(session, [clip, upper]);
  await expect(engine.clearRowMix()).rejects.toThrow(/cannot unmute.*Move the covering clip aside in LUNA and try again/);
  noWrites();
  expect(notes()).toEqual(before);
  expect(engine.document).toEqual(doc);
  expect(engine.rowMix.muted).toEqual([36]);

  mock.setValue(upper.path, 'stop', 2 * clip.stop.value!);
  mock.setValue(upper.path, 'start', clip.stop.value!);
  await mock.settled();
  await session.client.settled();
  await engine.clearRowMix();
  expect(notes().map(n => n.muted)).toEqual([false, false, false]);
  expect(engine.hasRowMix).toBe(false);
});

it('refuses a mixed deletion in one lower clip before writing either hit', async () => {
  const { engine, adapter, session, clip, midi, upper } = await overlappingClips(Luna.TICKS_PER_BEAT);
  const [exposed, covered] = engine.document.notes.map(n => n.id);
  await engine.setVelocities([{ id: covered, velocity: 70 }]);
  expect(midi.notes.items[1].velocity).toBe(70);
  const before = structuredClone(midi.notes.items);
  const noWrites = watchWrites(session, [clip, upper]);
  const erase = (noteIds: string[]) => engine.applyNoteEdit('Erase', { kind: 'delete', noteIds }, adapter.clipBounds);
  await expect(erase([exposed, covered])).rejects.toThrow(/cannot delete.*Move the covering clip aside/);
  noWrites();
  expect(midi.notes.items).toEqual(before);
  await erase([exposed]);
  expect(midi.notes.items).toEqual([before[1]]);
});

it('aborts a variant switch if focus moves while saving the current variant', async () => {
  const { adapter, engine, mock, session, clip, midi } = await setup([36]);
  await adapter.createVariant();
  await engine.setVelocities([{ id: engine.document.notes[0].id, velocity: 70 }]);
  const store = session.storage.context('drum-programmer.variants');
  const save = store.set.bind(store);
  vi.spyOn(store, 'set').mockImplementationOnce(async (...args) => {
    await save(...args);
    mock.addTrack('s', 'other', { trackType: 'instrument' });
    mock.selectTrack('s', 'other');
    await mock.settled();
    await session.client.settled();
  });
  const noWrites = watchWrites(session, [clip]);
  await expect(adapter.switchVariant(adapter.variants[0].id)).rejects.toThrow('Track changed, retry the edit');
  noWrites();
  expect(midi.notes.items[0].velocity).toBe(70);
});

it('refuses a variant switch and nudge before deleting hits under a higher MIDI clip', async () => {
  const { adapter, engine, session, mock, clip, midi } = await setup([36], false, { settleTimeoutMs: 0 });
  const beat = Luna.TICKS_PER_BEAT;
  const upper = mock.addMidiClip('s', 'kit', { startTick: clip.start.value, stopTick: clip.stop.value });
  mock.setValue(session.playlists.byId(adapter.playlistId!)!.path + '/clips/' + upper, 'layer', 1);
  for (let i = 1; i <= 5; i++) mock.addMidiClip('s', 'kit', { startTick: i * 4 * beat });
  await vi.waitFor(() => {
    expect(adapter.clipBounds.size).toBe(7);
    expect(adapter.clipBounds.get(upper)?.layer).toBe(1);
  });
  await adapter.createVariant();
  const [older, active] = adapter.variants;
  await clip.addNotes([66, 42].map(pitch => ({ pitch, tick: beat / 4, lengthTicks: 120, velocity: 90 })));
  await vi.waitFor(() => expect(engine.document.notes).toHaveLength(3));
  const hit = engine.document.notes.find(n => n.originalMidi === 66)!;
  const before = [...midi.notes.items];
  // Live LUNA silently ignores clear on this fully covered clip.
  vi.spyOn(midi, 'deleteNotes').mockResolvedValue(undefined);
  const transaction = vi.spyOn(session, 'transaction');
  const refusal = /cannot delete.*covered by a higher MIDI clip/i;
  await expect(adapter.switchVariant(older.id)).rejects.toThrow(refusal);
  expect(adapter.activeVariantId).toBe(active.id);
  expect(midi.notes.items).toEqual(before);
  await expect(engine.moveNotes([hit.id], 0.25)).rejects.toThrow(refusal);
  expect(midi.notes.items).toEqual(before);
  expect(transaction).not.toHaveBeenCalled();
});

it('skips deleted clips and leaves new clips untouched when restoring a variant', async () => {
  const { adapter, mock, session, track, engine } = await setup();
  const lane = session.playlistFor(track)!;
  await adapter.createVariant();
  const id = mock.addMidiClip('s', 'kit', { startTick: 4 * Luna.TICKS_PER_BEAT });
  mock.removeNode(lane.clips.items[0].path);
  await mock.settled();
  await session.client.settled();
  const clip = lane.clips.byId(id)!;
  await clip.addNotes([{ pitch: 36, velocity: 91, tick: 0, lengthTicks: 120 }]);
  await vi.waitFor(() => expect(engine.document.notes.map(n => n.clipId)).toEqual([id]));
  const before = clip.midi.notes.items;
  await adapter.switchVariant(adapter.variants[0].id);
  expect(clip.midi.notes.items).toEqual(before);
  expect(engine.document.notes.map(n => n.clipId)).toEqual([id]);
});

it('renames, duplicates and deletes variants without overwriting the remaining take', async () => {
  const { adapter, engine, midi } = await setup([42]);
  await adapter.createVariant();
  const [first, second] = adapter.variants;
  await adapter.renameVariant(first.id, ' Original ');
  await adapter.renameVariant(first.id, ' ');
  expect(adapter.variants[0].name).toBe('Original');
  await engine.setVelocities([{ id: engine.document.notes[0].id, velocity: 61 }]);
  const third = await adapter.createVariant();
  expect(third?.name).toBe('V1');
  await adapter.deleteVariant(third!.id);
  expect(adapter.activeVariantId).toBe(second.id);
  expect(midi.notes.items[0].velocity).toBe(61);
  await adapter.deleteVariant(second.id);
  expect(adapter.activeVariantId).toBe(first.id);
  expect(midi.notes.items[0].velocity).toBe(83);
  await adapter.deleteVariant(first.id);
  expect(adapter.variants).toEqual([]);
  expect(adapter.activeVariantId).toBeNull();
});

it('saves version notes and ratings separately from live MIDI snapshots', async () => {
  const { adapter, session } = await setup([42]);
  await adapter.createVariant();
  const [first, second] = adapter.variants;
  const store = session.storage.context('drum-programmer.variants');
  const snapshot = store.value('kit:' + second.id, 'variant');
  const before = snapshot.value;
  await adapter.updateVariantMeta(second.id, { notes: 'Tighter hats' });
  await adapter.updateVariantMeta(second.id, { rating: 4 });
  expect(snapshot.value).toBe(before);
  expect(adapter.variants[1]).toMatchObject({ notes: 'Tighter hats', rating: 4 });
  await adapter.switchVariant(first.id);
  expect(JSON.parse(String(snapshot.value))).not.toHaveProperty('rating');
  await adapter.updateVariantMeta(second.id, { rating: 0 });
  expect(adapter.variants[1]).toMatchObject({ notes: 'Tighter hats', rating: 0 });
  await Promise.all([
    adapter.updateVariantMeta(second.id, { notes: 'Looser kick' }),
    adapter.updateVariantMeta(second.id, { rating: 5 }),
  ]);
  expect(adapter.variants[1]).toMatchObject({ notes: 'Looser kick', rating: 5 });
});

it('keeps a newer snapshot saved by another window while renaming a variant', async () => {
  const { adapter, engine, session } = await setup([42]);
  const other = new LunaAdapter(session);
  onTestFinished(() => other.dispose());
  await other.start();
  await adapter.createVariant();
  const [first, second] = adapter.variants;
  await adapter.switchVariant(first.id);
  const store = session.storage.context('drum-programmer.variants');
  // Hold the rename's write until the other window has saved the edited take.
  let release!: () => void;
  const gate = new Promise<void>(resolve => release = resolve);
  let held = false;
  for (const method of ['add', 'set'] as const) {
    const original = store[method].bind(store);
    vi.spyOn(store, method).mockImplementation(async (record: string, field: string, value?: unknown) => {
      if (!held && record === 'kit:' + first.id) { held = true; await gate; }
      return original(record, field, value);
    });
  }
  const renaming = other.renameVariant(first.id, 'Renamed');
  await vi.waitFor(() => expect(held).toBe(true));
  await engine.setVelocities([{ id: engine.document.notes[0].id, velocity: 61 }]);
  await adapter.switchVariant(second.id);
  release();
  await renaming;
  expect(adapter.variants[0].name).toBe('Renamed');
  await adapter.switchVariant(first.id);
  expect(engine.document.notes[0].baseVelocity).toBe(61);
});

it('renders restored variant velocities exactly when clips were added or deleted', async () => {
  const { adapter, engine, session, track, mock } = await setup([42]);
  const lane = session.playlistFor(track)!;
  const velocities = () => lane.clips.items.flatMap(c => c.midi.notes.items.map(n => n.velocity)).sort((a, b) => a - b);
  const rendered = () => engine.getRenderedNotes().map(n => n.velocity).sort((a, b) => a - b);
  await engine.setVelocities([{ id: engine.document.notes[0].id, velocity: 80 }]);
  await engine.setHumanize({ seed: 1, maxOffsetBeats: 0, maxVelocityChange: -30 });
  await adapter.createVariant();
  const [added] = adapter.variants;
  const id = mock.addMidiClip('s', 'kit', { startTick: 4 * Luna.TICKS_PER_BEAT });
  await mock.settled();
  await session.client.settled();
  await lane.clips.byId(id)!.addNotes([{ pitch: 36, velocity: 120, tick: 0, lengthTicks: 120 }]);
  await vi.waitFor(() => expect(engine.document.notes).toHaveLength(2));
  await adapter.switchVariant(added.id);
  expect(velocities()).toEqual([80, 120]);
  expect(rendered()).toEqual([80, 120]);

  // Two hits pulled to their mean of 100 by negative Humanize Vel.
  await engine.setHumanize({ seed: 1, maxOffsetBeats: 0, maxVelocityChange: 0 });
  const hit = engine.document.notes.find(n => n.clipId !== id)!;
  await engine.setVelocities([{ id: hit.id, velocity: 80 }]);
  await engine.setHumanize({ seed: 1, maxOffsetBeats: 0, maxVelocityChange: -30 });
  expect(velocities()).toEqual([100, 100]);
  const saved = await adapter.createVariant();
  // Leave the saved take inactive so deleting the clip cannot overwrite it.
  await adapter.switchVariant(added.id);
  mock.removeNode(lane.clips.byId(id)!.path);
  await mock.settled();
  await vi.waitFor(() => expect(engine.document.notes).toHaveLength(1));
  await adapter.switchVariant(saved!.id);
  expect(velocities()).toEqual([100]);
  expect(rendered()).toEqual([100]);
});

it.each([
  ['shortens overlapping hits', { lengthTicks: 12 }],
  ['normalizes channel 10', { channel: 0 }],
] as const)('closes the unmatched panel when LUNA %s', async (_, change) => {
  const { engine, clip, midi } = await setup([120]);
  const add = clip.addNotes.bind(clip);
  vi.spyOn(clip, 'addNotes').mockImplementationOnce(notes => add(notes.map(n => ({ ...n, ...change }))));
  const target = getBuiltInMap('ml-drums')!;
  const [group] = await engine.requestMapSwitch(target);
  await engine.applyUnmatchedDecisions([{
    targetMapId: target.id, source: group.source, decision: { kind: 'redirect', midi: 66 },
  }]);
  expect(engine.pendingPlan).toBeUndefined();
  const [hit] = midi.notes.items;
  expect(hit).toMatchObject({ pitch: 66, velocity: 83, channel: 'channel' in change ? 0 : 9 });
  expect(hit.stopTick! - hit.startTick).toBe('lengthTicks' in change ? 12 : 1000);
});

it('accepts a redirect coalesced with a simultaneous hit at the same pitch', async () => {
  const { engine, clip, midi } = await setup([42, 120]);
  const [, second] = engine.document.notes;
  await engine.moveNotes([second.id], -1);
  const add = clip.addNotes.bind(clip);
  vi.spyOn(clip, 'addNotes').mockImplementationOnce(notes => {
    expect(notes).toHaveLength(2);
    expect(notes[0].tick).toBe(notes[1].tick);
    return add(notes.slice(0, 1));
  });
  const target = getBuiltInMap('ml-drums')!;
  const [group] = await engine.requestMapSwitch(target);
  await engine.applyUnmatchedDecisions([{
    targetMapId: target.id, source: group.source, decision: { kind: 'redirect', midi: 66 },
  }]);
  expect(engine.pendingPlan).toBeUndefined();
  expect(midi.notes.items).toMatchObject([{ pitch: 66 }]);
});

it('keeps only live hits in the document after a move merges two notes', async () => {
  const { engine, clip, midi } = await setup([42, 42], true);
  const [first, second, incomplete] = engine.document.notes;
  vi.spyOn(clip, 'addNotes').mockResolvedValueOnce(undefined);
  await engine.moveNotes([second.id], -1);
  expect(midi.notes.items).toMatchObject([{ pitch: 42 }, { pitch: 38 }]);
  expect(engine.document.notes).toMatchObject([{ id: first.id }, { id: incomplete.id, durationBeats: 0 }]);
});

it('accepts a velocity edit when the first post-commit refresh still shows the old velocity', async () => {
  const { engine, midi } = await setup([42]);
  const before = midi.notes.items.map(note => ({ ...note }));
  const calls = vi.spyOn(midi, 'refresh').mockImplementationOnce(async () => {
    vi.spyOn(midi.notes, 'items', 'get').mockReturnValueOnce(before);
  });
  await engine.setVelocities([{ id: engine.document.notes[0].id, velocity: 96 }]);
  expect(calls).toHaveBeenCalledTimes(2);
  expect(midi.notes.items[0].velocity).toBe(96);
});

it('rolls back a silently dropped replacement at a distinct tick', async () => {
  const { engine, clip, midi } = await setup([42, 42], false, { settleTimeoutMs: 20 });
  const saved = engine.document;
  const ticks = midi.notes.items.map(n => n.startTick);
  vi.spyOn(clip, 'addNotes').mockResolvedValueOnce(undefined);
  await expect(engine.moveNotes([saved.notes[0].id], 0.25)).rejects.toThrow(
    'LUNA did not apply the MIDI edit (Move notes): 1 expected note position(s) missing; first: clip 1, MIDI 42 at clip beat 0.55');
  expect(engine.document).toEqual(saved);
  expect(midi.notes.items.map(n => n.startTick)).toEqual(ticks);
});

it.each(['keep', 'redirect', 'mute'] as const)('remaps notes before a trimmed clip start when unmatched hits are set to %s', async kind => {
  const { engine, midi, mock } = await setup([48, 39], false, { settleTimeoutMs: 20 }, [48, 52, 39]);
  await engine.setInitialSourceMap('gm');
  const original = midi.notes.items.map(n => ({ ...n }));
  expect(original.filter(n => n.startTick < 0)).toHaveLength(3);
  const target = parseMlDrumsMpreset(
    '<root presetName="Imported kit">' +
    '<PARAM id="midikey___0Kick1Key" value="36"/>' +
    '<PARAM id="midikey___0RackTom21Key" value="47"/>' +
    '<PARAM id="midikey___0Splash11Key" value="50"/>' +
    '</root>', { id: 'imported' });
  const groups = await engine.requestMapSwitch(target);
  expect(groups.length).toBeGreaterThan(0);
  await engine.applyUnmatchedDecisions(groups.map(group => ({
    targetMapId: target.id, source: group.source,
    decision: kind === 'redirect' ? { kind, midi: 50 } : { kind },
  })));
  const expected = original.map(n => ({
    startTick: n.startTick, velocity: n.velocity,
    pitch: n.pitch === 48 ? 47 : n.pitch === 36 ? 36 : kind === 'redirect' ? 50 : n.pitch,
    muted: kind === 'mute' && n.pitch !== 48 && n.pitch !== 36,
  }));
  expect(midi.notes.items).toMatchObject(expected);
  if (kind !== 'redirect') {
    const kept = original.find(n => n.pitch === 52)!;
    expect(midi.notes.items.find(n => n.startTick === kept.startTick)?.rowid).toBe(kept.rowid);
  }
  expect(engine.activeMapId).toBe('imported');

  await mock.settled();
  const tom = engine.getRenderedNotes().find(n => n.pitch === 47)!;
  await engine.setVelocities([{ id: tom.id, velocity: 100 }]);
  expect(midi.notes.items.map(n => n.startTick)).toEqual(original.map(n => n.startTick));

  const hidden = engine.getRenderedNotes().find(n => n.startBeats < 0)!;
  await engine.moveNotes([hidden.id], 0.125);
  expect(midi.notes.items.some(n => n.startTick === Math.round((hidden.startBeats + 0.125) * Luna.TICKS_PER_BEAT)
    && n.pitch === hidden.pitch)).toBe(true);
});

it('paints once, selects collisions and deletes visible hits without losing split or incomplete notes', async () => {
  const { adapter, engine, mock, midi, clip } = await setup([36], true, undefined, [36]);
  const bounds = adapter.clipBounds;
  const { absoluteStart, lengthBeats } = bounds.get(clip.id)!;
  const beats = [0.3, 0.5, 0.5, lengthBeats - 0.125].map(b => absoluteStart + b);
  mock.transactions.length = 0;
  const edit = { kind: 'insert' as const, beats, pitch: 36, velocity: 102, durationBeats: 0.25 };
  const result = await engine.applyNoteEdit('Paint', edit, bounds);
  expect(result.selected).toHaveLength(3);
  expect(engine.getRenderedNotes().at(-1)).toMatchObject({
    durationBeats: 0.125, channel: 9, velocity: 102, manualTiming: true, manualVelocity: true,
  });
  await engine.applyNoteEdit('Repeat', edit, bounds);
  expect(mock.transactions).toEqual(['begin', 'commit']);
  const noteIds = engine.document.notes.map(n => n.id);
  const deleted = await engine.applyNoteEdit('Erase', { kind: 'delete', noteIds }, bounds);
  expect(deleted.skipped).toBe(2);
  expect(midi.notes.items.map(n => n.startTick).sort((a, b) => a - b))
    .toEqual([-0.5 * Luna.TICKS_PER_BEAT, 2 * Luna.TICKS_PER_BEAT]);
  expect(mock.transactions).toEqual(['begin', 'commit', 'begin', 'commit']);
});

it('calculates timed nudges through the tempo map at the selected position', async () => {
  const { adapter, session } = await setup();
  const beat = Luna.TICKS_PER_BEAT;
  expect(adapter.timedNudge(1, 1)).toBeCloseTo(0.02, 8);
  await session.musical.setTempo(60, 2 * beat);
  await session.client.settled();
  const timeline = session.musical.timeline;
  await vi.waitFor(() => expect(timeline.tempoAt(2 * beat)).toBe(60));
  expect(adapter.bpm).toBe(120);
  expect(adapter.timedNudge(3, 1)).toBeCloseTo(0.01, 8);
  expect(adapter.timedNudge(2, -1)).toBeCloseTo(-0.02, 8);
  expect(adapter.timedNudge(1.99, 1)).toBeCloseTo(0.015, 8);
});

const stroke = { kind: 'insert' as const, pitch: 36, velocity: 100, durationBeats: 0.25 };

it('creates a two-bar draft on an empty track and keeps late painted hits at absolute positions', async () => {
  const { adapter, session, track, engine, clip } = await setup();
  await clip.delete();
  await vi.waitFor(() => expect(adapter.clipBounds.size).toBe(0));
  const draft = adapter.draftRange(2, 1);
  expect(draft.playlistId).toBe(adapter.playlistId);
  const lane = session.playlistFor(track)!;
  expect(lane.clips.items).toHaveLength(0);
  const result = await engine.applyNoteEdit('Draw', { ...stroke, draft, beats: [5, 5.25, 8] }, adapter.clipBounds);
  const created = lane.clips.items[0];
  expect([created.start.value, created.stop.value]).toEqual([0, 8 * Luna.TICKS_PER_BEAT]);
  expect(created.midi.notes.items.map(n => [n.startTick / Luna.TICKS_PER_BEAT, n.channel])).toEqual([[5, 0], [5.25, 0]]);
  expect(engine.sourceMapConfirmed).toBe(true);
  expect(engine.document.notes.map(n => n.id)).toEqual(result.selected);
  expect(engine.document.notes[0]).toMatchObject({ clipId: created.id, manualTiming: true, manualVelocity: true });
});

it('respects neighbours and restores a channel 10 clip only in its own variant', async () => {
  const { adapter, engine, clip, midi, session, track } = await setup([36], false, undefined, [38]);
  const original = midi.notes.items.map(n => n.rowid);
  const end = clip.stop.value! / Luna.TICKS_PER_BEAT;
  expect(() => adapter.draftRange(1, end - 0.1)).toThrow(/overlap/i);
  const variant = await adapter.createVariant();
  const draft = adapter.draftRange(2, end);
  await engine.applyNoteEdit('Draw', { ...stroke, draft, beats: [end, end + 1] }, adapter.clipBounds);
  const created = session.playlistFor(track)!.clips.items.find(c => c.id !== clip.id)!;
  expect(created.midi.notes.items.map(n => n.channel)).toEqual([9, 9]);
  await adapter.switchVariant(adapter.variants[0].id);
  expect(created.midi.notes.items).toHaveLength(0);
  await adapter.switchVariant(variant!.id);
  expect(created.midi.notes.items.map(n => n.channel)).toEqual([9, 9]);
  expect(midi.notes.items.map(n => n.rowid)).toEqual(original);
  expect(clip.stop.value).toBe(end * Luna.TICKS_PER_BEAT);
});

it('removes only the new clip when saving its document fails', async () => {
  const { adapter, engine, session, track, clip } = await setup();
  const before = engine.document;
  const lane = session.playlistFor(track)!;
  const draft = adapter.draftRange(2, 100);
  const store = session.storage.context('drum-programmer');
  const add = store.add.bind(store);
  vi.spyOn(store, 'add').mockImplementationOnce(add).mockRejectedValueOnce(new Error('Save failed'));
  await expect(engine.applyNoteEdit('Draw', { ...stroke, draft, beats: [101] }, adapter.clipBounds))
    .rejects.toThrow(/Save failed/);
  expect(lane.clips.items.map(c => c.id)).toEqual([clip.id]);
  expect(store.value(track.id, 'state').value).toBeUndefined();
  expect(engine.document).toEqual(before);
});

it('recovers the seed clip if createNotes rejects after writing', async () => {
  const { adapter, engine, session, track, clip } = await setup();
  const lane = session.playlistFor(track)!;
  const create = lane.createNotes.bind(lane);
  vi.spyOn(lane, 'createNotes').mockImplementationOnce(async notes => {
    await create(notes);
    throw new Error('Selection timeout');
  });
  const draft = adapter.draftRange(1, 100);
  await expect(engine.applyNoteEdit('Draw', { ...stroke, draft, beats: [101] }, adapter.clipBounds))
    .rejects.toThrow(/Selection timeout/);
  expect(lane.clips.items.map(c => c.id)).toEqual([clip.id]);
});

it('cuts only after saving audible hits and pastes at the playhead without disturbing other hits', async () => {
  const { adapter, engine, midi } = await setup([36, 38, 42], false, undefined, [35]);
  let saved = '';
  const setItem = vi.fn((_key: string, value: string) => { saved = value; });
  vi.stubGlobal('localStorage', { setItem, getItem: () => saved });
  const [kick, snare] = engine.getRenderedNotes().filter(n => n.tick >= 0);
  await engine.setVelocities([{ id: kick.id, velocity: 45 }]);
  await engine.setQuantize({ gridBeats: 0.5, strength: 1, swing: 0 });
  await engine.setHumanize({ seed: 1, maxOffsetBeats: 0.01, maxVelocityChange: -30 });
  const before = engine.getRenderedNotes();
  const hidden = before.find(n => n.tick < 0)!;
  const selected = new Set([kick.id, snare.id, hidden.id]);
  const cut = () => engine.applyNoteEdit('Cut', {
    kind: 'delete', noteIds: captureHits(adapter, selected, 'Cut').noteIds,
  }, adapter.clipBounds);
  setItem.mockImplementationOnce(() => { throw new Error('Storage full'); });
  expect(cut).toThrow('Storage full');
  expect(engine.getRenderedNotes()).toEqual(before);
  await cut();
  const untouched = before.filter(n => n.id !== kick.id && n.id !== snare.id);
  expect(engine.getRenderedNotes()).toEqual(untouched);
  const copied = readClipboard();
  expect(copied).toHaveLength(2);
  vi.spyOn(adapter, 'playheadBeats', 'get').mockReturnValue(0.75);
  const edit = preparePaste(adapter, 'Paste', copied, 0, 0.25).resolve([]);
  await engine.applyNoteEdit('Paste', edit, adapter.clipBounds);
  const source = before.filter(n => n.id === kick.id || n.id === snare.id).sort((a, b) => a.tick - b.tick);
  expect(engine.getRenderedNotes()).toMatchObject([...untouched, ...source.map(n => ({
    tick: 0.75 * Luna.TICKS_PER_BEAT + n.tick - source[0].tick, velocity: n.velocity,
    pitch: n.pitch, articulationId: n.articulationId, channel: 9, manualVelocity: true, manualTiming: true,
  }))]);
  expect((await engine.applyNoteEdit('Paste', edit, adapter.clipBounds)).skipped).toBe(2);
  expect(midi.notes.items).toHaveLength(4);
});

it('uses the next musical grid tick strictly after the clicked beat, even on a boundary', async () => {
  const { adapter, session, engine } = await setup([36]);
  const beat = Luna.TICKS_PER_BEAT;
  vi.spyOn(adapter, 'playheadBeats', 'get').mockReturnValue(0.2);
  const grid = vi.spyOn(session.musical.timeline, 'gridTicks').mockReturnValue([beat, 1.5 * beat]);
  const { hits } = captureHits(adapter, new Set([engine.document.notes[0].id]), false);
  const target = pasteTargetTick(adapter, 'Paste at Next Beat', 1 - 0.1 / beat);
  expect(grid).toHaveBeenCalledWith(beat, 3 * beat, 'beat', 'normal');
  const edit = preparePaste(adapter, 'Paste at Next Beat', hits, 0, 0.25, { target }).resolve([]);
  expect(edit.hits[0].absoluteTick).toBe(1.5 * beat);
  grid.mockReturnValue([]);
  expect(adapter.nextBeatTick(1 - 1e-7)).toBe(2 * beat);
  grid.mockImplementation(() => { throw new Error('Loading'); });
  expect(adapter.nextBeatTick(2.25)).toBe(3 * beat);
});

it('pastes on the clicked next downbeat but duplicates at the original in-bar offsets', async () => {
  const { adapter, engine } = await setup([36, 38]);
  const beat = Luna.TICKS_PER_BEAT;
  const { hits, first } = captureHits(adapter, new Set(engine.document.notes.map(n => n.id)), false);
  vi.spyOn(adapter, 'playheadBeats', 'get').mockReturnValue(0.7);
  const target = pasteTargetTick(adapter, 'Paste at Next Bar', 5.5);
  expect(adapter.formatBarBeat(target)).toBe('3|1');
  const paste = preparePaste(adapter, 'Paste at Next Bar', hits, 0, 0.25, { target }).resolve([]);
  expect(paste.hits.map(h => h.absoluteTick)).toEqual([8 * beat, 9 * beat]);
  const duplicate = preparePaste(adapter, 'Duplicate to Next Bar', hits, first, 0.25).resolve([]);
  expect(duplicate.hits.map(h => h.absoluteTick)).toEqual([first + 4 * beat, first + 5 * beat]);
  const snap = { step: 0.5, lines: () => [0.5, 1] };
  expect(pasteTargetTick(adapter, 'Paste', 5.5, snap)).toBe(0.5 * beat);
});

it('duplicates by whole beats from the latest selection across a clip boundary', async () => {
  const { adapter, engine } = await setup([36, 38]);
  let ids = engine.document.notes.map(n => n.id);
  await engine.moveNotes(ids, 1);
  for (const offset of [3, 5]) {
    const { hits, first } = captureHits(adapter, new Set(ids), false);
    const edit = preparePaste(adapter, 'Duplicate', hits, first, 0.25).resolve([]);
    const result = await engine.applyNoteEdit('Duplicate', edit, adapter.clipBounds);
    ids = result.selected!;
    expect(ids).toHaveLength(2);
    expect(captureHits(adapter, new Set(ids), false).first).toBe(Math.round((offset + 0.3) * Luna.TICKS_PER_BEAT));
  }
});

it('checks diagonal moves at the destination and clamps group timing in one transaction', async () => {
  const { adapter, engine, mock } = await setup([36, 38]);
  const [a, b] = engine.getRenderedNotes();
  const pitches = new Map([[a.id, 38]]);
  const move = (deltaBeats: number) => engine.applyNoteEdit('Move hits', {
    kind: 'move', pitches, deltaBeats,
  }, adapter.clipBounds);
  mock.transactions.length = 0;
  await expect(move(1)).rejects.toThrow('Articulation change would overlap another hit');
  expect(mock.transactions).toEqual([]);
  pitches.set(b.id, 42);
  await move(-2);
  expect(mock.transactions).toEqual(['begin', 'commit']);
  expect(engine.getRenderedNotes()).toMatchObject([
    { pitch: 38, tick: 0, manualTiming: true },
    { pitch: 42, tick: Luna.TICKS_PER_BEAT, manualTiming: true },
  ]);
});

it('copies onto new rows at a relative time and selects only non-overlapping copies', async () => {
  const { adapter, engine } = await setup([36, 38]);
  const [a, b] = engine.getRenderedNotes();
  const pitches = new Map([[b.id, 42], [a.id, 38]]);
  const edit = prepareDragCopy(adapter, new Set(pitches.keys()), pitches, 1);
  const result = await engine.applyNoteEdit('Copy hits', edit, adapter.clipBounds);
  expect(result.skipped).toBe(1);
  expect(result.selected).toHaveLength(1);
  expect(engine.getRenderedNotes()).toMatchObject([a, b, {
    id: result.selected![0], pitch: 42, tick: b.tick + Luna.TICKS_PER_BEAT,
    articulationId: engine.activeMap.entries.find(e => e.midi === 42)!.articulationId,
  }]);
});

it('switches rows in place, skips pre-roll and rejects collisions before writing', async () => {
  const { adapter, engine, mock } = await setup([36], false, undefined, [38]);
  const bounds = adapter.clipBounds;
  const before = engine.getRenderedNotes();
  const hit = before.find(n => n.tick >= 0)!;
  const change = (pitch: number) => engine.applyNoteEdit('Change', {
    kind: 'articulation', pitches: new Map(before.map(n => [n.id, pitch])),
  }, bounds);
  expect((await change(42)).skipped).toBe(1);
  expect(engine.getRenderedNotes()).toEqual(before.map(n => n === hit
    ? { ...n, originalMidi: 42, pitch: 42, articulationId: engine.activeMap.entries.find(e => e.midi === 42)!.articulationId }
    : n));
  await engine.applyNoteEdit('Draw', { ...stroke, beats: [bounds.get(hit.clipId)!.absoluteStart + hit.startBeats] }, bounds);
  mock.transactions.length = 0;
  await expect(change(36)).rejects.toThrow(/overlap/);
  expect(mock.transactions).toEqual([]);
});

it('applies an unmatched paste choice only to the new hit in the next bar', async () => {
  const { adapter, engine, session, track } = await setup([36]);
  const before = engine.document;
  const { hits } = captureHits(adapter, new Set([before.notes[0].id]), false);
  const foreign = { ...hits[0], trackId: 'other', articulationId: 'missing' };
  const plan = preparePaste(adapter, 'Paste at Next Bar', [foreign], 0, 0.25);
  expect(plan.unmatched).toHaveLength(1);
  const edit = plan.resolve([{ source: plan.unmatched[0].source, targetMapId: before.map.id, decision: { kind: 'mute' } }]);
  expect(engine.document).toEqual(before);
  await engine.applyNoteEdit('Paste', edit, adapter.clipBounds);
  expect(engine.document.decisions).toEqual(before.decisions);
  expect(engine.document.notes).toMatchObject([...before.notes, { exactPitch: 36, userMuted: true }]);
  const clip = session.playlistFor(track)!.clips.items.find(c => c.id !== before.notes[0].clipId)!;
  expect(clip.midi.notes.items[0]).toMatchObject({ startTick: 0, muted: true });
});

it.each([0, 1])('imports Type %i with local decisions and native row mix', async format => {
  const { adapter, engine, session, track, clip } = await setup([36]);
  const gap = format === 1;
  if (gap) await engine.toggleRowSolo(36);
  else await engine.toggleRowMute(38);
  const before = engine.document;
  const events = [30, 0x93, 36, 90, 20, 120, 91, 20, 121, 92, 20, 122, 93];
  const file = parseMidiFile(gap ? smf(1, [], events) : smf(0, events));
  const input = {
    notes: file.streams[0].notes, sourceMap: getBuiltInMap('gm')!, targetMap: engine.activeMap,
    startTick: gap ? 100 * Luna.TICKS_PER_BEAT : 0, channelMode: 'track' as const, trackChannel: 9,
    existing: engine.getRenderedNotes(), bounds: adapter.clipBounds,
    resolveGap: (at: number) => adapter.draftRange(1, at),
  };
  const { unmatched } = planMidiImport(input);
  const choices = [{ kind: 'redirect', midi: 38 }, { kind: 'mute' }, { kind: 'keep' }] as const;
  const plan = planMidiImport({ ...input, decisions: choices.map((decision, i) =>
    ({ source: unmatched[i].source, targetMapId: before.map.id, decision })) });
  expect(plan.collisionCount).toBe(gap ? 0 : 1);
  const result = await engine.applyNoteEdit('Import MIDI', plan.edit!, adapter.clipBounds);
  expect(result.skipped).toBe(plan.collisionCount);
  expect(engine.document.decisions).toEqual(before.decisions);
  expect(engine.document.notes[0]).toEqual(before.notes[0]);
  expect(engine.getRenderedNotes().slice(-3)).toMatchObject([
    { pitch: 38, ownMuted: false }, { pitch: 121, ownMuted: true }, { pitch: 122, ownMuted: false },
  ]);
  const dest = gap ? session.playlistFor(track)!.clips.items.find(c => c.id !== clip.id)! : clip;
  const enabled = () => dest.midi.notes.items.map(n => dest.midi.events.byId(String(n.rowid))!.enabled);
  expect(enabled()).toEqual([true, false, false, !gap]);
  await engine.clearRowMix();
  expect(enabled()).toEqual([true, true, false, true]);
});

it('shares row layout across reloads on one track without editing the document, MIDI or undo', async () => {
  const { adapter, session, mock, midi, engine } = await setup();
  const before = structuredClone(engine.document);
  const notes = structuredClone(mock.value(midi.path, 'row_data'));
  const undo = [...mock.undoEntries('s')];
  const map = getBuiltInMap('gm')!;
  const initial = { ...adapter.rowLayout, grouped: true, collapsed: ['snare'] };
  const rows = layoutRows(map, visibleRows(map, [{ pitch: 42 }, { pitch: 38 }]), initial);
  const layout = rowMove(rows, 0).move(initial, 1);
  expect(layout.groupOrder).toEqual(['snare', 'hi-hat']);
  await adapter.setRowLayout(layout);
  expect(engine.document).toEqual(before);
  expect(session.storage.context('drum-programmer').value('kit', 'state').value).toBeUndefined();
  expect(mock.value(midi.path, 'row_data')).toEqual(notes);
  expect(mock.undoEntries('s')).toEqual(undo);

  const secondClient = await Luna.connect({ port_: mock.port() });
  onTestFinished(() => secondClient.close());
  const other = new LunaAdapter(await secondClient.session());
  onTestFinished(() => other.dispose());
  await other.start();
  expect(other.rowLayout).toEqual(layout);
  const refresh = vi.fn();
  const stop = other.subscribeView(refresh, console.error);
  await adapter.setRowLayout(resetRowOrder(layout));
  await mock.settled();
  await secondClient.settled();
  expect(refresh).toHaveBeenCalled();
  expect(other.rowLayout).toEqual(initial);
  expect(engine.document).toEqual(before);
  expect(mock.value(midi.path, 'row_data')).toEqual(notes);
  expect(mock.undoEntries('s')).toEqual(undo);
  stop();
  mock.addTrack('s', 'second', { trackType: 'instrument' });
  mock.selectTrack('s', 'second');
  await mock.settled();
  await secondClient.settled();
  await vi.waitFor(() => expect(other.trackId).toBe('second'));
  expect(other.rowLayout.grouped).toBe(false);
});

it('round-trips a muted channel 10 length edit through history and reload without touching hidden hits', async () => {
  const { adapter, engine, midi, mock, session } = await setup([42], false, undefined, [38]);
  const beat = Luna.TICKS_PER_BEAT;
  await midi.setMuted([midi.notes.items.find(n => n.pitch === 42)!], true);
  await vi.waitFor(() => expect(engine.document.notes.some(n => n.userMuted)).toBe(true));
  await engine.setInitialSourceMap('gm');
  const store = session.storage.context('drum-programmer');
  const snapshot = () => ({ data: mock.value(midi.path, 'row_data'), state: store.value('kit', 'state').value });
  await session.musical.setTempo(60, 0.5 * beat);
  await vi.waitFor(() => expect(session.musical.timeline.tempoAt(beat)).toBe(60));
  const before = snapshot();
  const hidden = midi.notes.items.find(n => n.pitch === 38)!;
  const noteIds = engine.document.notes.map(n => n.id);
  mock.transactions.length = 0;
  const result = await engine.applyExpression('Note Length', { kind: 'length', noteIds,
    length: { kind: 'set', unit: 'ms', value: 250 } }, adapter.clipBounds, adapter.lengthShift);
  expect(mock.transactions).toEqual(['begin', 'commit']);
  expect(result.skipped).toBe(1);
  const after = snapshot();
  const edited = { pitch: 42, channel: 9, startTick: 0.3 * beat, stopTick: 0.65 * beat, velocity: 83, muted: true };
  expect(midi.notes.items).toContainEqual(expect.objectContaining(edited));
  expect(midi.notes.items).toContainEqual(hidden);

  // MockEngine does not replay transactions. Restore both halves of each history entry.
  for (const [revision, duration] of [[before, 1000 / beat], [after, 0.35]] as const) {
    mock.setValue(midi.path, 'row_data', revision.data);
    await store.set('kit', 'state', revision.state);
    mock.setValue(session.path, 'undo_uid', revision === before ? 'undo' : 'redo');
    await vi.waitFor(() => expect(engine.document.notes.find(n => n.userMuted)?.durationBeats).toBe(duration));
  }
  const reopened = new LunaAdapter(session);
  onTestFinished(() => reopened.dispose());
  await reopened.start();
  expect(reopened.engine.document.notes.find(n => n.userMuted)?.lengthEdit).toEqual({ originalBeats: 1000 / beat });
  expect(midi.notes.items).toContainEqual(expect.objectContaining(edited));
  expect(midi.notes.items).toContainEqual(hidden);
});

it('moves a generated choke with its parent, undoes removal and remaps both hits', async () => {
  const { adapter, engine, mock, midi, session } = await setup([49]);
  await engine.setInitialSourceMap('ml-drums');
  const noteIds = [engine.document.notes[0].id], beat = Luna.TICKS_PER_BEAT;
  await engine.applyExpression('Choke', { kind: 'choke', noteIds,
    options: { method: 'auto', unit: 'ms', value: 250 } }, adapter.clipBounds, adapter.lengthShift);
  expect(midi.notes.items).toContainEqual(expect.objectContaining({
    pitch: 61, startTick: 0.8 * beat, stopTick: 0.86 * beat, channel: 9, velocity: 100,
  }));
  await engine.moveNotes(noteIds, 0.25, adapter.clipBounds);
  expect(midi.notes.items.find(n => n.pitch === 61)?.startTick).toBe(1.05 * beat);
  const store = session.storage.context('drum-programmer');
  const data = mock.value(midi.path, 'row_data'), state = store.value('kit', 'state').value;
  await engine.applyExpression('Remove Choke', { kind: 'choke', noteIds, options: null }, adapter.clipBounds);
  expect(midi.notes.items.map(n => n.pitch)).toEqual([49]);
  mock.setValue(midi.path, 'row_data', data);
  await store.set('kit', 'state', state);
  mock.setValue(session.path, 'undo_uid', 'undo');
  await vi.waitFor(() => expect(engine.document.notes.find(n => n.link)?.link?.parentId).toBe(noteIds[0]));
  await engine.requestMapSwitch(getBuiltInMap('ggd-mm2')!);
  expect(midi.notes.items.map(n => n.pitch).sort()).toEqual([58, 59]);
});

async function chokePair(ctx: Awaited<ReturnType<typeof setup>>) {
  const { adapter, engine } = ctx;
  await engine.setInitialSourceMap('ml-drums');
  await engine.applyExpression('Choke', { kind: 'choke', noteIds: [engine.document.notes[0].id],
    options: { method: 'auto', unit: 'grid', value: 0.25 } }, adapter.clipBounds);
  expect(ctx.midi.notes.items.map(n => n.pitch)).toEqual([49, 61]);
}

it('nudges a parent with its linked choke and refuses a nudge past the clip end without writing', async () => {
  const ctx = await setup([49]);
  const { adapter, engine, midi, mock, session } = ctx;
  await chokePair(ctx);
  const beat = Luna.TICKS_PER_BEAT;
  const [parent, child] = engine.getRenderedNotes();
  const nudge = (deltaBeats: number) => engine.applyNoteEdit('Nudge hits',
    { kind: 'nudge', noteIds: [parent.id], deltaBeats }, adapter.clipBounds);
  mock.transactions.length = 0;
  await nudge(0.25);
  expect(mock.transactions).toEqual(['begin', 'commit']);
  expect(midi.notes.items.map(n => [n.pitch, n.startTick])).toEqual([
    [parent.pitch, parent.tick + 0.25 * beat],
    [child.pitch, child.tick + 0.25 * beat],
  ]);
  expect(engine.getRenderedNotes()[1].link).toEqual(child.link);

  const before = structuredClone(midi.notes.items), doc = structuredClone(engine.document);
  const store = session.storage.context('drum-programmer');
  const saved = store.value('kit', 'state').value;
  const length = adapter.clipBounds.get(ctx.clip.id)!.lengthBeats;
  const childStart = midi.notes.items[1].startTick / beat;
  mock.transactions.length = 0;
  await expect(nudge(length - childStart)).rejects.toThrow(/outside the clip/);
  expect(mock.transactions).toEqual([]);
  expect(midi.notes.items).toEqual(before);
  expect(engine.document).toEqual(doc);
  expect(store.value('kit', 'state').value).toEqual(saved);
});

it('writes linked choke mutes on row mute, and shows external parent mutes read-only', async () => {
  const ctx = await setup([49]);
  const { engine, midi, mock } = ctx;
  await chokePair(ctx);
  const states = () => midi.notes.items.map(n => n.muted);
  await engine.toggleRowMute(49);
  expect(states()).toEqual([true, true]);
  await engine.toggleRowMute(49);
  expect(states()).toEqual([false, false]);
  await engine.toggleRowMute(61);
  expect(states()).toEqual([false, true]);
  await engine.toggleRowMute(61);
  expect(states()).toEqual([false, false]);
  await engine.clearRowMix();
  expect(states()).toEqual([false, false]);

  // Muting the parent directly in LUNA leaves the choke note as it is in LUNA.
  mock.transactions.length = 0;
  for (const muted of [true, false]) {
    await midi.setMuted([midi.notes.items[0]], muted);
    await flushSync(ctx);
    expect(states()).toEqual([muted, false]);
    expect(engine.getRenderedNotes().map(n => n.muted)).toEqual([muted, muted]);
  }
  expect(mock.transactions).toEqual([]);
});

type Rows = { row_ids: number[]; enabled: boolean[] };
it.each(['late MIDI', 'multiple chunks'])(
  'keeps row mute undo and redo with a linked choke read-only with %s', async scenario => {
    const ctx = await setup([49]);
    const { mock, session, midi, engine } = ctx;
    const path = session.storage.context('drum-programmer').path + '/kit';
    const data = (): Rows => structuredClone(mock.value(midi.path, 'row_data')) as Rows;
    await chokePair(ctx);
    const before = mock.value(path, 'state'), unmuted = data();
    await engine.toggleRowMute(49);
    expect(midi.notes.items.map(n => n.muted)).toEqual([true, true]);
    const after = mock.value(path, 'state'), muted = data();
    mock.transactions.length = 0;

    // MockEngine doesn't replay transactions. Storage can still describe the muted row.
    async function history(undo: boolean, state: unknown) {
      mock.setValue(session.path, 'can_redo', undo);
      mock.setValue(session.path, 'undo_uid', undo ? 'before-mute' : 'after-mute');
      mock.setValue(path, 'state', state);
      await flushSync(ctx);
    }
    async function restore(rows: Rows, flags: boolean[]) {
      mock.setValue(midi.path, 'row_data', rows);
      await flushSync(ctx);
      expect(mock.transactions).toEqual([]);
      expect(midi.notes.items.map(n => n.muted)).toEqual(flags);
      expect(engine.getRenderedNotes().map(n => n.muted)).toEqual(flags);
      expect(engine.rowMix.muted).toEqual(flags[0] ? [49] : []);
      expect(engine.document.notes.some(n => n.link)).toBe(true);
    }
    // One chunk restores the mute flag of a single note, matched by row id.
    const chunk = (rows: Rows, source: Rows, ids: number[]) => {
      const out = structuredClone(rows);
      out.row_ids.forEach((id, i) => {
        if (ids.includes(id)) out.enabled[i] = source.enabled[source.row_ids.indexOf(id)];
      });
      return out;
    };

    await history(true, after);
    if (scenario === 'multiple chunks') await restore(chunk(muted, unmuted, [1, 2]), [false, true]);
    await restore(unmuted, [false, false]);
    await history(false, after);
    if (scenario === 'multiple chunks') await restore(chunk(unmuted, muted, [3, 4]), [false, true]);
    await restore(muted, [true, true]);
    expect(before).not.toEqual(after);
  });

it('omits the linked choke from MIDI export while its parent is individually muted', async () => {
  const ctx = await setup([49]);
  const { engine, midi } = ctx;
  await chokePair(ctx);
  const exported = () => buildMidiFile({ notes: engine.getRenderedNotes(), trackName: 'Drums',
    sourceMap: getBuiltInMap('ml-drums')! }).exportedCount;
  await engine.toggleRowMute(49);
  expect(exported()).toBe(2);
  await engine.clearRowMix();
  await midi.setMuted([midi.notes.items[0]], true);
  await flushSync(ctx);
  expect(exported()).toBe(0);
  await midi.setMuted([midi.notes.items[0]], false);
  await flushSync(ctx);
  expect(exported()).toBe(2);
});

it.each(['Quantize', 'Humanize'])('refuses %s when it moves a linked choke past the clip end', async kind => {
  const ctx = await setup([49]);
  const { adapter, engine, midi, mock, session } = ctx;
  await engine.setInitialSourceMap('ml-drums');
  const parent = engine.document.notes[0].id;
  const length = adapter.clipBounds.get(ctx.clip.id)!.lengthBeats;
  // Place the parent so that Quantize to a whole beat moves it later.
  await engine.moveNotes([parent], 0.3, adapter.clipBounds);
  const offset = length - 0.6 - 0.25;
  await engine.applyExpression('Choke', { kind: 'choke', noteIds: [parent],
    options: { method: 'auto', unit: 'grid', value: offset } }, adapter.clipBounds);
  const before = structuredClone(midi.notes.items), doc = engine.document;
  const store = session.storage.context('drum-programmer');
  const saved = store.value('kit', 'state').value;
  mock.transactions.length = 0;
  for (const seed of kind === 'Quantize' ? [0] : [1, 2, 3, 4, 5, 6, 7, 8]) {
    const humanize = { seed, maxOffsetBeats: 0.5, maxVelocityChange: 0 };
    if (kind === 'Humanize') {
      const preview = engine.previewHumanize(humanize);
      if (preview[0].startBeats <= 0.9) continue;
    }
    const edit = kind === 'Quantize' ? engine.setQuantize({ gridBeats: 1, strength: 1, swing: 0 })
      : engine.setHumanize(humanize);
    await expect(edit).rejects.toThrow(/outside the clip/);
    break;
  }
  expect(mock.transactions).toEqual([]);
  expect(midi.notes.items).toEqual(before);
  expect(engine.document).toEqual(doc);
  expect(store.value('kit', 'state').value).toEqual(saved);
  await engine.setQuantize({ gridBeats: 0.5, strength: 1, swing: 0 });
  expect(midi.notes.items.map(n => n.startTick / Luna.TICKS_PER_BEAT)).toEqual([0.5, length - 0.35]);
});

it('cuts the linked choke with its parent and pastes a new pair', async () => {
  const { adapter, engine } = await setup([49]);
  await engine.setInitialSourceMap('ml-drums');
  const noteIds = [engine.document.notes[0].id];
  await engine.applyExpression('Choke', { kind: 'choke', noteIds,
    options: { method: 'auto', unit: 'grid', value: 0.25 } }, adapter.clipBounds);
  let saved = '';
  vi.stubGlobal('localStorage', { setItem: (_: string, value: string) => { saved = value; }, getItem: () => saved });
  const cut = captureHits(adapter, new Set(noteIds), 'Cut');
  await engine.applyNoteEdit('Cut', { kind: 'delete', noteIds: cut.noteIds }, adapter.clipBounds);
  const paste = preparePaste(adapter, 'Paste', readClipboard(), 0, 0.25, { target: 0 });
  await engine.applyNoteEdit('Paste', paste.resolve([]), adapter.clipBounds);
  const [parent, child] = engine.getRenderedNotes();
  expect(child).toMatchObject({ pitch: 61, link: { parentId: parent.id } });
});

async function ornamentKit() {
  const ctx = await setup([49]);
  const { adapter, engine } = ctx;
  await engine.setInitialSourceMap('ml-drums');
  const parent = engine.document.notes[0].id, bounds = adapter.clipBounds;
  const apply = (options: OrnamentOptions) => engine.applyExpression('Ornaments',
    { kind: 'ornament', noteIds: [parent], options }, bounds, adapter.lengthShift);
  await apply({ kind: 'flam', offsetMs: 25, velocityPercent: 60 });
  return { ...ctx, parent, bounds, apply };
}

it('replaces a flam with a drag and removes the strokes independently of ghost velocity', async () => {
  const { engine, midi, apply, mock, parent } = await ornamentKit();
  expect(midi.notes.items.find(n => n.velocity === 50)?.startTick).toBe(0.25 * Luna.TICKS_PER_BEAT);
  await apply({ kind: 'ghost', velocity: 40 });
  mock.transactions.length = 0;
  await apply({ kind: 'ghost', velocity: 40 });
  await apply({ kind: 'drag', count: 2, spacingMs: 35, startVelocityPercent: 40, endVelocityPercent: 60 });
  expect(mock.transactions).toEqual(['begin', 'commit']);
  expect(midi.notes.items.map(n => n.velocity).sort()).toEqual([16, 24, 40]);
  await apply({ kind: 'remove' });
  expect(midi.notes.items.map(n => n.velocity)).toEqual([40]);
  await apply({ kind: 'resetVelocityShape' });
  expect(midi.notes.items[0].velocity).toBe(83);
  await apply({ kind: 'ghost', velocity: 40 });
  await engine.setVelocities([{ id: parent, velocity: 90 }]);
  expect(engine.document.notes[0].velocityShape).toBeUndefined();
  expect(midi.notes.items[0].velocity).toBe(90);
});

it('skips a grace before session zero and allows ghost velocity without a note-off', async () => {
  const { engine, adapter, mock, midi } = await setup([49], true);
  const noteIds = engine.document.notes.map(n => n.id);
  const apply = (options: OrnamentOptions) => engine.applyExpression('Ornaments',
    { kind: 'ornament', noteIds, options }, adapter.clipBounds, adapter.lengthShift);
  const result = await apply({ kind: 'flam', offsetMs: 200, velocityPercent: 60 });
  expect(result.message).toContain('Outside clip');
  expect(mock.transactions).toEqual([]);
  await apply({ kind: 'ghost', velocity: 40 });
  expect(midi.notes.items[1]).toMatchObject({ velocity: 40 });
  expect(midi.notes.items[1].stopTick).toBeUndefined();
});

it('blocks moves, nudges and transforms before the clip, then moves and retargets the flam', async () => {
  const { engine, mock, midi, parent, bounds } = await ornamentKit();
  const pitches = new Map([[parent, 49]]);
  const nudge = (deltaBeats: number) => engine.applyNoteEdit('Nudge', { kind: 'nudge', noteIds: [parent], deltaBeats }, bounds);
  mock.transactions.length = 0;
  await expect(nudge(-0.26)).rejects.toThrow(/outside the clip/);
  await expect(engine.applyNoteEdit('Move', { kind: 'move', pitches, deltaBeats: -0.26 }, bounds)).rejects.toThrow(/outside the clip/);
  await expect(engine.setQuantize({ gridBeats: 1, strength: 1, swing: 0 })).rejects.toThrow(/outside the clip/);
  const config = Array.from({ length: 64 }, (_, seed) => ({ seed, maxOffsetBeats: 1, maxVelocityChange: 0 }))
    .find(c => engine.previewHumanize(c).some(n => n.tick < 0))!;
  await expect(engine.setHumanize(config)).rejects.toThrow(/outside the clip/);
  expect(mock.transactions).toEqual([]);
  await nudge(0.25);
  await engine.applyNoteEdit('Move', { kind: 'move', pitches, deltaBeats: 0.5 }, bounds);
  await engine.applyNoteEdit('Change', { kind: 'articulation', pitches: new Map([[parent, 50]]) }, bounds);
  expect(midi.notes.items.map(n => [n.pitch, n.startTick / Luna.TICKS_PER_BEAT]).sort()).toEqual([[50, 1], [50, 1.05]]);
  const child = engine.document.notes.find(n => n.link)!;
  await engine.applyNoteEdit('Delete', { kind: 'delete', noteIds: [child.id] }, bounds);
  expect(engine.document.notes[0].ornament).toBeUndefined();
});

it('remaps, copies and deletes a flam with its parent', async () => {
  const { engine, adapter, midi, bounds, parent } = await ornamentKit();
  await engine.requestMapSwitch(getBuiltInMap('ggd-mm2')!);
  expect(midi.notes.items.map(n => n.pitch)).toEqual([58, 58]);
  let saved = '';
  vi.stubGlobal('localStorage', { setItem: (_: string, v: string) => { saved = v; }, getItem: () => saved });
  captureHits(adapter, new Set(engine.document.notes.map(n => n.id)), 'Copy');
  await engine.applyNoteEdit('Delete', { kind: 'delete', noteIds: [parent] }, bounds);
  expect(midi.notes.items).toHaveLength(0);
  const paste = preparePaste(adapter, 'Paste', readClipboard(), 0, 0.25, { target: 0 });
  await engine.applyNoteEdit('Paste', paste.resolve([]), bounds);
  const [child, copy] = engine.document.notes;
  expect(child.link).toMatchObject({ parentId: copy.id, kind: 'ornament', offsetBeats: -0.05 });
  expect(copy.ornament?.kind).toBe('flam');
});

it('inherits mute and solo, excluding individually muted flams from export without syncing writes', async () => {
  const ctx = await ornamentKit();
  const { engine, midi, mock } = ctx;
  await engine.toggleRowSolo(50);
  expect(midi.notes.items.map(n => n.muted)).toEqual([true, true]);
  await engine.clearRowMix();
  await midi.setMuted([midi.notes.items.find(n => n.velocity === 83)!], true);
  mock.transactions.length = 0;
  await flushSync(ctx);
  expect(engine.getRenderedNotes().every(n => n.muted)).toBe(true);
  expect(buildMidiFile({ notes: engine.getRenderedNotes(), trackName: 'Drums', sourceMap: engine.activeMap }).exportedCount).toBe(0);
  expect(midi.notes.items.filter(n => n.muted)).toHaveLength(1);
  expect(mock.transactions).toEqual([]);
});

it('replays ornament undo and redo read-only and drops a ghost on an external velocity edit', async () => {
  const ctx = await ornamentKit();
  const { apply, engine, midi, mock, session } = ctx;
  const path = session.storage.context('drum-programmer').path + '/kit';
  const snapshot = () => ({ data: mock.value(midi.path, 'row_data'), state: mock.value(path, 'state') });
  await apply({ kind: 'ghost', velocity: 40 });
  const before = snapshot();
  await apply({ kind: 'remove' });
  const after = snapshot();
  mock.transactions.length = 0;
  for (const { data, state } of [before, after]) {
    mock.setValue(midi.path, 'row_data', data);
    mock.setValue(path, 'state', state);
    mock.setValue(session.path, 'undo_uid', state === before.state ? 'undo' : 'redo');
    await flushSync(ctx);
    expect(engine.document.notes.some(n => n.ornament)).toBe(state === before.state);
    expect(engine.document.notes.some(n => n.velocityShape)).toBe(true);
  }
  await midi.setVelocities([{ note: midi.notes.items[0], velocity: 70 }]);
  await flushSync(ctx);
  expect(engine.document.notes[0].velocityShape).toBeUndefined();
  expect(mock.transactions).toEqual([]);
});

it('refuses to nudge a flam into a same-pitch drag and keeps grace notes with articulation changes', async () => {
  vi.stubGlobal('Luna', Luna);
  const mock = new Luna.MockEngine({ holdBatchPushes: true });
  mock.addSession('s', { name: 'Demo', tracks: [] });
  mock.addTrack('s', 'kit', { trackType: 'instrument' });
  mock.addMidiClip('s', 'kit');
  await mock.settled();
  const client = await Luna.connect({ port_: mock.port() });
  const session = await client.session();
  const lane = session.playlistFor(session.tracks.byId('kit')!)!;
  await lane.clips.load();
  const clip = lane.clips.items[0];
  const beat = Luna.TICKS_PER_BEAT;
  await clip.addNotes([0.25, 0.75].map(b => ({
    pitch: 49, tick: Math.round(b * beat), lengthTicks: Math.round(0.25 * beat), velocity: 100, channel: 0,
  })));
  await clip.midi.ready();
  const adapter = new LunaAdapter(session);
  await adapter.start();
  onTestFinished(async () => { adapter.dispose(); await client.close(); });
  const engine = adapter.engine, midi = clip.midi, bounds = adapter.clipBounds;
  await engine.setInitialSourceMap('ml-drums');
  const [flam, drag] = [...engine.getRenderedNotes()].sort((a, b) => a.tick - b.tick).map(n => n.id);
  const orn = (id: string, options: OrnamentOptions) => engine.applyExpression('Ornaments',
    { kind: 'ornament', noteIds: [id], options }, bounds, adapter.lengthShift);
  await orn(drag, { kind: 'drag', count: 3, spacingMs: 35, startVelocityPercent: 40, endVelocityPercent: 60 });
  await orn(flam, { kind: 'flam', offsetMs: 25, velocityPercent: 60 });
  await orn(flam, { kind: 'ghost', velocity: 40 });
  const snapshot = () => JSON.stringify(midi.events.items);
  const before = snapshot(), doc = structuredClone(engine.document);
  mock.transactions.length = 0;
  await expect(engine.applyNoteEdit('Nudge', { kind: 'nudge', noteIds: [flam], deltaBeats: 0.25 }, bounds))
    .rejects.toThrow('same pitch');
  await expect(engine.applyNoteEdit('Move', { kind: 'move', pitches: new Map([[flam, 49]]), deltaBeats: 0.25 }, bounds))
    .rejects.toThrow('same pitch');
  expect(mock.transactions).toEqual([]);
  expect(snapshot()).toBe(before);
  expect(engine.document).toEqual(doc);

  const rows = engine.activeMap.entries, next = rows[rows.findIndex(e => e.midi === 49) + 1].midi;
  await engine.applyNoteEdit('Change articulation', { kind: 'articulation', pitches: new Map([[flam, next]]) }, bounds);
  const moved = engine.getRenderedNotes().filter(n => n.id === flam || n.link?.parentId === flam);
  expect(moved.map(n => n.pitch)).toEqual([next, next]);
  expect(midi.notes.items.filter(n => n.pitch === next)).toHaveLength(2);
  expect(midi.notes.items).toHaveLength(6);
});
