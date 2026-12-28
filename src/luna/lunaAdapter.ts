import { watchGuide, type GuideSegment } from './audioGuide';
import { detectBuiltInMapForPlugin, getBuiltInMap } from '../domain/builtInMaps';
import { LUNA_TICKS_PER_BEAT as beat } from '../domain/transform';
import { TrackEngine, render, type ClipNote, type Document } from '../engine/trackEngine';

export type SessionMarker = { id: number; name: string; beat: number; color?: string };
export type DrumMarker = { id: string; name: string; beat: number };

type Audition = { pitch: number; trackId: string; started: Promise<void>; stopping?: Promise<void> };
type Bindings = Record<string, string>;
type Saved = { revision: string; doc: Document; ids: Bindings };
type Row = ReturnType<typeof read>[number];

// Keep fractional beats opaque to LUNA's numeric storage and SDK equality check.
// Sessions saved before this change contain the object directly.
function parseSaved(raw: unknown): Saved | undefined {
  if (raw == null) return undefined;
  const saved = (typeof raw === 'string' ? JSON.parse(raw) : raw) as Partial<Saved>;
  if (typeof saved?.revision !== 'string' || !saved.doc || !saved.ids)
    throw new Error('Invalid Drum Programmer session state');
  return { revision: saved.revision, doc: saved.doc, ids: saved.ids };
}

function midiClips(lanes: Luna.Playlist[]) {
  return lanes.flatMap(lane => lane.clips.items.filter(c => c.clipType.value === 'midi'));
}

function read(clips: Luna.Clip[]) {
  return clips.flatMap(clip => clip.midi.notes.items.map(note => ({
    key: `${clip.id}:${note.rowid}`, clipId: clip.id, note,
    pitch: note.pitch, velocity: note.velocity, channel: note.channel, muted: note.muted,
    tick: note.startTick, durationBeats: ((note.stopTick ?? note.startTick) - note.startTick) / beat,
  })));
}

function shape(n: Row | ClipNote) {
  return [n.clipId, n.channel, n.pitch, n.tick, Math.round(n.durationBeats * beat)].join(':');
}

// Replacements have no row ID until the batch commits. Match them by content,
// consuming each candidate once even when a clip contains duplicate hits.
function bind(rows: Row[], ids: Bindings, expected: (ClipNote | (Row & { id: string }))[]) {
  const known = new Set(rows.map(r => ids[r.key]));
  const missing = new Map<string, { id: string; velocity: number }[]>();
  for (const n of expected) {
    if (known.has(n.id)) continue;
    const key = shape(n);
    if (!missing.has(key)) missing.set(key, []);
    missing.get(key)!.push(n);
  }
  return Object.fromEntries(rows.map(r => {
    if (ids[r.key]) return [r.key, ids[r.key]];
    const matches = missing.get(shape(r)) ?? [];
    const index = matches.length === 1 ? 0 : matches.findIndex(n => n.velocity === r.velocity);
    return [r.key, index < 0 ? crypto.randomUUID() : matches.splice(index, 1)[0].id];
  }));
}

function addition(n: Row | ClipNote) {
  return { pitch: n.pitch, channel: n.channel, tick: n.tick,
    velocity: n.velocity, lengthTicks: Math.round(n.durationBeats * beat) };
}

export class LunaAdapter {
  readonly engine = new TrackEngine((...args) => this.commit(...args));
  private store: Luna.StorageContext;
  private markerStore: Luna.StorageContext;
  private midi: Luna.SendMidi;
  private held = new Set<Audition>();
  private clips: Luna.Clip[] = [];
  private ids: Bindings = {};
  private track?: Luna.Track;
  private plugin?: string | null;
  private stops: (() => void)[] = [];
  private disposed = false;
  private writing = false;
  private revision?: string;
  private history = new Set<string>();
  private focusChanged = false;
  private undoUid?: string | null;
  private snapshot = '';
  private markerWork: Promise<unknown> = Promise.resolve();
  private work = Promise.resolve();

  constructor(private session: Luna.Session, private luna?: Luna.Client) {
    this.store = session.storage.context('drum-programmer');
    this.markerStore = session.storage.context('drum-programmer.markers');
    this.midi = new Luna.SendMidi(session.client);
  }

  get trackId() { return this.track === this.session.focusedTrack.value ? this.track?.id : undefined; }
  get sourceHint() { return detectBuiltInMapForPlugin(this.plugin ?? '')?.id; }
  get trackName() { return this.track?.name.value; }
  get clipOffsets() { return new Map(this.clips.map(c => [c.id, (c.start.value ?? 0) / beat])); }
  get playheadBeats() { return this.session.transport.tick / beat; }
  get isPlaying() { return this.session.transport.playing.value === true; }

  get audioTracks() {
    return this.session.tracks.items.filter(t => t.trackType.value === 'audio')
      .map(t => ({ id: t.id, name: t.name.value || t.id }));
  }

  onAudioTracksChange(listener: () => void) {
    return this.session.tracks.onAnyChange(listener, { props: ['name', 'trackType'] });
  }

  watchGuide(id: string, publish: (segments: GuideSegment[]) => void) {
    return watchGuide(this.session, id, publish);
  }

  get sessionMarkers(): SessionMarker[] {
    const result: SessionMarker[] = [];
    for (const marker of this.session.markers?.sorted ?? []) {
      const id = marker.rowid.value, tick = marker.location.value, color = marker.color.value;
      if (id == null || tick == null || !Number.isFinite(tick)) continue;
      result.push({ id, name: marker.name.value ?? '', beat: tick / beat,
        color: color != null && Number.isFinite(color) && color !== 0
          ? '#' + (color & 0xffffff).toString(16).padStart(6, '0').toUpperCase() : undefined });
    }
    return result;
  }

  private markerValue(id: string) { return this.markerStore.value(id, 'marker'); }

  // One record per marker, so edits from the editor and the floating window never replace each other's markers.
  get drumMarkers(): DrumMarker[] {
    const result: DrumMarker[] = [];
    for (const id of this.markerStore.records.value ?? []) {
      const raw = this.markerValue(id).value;
      try {
        const m = typeof raw === 'string' ? JSON.parse(raw) : raw;
        if (typeof m?.name === 'string' && Number.isFinite(m.beat) && m.beat >= 0)
          result.push({ id, name: m.name, beat: m.beat });
      } catch {}
    }
    return result.sort((a, b) => a.beat - b.beat);
  }

  onMarkersChange(listener: () => void) {
    const native = this.session.markers?.onAnyChange(listener, { props: ['rowid', 'name', 'location', 'color'] });
    let fields: (() => void)[] = [];
    const watchFields = () => {
      for (const stop of fields) stop();
      fields = (this.markerStore.records.value ?? []).map(id => this.markerValue(id).onChange(listener));
    };
    watchFields();
    const records = this.markerStore.records.onChange(() => { watchFields(); listener(); });
    return () => { native?.(); records(); for (const stop of fields) stop(); };
  }

  // Queue edits so consecutive edits from this window see the confirmed markers (e.g. for default names).
  private editMarkers<T>(edit: (markers: DrumMarker[]) => Promise<T>) {
    const work = this.markerWork.then(() => edit(this.drumMarkers));
    this.markerWork = work.catch(() => {});
    return work;
  }

  private writeMarker(method: 'add' | 'set', { id, name, beat }: DrumMarker) {
    return this.markerStore[method](id, 'marker', JSON.stringify({ name, beat }));
  }

  async addDrumMarker(beat: number, name?: string): Promise<DrumMarker> {
    return this.editMarkers(async markers => {
      let next = markers.length + 1;
      while (markers.some(m => m.name === 'Marker ' + next)) next++;
      const marker = { id: crypto.randomUUID(), name: name?.trim() || 'Marker ' + next,
        beat: Number.isFinite(beat) ? Math.max(0, beat) : 0 };
      await this.writeMarker('add', marker);
      return marker;
    });
  }

  async renameDrumMarker(id: string, name: string): Promise<void> {
    if (!name.trim()) return;
    await this.editMarkers(async markers => {
      const marker = markers.find(m => m.id === id);
      if (marker) await this.writeMarker('set', { ...marker, name: name.trim() });
    });
  }

  async deleteDrumMarker(id: string): Promise<void> {
    await this.editMarkers(async markers => {
      if (markers.some(m => m.id === id)) await this.markerStore.remove(id);
    });
  }

  get loopRange() {
    const { looping, loopStart, loopStop } = this.session.transport;
    return {
      active: looping.value === true,
      startBeats: (loopStart.value ?? 0) / beat,
      stopBeats: (loopStop.value ?? 0) / beat,
    };
  }

  async setLoop(startBeats: number, stopBeats: number): Promise<void> {
    if (stopBeats <= startBeats) return;
    await this.session.transport.setLoop(Math.max(0, Math.round(startBeats * beat)),
      Math.max(0, Math.round(stopBeats * beat)));
  }

  async setLooping(enabled: boolean): Promise<void> {
    await this.session.transport.looping.set(enabled);
  }

  async seekPlayhead(beats: number): Promise<void> {
    await this.session.transport.setPlayStart(Math.max(0, Math.round(beats * beat)));
  }

  get hasPlayFromStopLocation() { return !!this.luna?.preferences?.playFromStopLocation; }

  get playFromStopLocation(): boolean | undefined {
    return this.luna?.preferences?.playFromStopLocation?.value ?? undefined;
  }

  async setPlayFromStopLocation(enabled: boolean): Promise<void> {
    // The SDK declares a Prop, but builds a WritableProp on supported hosts.
    const prop = this.luna?.preferences?.playFromStopLocation;
    try {
      await (prop as { set?: (v: boolean) => Promise<void> } | undefined)?.set?.(enabled);
    } catch (error) {
      const code = (error as Luna.Error)?.code;
      if (code !== 'uasrv.read_only' && code !== 'uasrv.read_only_property') throw error;
    }
  }

  onTransportChange(listener: () => void) {
    const { location, playStart, playing, looping, loopStart, loopStop } = this.session.transport;
    const stops = [location, playStart, playing, looping, loopStart, loopStop].map(p => p.onChange(listener));
    const prefs = this.luna?.preferences;
    if (prefs?.playFromStopLocation) {
      stops.push(prefs.playFromStopLocation.onChange(listener));
      // Preferences live outside the session's recursive subscription.
      const watch = prefs.watch?.();
      if (watch) {
        stops.push(watch.release);
        void watch.ready.catch(error => this.report(error));
      }
    }
    return () => stops.forEach(stop => stop());
  }

  barNumber(beats: number) {
    return this.session.musical.timeline.barBeat(Math.round(beats * beat)).bar;
  }

  get selectedClipIds(): string[] {
    const context = this.session.context;
    const start = context.selectionStart.value, stop = context.selectionStop.value;
    if (!this.track || start == null || stop == null || stop <= start) return [];
    const selected = context.selectionPlaylists.value;
    const lanes = this.playlists(this.track);
    if (!selected?.length && !context.selectionTracks.value?.includes(this.track.id)) return [];
    const clips = midiClips(selected?.length ? lanes.filter(lane => selected.includes(lane.id)) : lanes);
    return clips.filter(clip => {
      const from = clip.start.value, to = clip.stop.value;
      return from != null && to != null && from < stop && start < to;
    }).map(clip => clip.id);
  }

  gridLines(start: number, end: number, division: Luna.GridValue, modifier: Luna.GridModifier = 'normal') {
    return this.session.musical.timeline.gridTicks(Math.max(0, Math.floor(start * beat)),
      Math.ceil(end * beat), division, modifier).map(tick => tick / beat);
  }

  subscribeView(refresh: () => void, report: (error: unknown) => void) {
    const { context } = this.session;
    const stops = [this.session.musical.timeline.onChange(refresh), this.engine.subscribe(refresh),
      this.session.focusedTrack.onChange(refresh),
      context.selectionStart.onChange(refresh), context.selectionStop.onChange(refresh),
      context.selectionPlaylists.onChange(refresh), context.selectionTracks.onChange(refresh)];
    this.report = report;
    this.refreshView = refresh;
    return () => {
      this.report = console.error;
      this.refreshView = undefined;
      stops.forEach(stop => stop());
    };
  }

  private report: (error: unknown) => void = console.error;
  private refreshView?: () => void;

  private playlists(track?: Luna.Track) {
    return track ? this.session.playlists.items.filter(p => p.trackUid.value === track.id) : [];
  }

  async start() {
    await Promise.all([this.session.playlists.load(), this.session.undoHistory.load(),
      this.store.load(), this.markerStore.load(), this.session.markers?.load().catch(() => {})]);
    for (const entry of this.session.undoHistory.items) this.history.add(entry.id);
    this.work = this.sync();
    await this.work;
  }

  dispose() {
    this.disposed = true;
    this.stops.splice(0).forEach(stop => stop());
    return this.release().catch(console.error);
  }

  audition(pitch: number, velocity: number, on: boolean) {
    if (!on) return this.release(pitch, velocity);
    if (!this.track || this.track !== this.session.focusedTrack.value || this.disposed) throw new Error('No active track');
    const trackId = this.track.id;
    const started = this.midi.sendMidiNote(this.session.uid, trackId, pitch, velocity, true);
    const hit = { pitch, trackId, started };
    this.held.add(hit);
    started.catch(() => this.held.delete(hit));
    return started;
  }

  private async release(pitch?: number, velocity = 0) {
    const hits = [...this.held].filter(hit => pitch === undefined || hit.pitch === pitch);
    // Disposal also waits for releases already queued behind a pending note-on.
    await Promise.all(hits.map(hit => hit.stopping ??= hit.started
      .then(() => this.midi.sendMidiNote(this.session.uid, hit.trackId, hit.pitch, velocity, false))
      .finally(() => this.held.delete(hit))));
  }

  private onFocus = () => {
    this.focusChanged = true;
    if (this.engine.pendingPlan) this.engine.preview();
    this.changed();
  };

  private changed = () => {
    if (!this.writing && !this.disposed)
      this.work = this.work.then(() => this.sync()).catch(error => { if (!this.disposed) this.report(error); });
  };

  private async refreshState(trackId: string) {
    // A field removal need not push. SDK 3.1.4 merges reads, leaving omitted fields cached.
    const path = `${this.store.path}/${trackId}`;
    const mirror = this.session.client.store;
    const cell = mirror.cell(path, 'state'), version = cell.version;
    const reply = await mirror.load(path, { flatvalue: true, commands: false }) as { properties?: { state?: unknown } };
    if (cell.version === version && !parseSaved(reply.properties?.state)) cell.update(undefined);
  }

  private async sync(): Promise<void> {
    if (this.disposed || this.writing) return;
    const session = this.session, track = session.focusedTrack.value;
    await session.playlists.membersReady();
    const lanes = this.playlists(track);
    await Promise.all([track?.effects.load(), ...lanes.map(p => p.clips.load())]);
    const clips = midiClips(lanes);
    await Promise.all(clips.map(c => c.midi.ready()));
    const switched = this.focusChanged || track !== this.track;
    const undoUid = session.undoUid.value;
    if (track && (switched || undoUid !== this.undoUid)) await this.refreshState(track.id);
    const state = track && this.store.value<unknown>(track.id, 'state');
    const raw = state?.value;
    const saved = parseSaved(raw);
    const restore = switched || saved?.revision !== this.revision;
    if (restore && !switched) {
      await Promise.all(clips.map(c => c.midi.refresh()));
      await session.client.settled();
    }
    if (this.disposed || this.writing) return;
    if ((!switched && this.focusChanged) || track !== session.focusedTrack.value || undoUid !== session.undoUid.value ||
        raw !== state?.value) return this.sync();
    this.stops.splice(0).forEach(stop => stop());
    this.stops.push(session.focusedTrack.onChange(this.onFocus), session.undoUid.onChange(this.changed),
      session.playlists.onAnyChange(this.changed, { props: ['trackUid'] }));
    // A new edit also advances undoUid. Only revisiting an entry is history navigation.
    const replay = undoUid !== this.undoUid && (!undoUid || this.history.has(undoUid) || session.canRedo.value);
    if (undoUid) this.history.add(undoUid);
    this.undoUid = undoUid;
    this.focusChanged = false;
    if (replay && this.engine.pendingPlan) this.engine.preview();
    this.track = track;
    const clipsChanged = clips.length !== this.clips.length || clips.some((clip, i) => clip !== this.clips[i]);
    this.clips = clips;
    if (!track || !state) {
      if (switched) this.engine.loadFromClips('', [], getBuiltInMap('gm')!);
      return;
    }
    const refresh = () => this.refreshView?.();
    this.stops.push(track.name.onChange(refresh), ...clips.map(c => c.start.onChange(refresh)),
      state.onChange(this.changed),
      track.effects.onAnyChange(this.changed, { props: ['pluginName'] }));
    for (const lane of lanes) this.stops.push(lane.clips.onAnyChange(this.changed, { props: ['clipType'] }));
    for (const clip of clips) this.stops.push(clip.midi.notes.onChange(this.changed));

    const plugin = track.effects.byId('instrument')?.pluginName.value;
    const changed = plugin !== this.plugin;
    this.plugin = plugin;
    const map = detectBuiltInMapForPlugin(plugin ?? '');
    const rows = read(clips);
    const snapshot = JSON.stringify(rows);
    if (restore || snapshot !== this.snapshot) {
      // Undoing the first save removes the document and may leave a different plugin loaded.
      const original = restore && !switched && !saved && this.engine.originalSourceMapId;
      const source = original ? getBuiltInMap(original) : map;
      const expected = restore ? (saved ? render(saved.doc) : []) : this.engine.getRenderedNotes();
      this.ids = bind(rows, restore ? saved?.ids ?? {} : this.ids, expected);
      this.revision = saved?.revision;
      this.snapshot = snapshot;
      this.engine.loadFromClips(track.id, rows.map(r => ({
        ...r, id: this.ids[r.key], startBeats: r.tick / beat,
      })), source ?? getBuiltInMap('gm')!, restore ? saved?.doc ?? null : undefined);
    } else if (clipsChanged || changed) refresh();
    if (changed && !restore && !replay && this.engine.sourceMapConfirmed) {
      if (map && map.id !== this.engine.activeMapId) await this.engine.requestMapSwitch(map);
      else if (this.engine.pendingPlan) this.engine.preview();
    }
  }

  private async commit(label: string, doc: Document, notes: ClipNote[] | null) {
    const before = read(this.clips);
    const current = midiClips(this.playlists(this.track));
    const prior = parseSaved(this.store.value<unknown>(doc.trackId, 'state').value);
    if (this.disposed || this.track !== this.session.focusedTrack.value || this.track?.id !== doc.trackId ||
        prior?.revision !== this.revision || current.length !== this.clips.length ||
        current.some((c, i) => c !== this.clips[i]) || JSON.stringify(before) !== this.snapshot)
      throw new Error('Track changed, retry the edit');
    const revision = crypto.randomUUID();
    const ids = { ...this.ids };
    const target = new Map(notes?.map(n => [n.id, n]));
    const touched = new Set<Luna.Clip>();
    this.writing = true;
    try {
      await this.session.transaction('Drum Programmer: ' + label, async () => {
        for (const clip of notes ? this.clips : []) {
          const remove: Luna.Note[] = [], add: Luna.ClipNote[] = [];
          const velocities: { note: Luna.Note; velocity: number }[] = [];
          const mute: Luna.Note[] = [], unmute: Luna.Note[] = [];
          for (const r of before) {
            if (r.clipId !== clip.id) continue;
            const n = target.get(ids[r.key])!;
            // Without a note-off only in-place edits are safe.
            if (r.durationBeats && shape(n) !== shape(r)) {
              remove.push(r.note);
              add.push(addition(n));
              delete ids[r.key];
            } else {
              if (n.velocity !== r.velocity) velocities.push({ note: r.note, velocity: n.velocity });
              if (n.muted !== r.muted) (n.muted ? mute : unmute).push(r.note);
            }
          }
          if (!(remove.length || velocities.length || mute.length || unmute.length)) continue;
          touched.add(clip);
          if (remove.length) {
            await clip.midi.deleteNotes(remove);
            await clip.addNotes(add);
          }
          if (velocities.length) await clip.midi.setVelocities(velocities);
          if (mute.length) await clip.midi.setMuted(mute, true);
          if (unmute.length) await clip.midi.setMuted(unmute, false);
        }
        const state = JSON.stringify({ revision, doc, ids });
        await this.store[prior ? 'set' : 'add'](doc.trackId, 'state', state, { undoable: true });
      });
      await Promise.all(Array.from(touched, c => c.midi.refresh()));
      await this.session.client.settled();
      const stored = parseSaved(this.store.value<unknown>(doc.trackId, 'state').value);
      if (stored?.revision !== revision) throw new Error('Document was not saved');
      if (!notes) {
        this.revision = revision;
        return;
      }
      const rows = read(this.clips);
      const bound = bind(rows, ids, notes);
      if (rows.length !== notes.length || rows.some(r => {
        const n = target.get(bound[r.key]);
        return !n || (r.durationBeats && shape(n) !== shape(r)) || n.velocity !== r.velocity || (r.muted && !n.muted);
      })) throw new Error('LUNA did not apply the MIDI edit');
      // addNotes cannot set enabled, and new row IDs are hidden until commit.
      for (const clip of touched) {
        const muted = rows.filter(r => r.clipId === clip.id && !r.muted && target.get(bound[r.key])!.muted);
        if (muted.length) await clip.midi.setMuted(muted.map(r => r.note), true);
      }
      this.revision = revision;
      this.ids = bound;
      this.snapshot = JSON.stringify(read(this.clips));
    } catch (error) {
      await this.restore(touched, before, doc.trackId, prior, ids, target);
      throw error;
    } finally {
      this.writing = false;
      this.changed();
    }
  }

  // A real batch abort rolls back. MockEngine and failures after commit can leave edits visible.
  private async restore(clips: Set<Luna.Clip>, before: Row[], trackId: string,
                        prior: Saved | undefined, retained: Bindings, target: Map<string, ClipNote>) {
    await this.refreshState(trackId);
    const stored = parseSaved(this.store.value<unknown>(trackId, 'state').value);
    if (stored?.revision !== prior?.revision) {
      if (prior) await this.store.set(trackId, 'state', JSON.stringify(prior));
      else await this.store.remove(trackId, 'state');
    }
    for (const clip of clips) {
      await clip.midi.refresh();
      await this.session.client.settled();
      const old = before.filter(r => r.clipId === clip.id);
      const current = read([clip]);
      if (JSON.stringify(old) === JSON.stringify(current)) continue;
      const replaced = old.filter(r => !retained[r.key]);
      const added = new Set(replaced.map(r => shape(target.get(this.ids[r.key])!)));
      const remove = current.filter(r => !retained[r.key] && added.has(shape(r)));
      const kept = new Map(current.filter(r => !remove.includes(r)).map(r => [r.key, r]));
      const missing = old.filter(r => r.durationBeats && !kept.has(r.key));
      const velocities = old.filter(r => kept.has(r.key) && kept.get(r.key)!.velocity !== r.velocity);
      await this.session.transaction('Drum Programmer: Restore notes', async () => {
        if (remove.length) await clip.midi.deleteNotes(remove.map(r => r.note));
        if (missing.length) await clip.addNotes(missing.map(addition));
        if (velocities.length) await clip.midi.setVelocities(velocities.map(r =>
          ({ note: r.note, velocity: r.velocity })));
      });
      await clip.midi.refresh();
      await this.session.client.settled();
      const rows = read([clip]);
      const expected = old.map(r => ({ ...r, id: this.ids[r.key] }));
      const bound = bind(rows, retained, expected);
      const mutes = new Map(expected.map(r => [r.id, r.muted]));
      for (const state of [true, false]) {
        const changed = rows.filter(r => r.muted !== state && mutes.get(bound[r.key]) === state);
        if (changed.length) await clip.midi.setMuted(changed.map(r => r.note), state);
      }
      for (const r of old) delete this.ids[r.key];
      Object.assign(this.ids, bound);
    }
    this.snapshot = JSON.stringify(read(this.clips));
  }
}
