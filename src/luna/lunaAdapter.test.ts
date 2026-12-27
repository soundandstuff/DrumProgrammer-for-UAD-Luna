import { Luna } from '@uaudio/luna-builder-sdk';
import { expect, it, onTestFinished, vi } from 'vitest';
import { getBuiltInMap } from '../domain/builtInMaps';
import { LunaAdapter } from './lunaAdapter';

async function setup() {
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
  await clip.addNotes([42, 120].map((pitch, i) => ({
    pitch, tick: Luna.TICKS_PER_BEAT * (i + 0.3), lengthTicks: 1000, velocity: 83, channel: 9,
  })));
  await clip.midi.ready();
  await mock.settled();
  const adapter = new LunaAdapter(session);
  onTestFinished(async () => {
    adapter.dispose();
    await client.close();
    vi.unstubAllGlobals();
  });
  await adapter.start();
  return { adapter, engine: adapter.engine, mock, client, session, track, midi: clip.midi };
}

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

it('previews instrument changes and waits for all choices before one remap transaction', async () => {
  const { engine, mock, client, track, midi } = await setup();
  mock.setValue(track.effects.byId('instrument')!.path, 'plugin_name', 'Extended Acoustic');
  await mock.settled();
  await client.settled();
  await vi.waitFor(() => expect(engine.pendingPlan?.targetMapId).toBe('extended-acoustic'));
  const groups = await engine.requestMapSwitch(getBuiltInMap('extended-acoustic')!);
  expect(groups).toMatchObject([{ source: { articulationId: null, originalMidi: 120, channel: 9 } }]);
  expect(mock.transactions).toEqual([]);
  expect(midi.notes.items[0].pitch).toBe(42);
  await engine.applyUnmatchedDecisions([{
    targetMapId: 'extended-acoustic', source: groups[0].source, decision: { kind: 'mute' },
  }]);
  expect(mock.transactions).toEqual(['begin', 'commit']);
  expect(midi.notes.items).toMatchObject([{ pitch: 66, channel: 9 }, { pitch: 120, muted: true }]);
  expect(engine.document.notes[0].originalMidi).toBe(42);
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
  mock.addTrack('s', 'other', { trackType: 'instrument' });
  mock.selectTrack('s', 'other');
  await mock.settled();
  await client.settled();
  await vi.waitFor(() => expect(engine.document.trackId).toBe('other'));
  mock.setValue(track.effects.byId('instrument')!.path, 'plugin_name', 'Extended Acoustic');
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
