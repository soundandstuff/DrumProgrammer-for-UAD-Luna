import { LUNA_TICKS_PER_BEAT as beat } from '../domain/transform';

export type GuideSegment = {
  start: number;
  stop: number;
  nsAt(position: number): number;
  range(from: number, to: number, kind: Luna.OverviewKind): Promise<Luna.WaveformRange | undefined>;
};

type Stop = () => void;

// The SDK caches full pages only. Keep the final short page while its digest
// is stable, and isolate in-flight reads from a later version of this source.
async function overviewSource(source: Luna.AudioSource, kind: Luna.OverviewKind, revision: number) {
  const info = await source.overviewInfo({ kind });
  if (!info?.count) return;
  const tail = info.count - info.count % Luna.WAVEFORM_PAGE;
  let last: Luna.Overview | undefined;
  const view: Luna.AudioSource = Object.create(source, {
    id: { value: source.id + ':' + revision + ':' + (info.md5 ?? '') },
  });
  view.overview = async options => {
    if (!info.md5 || typeof options !== 'object' || options.index !== tail) return source.overview(options);
    return last ??= await source.overview(options);
  };
  return view;
}

type Entry = {
  stop: Stop;
  ready: Promise<void>;
  ids: Set<string>;
  views: Partial<Record<Luna.OverviewKind, ReturnType<typeof overviewSource>>>;
};

class GuideCache {
  private pages = new Luna.Waveforms({ maxPages: 512 });
  private entries = new Map<Luna.AudioSource, Entry>();
  private revision = 0;

  constructor(private changed: () => void) {}

  retain(sources: Set<Luna.AudioSource>) {
    for (const [source, entry] of this.entries) {
      if (sources.has(source)) continue;
      entry.stop();
      this.entries.delete(source);
      for (const id of entry.ids) this.pages.invalidate(id);
    }
  }

  private watch(source: Luna.AudioSource) {
    const analysis = source.analysis;
    const watch = analysis.watch();
    const stops = [watch.release];
    const invalidate = () => {
      entry.views = {};
      for (const id of entry.ids) this.pages.invalidate(id);
      entry.ids.clear();
      this.changed();
    };
    const ready = watch.ready.catch(() => {}).then(() => {
      if (this.entries.get(source) !== entry) return;
      for (const node of [analysis.overview, analysis.overviewCoarse])
        stops.push(node.md5.onChange(invalidate), node.count.onChange(invalidate));
    });
    const entry: Entry = { ready, ids: new Set(), views: {}, stop: () => stops.forEach(stop => stop()) };
    this.entries.set(source, entry);
    return entry;
  }

  async range(source: Luna.AudioSource, from: number, to: number, kind: Luna.OverviewKind) {
    const entry = this.entries.get(source) ?? this.watch(source);
    await entry.ready;
    if (this.entries.get(source) !== entry) return;
    const pending = entry.views[kind] ??= overviewSource(source, kind, ++this.revision);
    let view: Luna.AudioSource | undefined;
    try {
      view = await pending;
    } catch (error) {
      if (entry.views[kind] === pending) delete entry.views[kind];
      throw error;
    }
    if (!view || entry.views[kind] !== pending || this.entries.get(source) !== entry) return;
    entry.ids.add(view.id);
    return this.pages.range(view, from, to, kind);
  }
}

export function watchGuide(session: Luna.Session, id: string, publish: (segments: GuideSegment[]) => void) {
  const track = session.tracks.byId(id);
  if (!track || track.trackType.value !== 'audio') return () => {};
  const timeline = session.musical.timeline;
  let generation = 0;
  const stops: Stop[] = [];
  const cache = new GuideCache(() => refresh());
  let refresh = () => publish([]);

  const load = async () => {
    const request = ++generation;
    stops.splice(0).forEach(stop => stop());
    cache.retain(new Set());
    publish([]);
    const uid = track.playlistUid.value;
    const playlist = uid && session.playlists.byId(uid);
    if (!playlist) return;
    const { clips, compiledClips } = playlist;
    // Session.ready loads the tempo map. loadSources also waits for new file properties.
    const [sources, compiled] = await Promise.all([
      session.loadSources(), compiledClips?.load().then(() => compiledClips).catch(() => undefined), clips.load(),
    ]);
    if (request !== generation) return;

    refresh = () => {
      const segments: GuideSegment[] = [];
      const used = new Set<Luna.AudioSource>();
      function add(part: Luna.Clip | Luna.CompiledClip, audio?: Luna.ClipAudio) {
        const start = part.start.value, stop = part.stop.value;
        if (!audio || start == null || stop == null || stop <= start || audio.stopNs <= audio.startNs) return;
        used.add(audio.source);
        segments.push({
          start: start / beat, stop: stop / beat,
          nsAt: position => Math.max(0, audio.startNs, Math.min(audio.stopNs,
            Luna.audioNsAtTick(timeline, { startTicks: start }, audio, position * beat))),
          range: (from, to, kind) => cache.range(audio.source, from, to, kind),
        });
      }
      const parts = compiled?.inOrder();
      if (parts?.length) {
        for (const seg of parts) {
          const clip = clips.byId(seg.clipUid.value ?? '');
          if (clip) add(seg, Luna.compiledClipAudio(timeline, seg, clip, sources));
        }
      } else {
        for (const clip of clips.items) add(clip, Luna.clipAudio(clip, sources));
        segments.sort((a, b) => a.start - b.start);
      }
      cache.retain(used);
      publish(segments);
    };
    stops.push(timeline.onChange(refresh), sources.onAnyChange(refresh, { props: ['length'] }),
      clips.onAnyChange(refresh, { props: ['start', 'stop', 'sourceUid', 'sourceStart', 'sourceStop',
        'renderSourceUid', 'renderState'] }));
    if (compiled) stops.push(compiled.onAnyChange(refresh, { props: ['clipUid', 'start', 'stop',
      'sourceStart', 'sourceStop', 'renderSourceUid', 'renderSourceStart', 'renderSourceStop', 'needsRender'] }));
    refresh();
  };

  const reload = () => { void load().catch(() => {}); };
  const playlist = track.playlistUid.onChange(reload);
  const membership = session.playlists.onChange(reload);
  reload();
  return () => {
    generation++;
    playlist();
    membership();
    stops.forEach(stop => stop());
    cache.retain(new Set());
  };
}
