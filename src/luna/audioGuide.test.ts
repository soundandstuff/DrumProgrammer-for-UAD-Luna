import { Luna } from '@uaudio/luna-builder-sdk';
import { expect, it, onTestFinished, vi } from 'vitest';
import { LunaAdapter } from './lunaAdapter';
import type { GuideSegment } from './audioGuide';
import { guideColumns } from '../ui/guideWaveform';

async function setup() {
  vi.stubGlobal('Luna', Luna);
  const mock = new Luna.MockEngine();
  mock.addSession('s', { tracks: [], packageUid: 'pkg' });
  mock.addTrack('s', 'kit', { trackType: 'instrument' });
  mock.addTrack('s', 'guide', { trackType: 'audio', name: 'Bass' });
  mock.addSource('pkg', 'take', { lengthNs: 2e9 });
  const path = '/sessions/s/playlists/pl_guide_1/clips/a';
  mock.addNode(path, { properties: { uid: 'a', clip_type: 'audio', source_uid: 'take',
    start: Luna.TICKS_PER_BEAT, stop: 3 * Luna.TICKS_PER_BEAT, source_start: 1e9, source_stop: 2e9 } });
  await mock.settled();
  const client = await Luna.connect({ port_: mock.port() });
  const session = await client.session();
  const adapter = new LunaAdapter(session);
  let segments: GuideSegment[] = [];
  const stop = adapter.watchGuide('guide', next => { segments = next; });
  onTestFinished(async () => {
    stop();
    await adapter.dispose();
    await client.close();
    vi.unstubAllGlobals();
  });
  await vi.waitFor(() => expect(segments).toHaveLength(1));
  return { adapter, session, mock, path, segment: () => segments[0] };
}

it('follows audio track names and compiled clip trims in session beats', async () => {
  const { adapter, segment, path, mock, session } = await setup();
  expect(adapter.audioTracks).toEqual([{ id: 'guide', name: 'Bass' }]);
  const changed = vi.fn();
  const stop = adapter.onAudioTracksChange(changed);
  mock.setValue('/sessions/s/tracks/guide', 'name', 'Lead');
  mock.setValue(path, 'source_start', 5e8);
  await mock.settled();
  await session.client.settled();
  expect(changed).toHaveBeenCalled();
  expect(adapter.audioTracks[0].name).toBe('Lead');
  expect(segment().nsAt(1)).toBe(5e8);
  stop();
});

it('aligns scrolled device pixels, reuses the final page and refreshes a changed digest', async () => {
  const { session, segment, mock } = await setup();
  const source = session.sources!.byId('take')!;
  const read = vi.spyOn(source, 'overview');
  const view = { left: 40.5, zoom: 96, width: 800, scale: 2 };
  const result = await guideColumns(segment(), view);
  expect(result?.x).toBe(127);
  expect(result?.channels[0].min).toHaveLength(384);
  await guideColumns(segment(), { ...view, left: 150 });
  expect(read).toHaveBeenCalledTimes(1);
  mock.setValue(source.analysis.overview.path, 'md5', 'replacement');
  await mock.settled();
  await session.client.settled();
  await guideColumns(segment(), view);
  expect(read).toHaveBeenCalledTimes(2);
  await guideColumns(segment(), { ...view, left: 0, zoom: 16, scale: 1 });
  expect(read).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'coarse' }));
});

it('retries overview reads after a transient overviewInfo rejection', async () => {
  const { session, segment } = await setup();
  const source = session.sources!.byId('take')!;
  const info = vi.spyOn(source, 'overviewInfo').mockRejectedValueOnce(new Error('transient'));
  const view = { left: 0, zoom: 96, width: 800, scale: 1 };
  await expect(guideColumns(segment(), view)).rejects.toThrow('transient');
  const result = await guideColumns(segment(), view);
  expect(info).toHaveBeenCalledTimes(2);
  expect(result?.channels[0].min.length).toBeGreaterThan(0);
});
