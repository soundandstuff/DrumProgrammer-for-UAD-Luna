import { parseRowLayout, type RowLayout } from '../domain/rowLayout';
import { VariantStore, summary, type VariantMeta, type EditVariant, type EditVariantSummary, type VariantClipNote } from './variants';
import { watchGuide, type GuideSegment } from './audioGuide';
import { detectBuiltInMapForPlugin, getBuiltInMap } from '../domain/builtInMaps';
import { LUNA_TICKS_PER_BEAT as beat } from '../domain/transform';
import type { ClipDraft } from '../domain/noteEditing';
import { TrackEngine, render, type Document } from '../engine/trackEngine';

export type SessionMarker = { id: number; name: string; beat: number; color?: string };
export type DrumMarker = { id: string; name: string; beat: number };

type Audition = { pitch: number; trackId: string; started: Promise<void>; stopping?: Promise<void> };
type Bindings = Record<string, string>;
type Saved = { revision: string; doc: Document; ids: Bindings; previousMix?: Document['rowMix'] };
type Target = VariantClipNote & { clipId: string };
type Row = ReturnType<typeof read>[number];

// Keep fractional beats opaque to LUNA's numeric storage and SDK equality check.
// Sessions saved before this change contain the object directly.
function parseSaved(raw: unknown): Saved | undefined {
  if (raw == null) return undefined;
  const saved = (typeof raw === 'string' ? JSON.parse(raw) : raw) as Partial<Saved>;
  if (typeof saved?.revision !== 'string' || !saved.doc || !saved.ids)
    throw new Error('Invalid Drum Programmer session state');
  return { revision: saved.revision, doc: saved.doc, ids: saved.ids, previousMix: saved.previousMix };
}

function midiClips(lanes: Luna.Playlist[]) {
  return lanes.flatMap(lane => lane.clips.items.filter(c => c.clipType.value === 'midi'));
}

// LUNA silently skips deleting and unmuting covered notes.
function checkCoverage(lanes: Luna.Playlist[], clip: Luna.Clip, notes: Luna.Note[], action: 'delete' | 'unmute') {
  if (!notes.length) return;
  const lane = lanes.find(lane => lane.clips.items.includes(clip));
  if (!lane) throw new Error('Playlist changed, retry the edit');
  const higher = midiClips([lane]).filter(other => (other.layer.value ?? 0) > (clip.layer.value ?? 0));
  for (const note of notes) {
    const tick = (clip.start.value ?? 0) + note.startTick;
    if (higher.some(c => c.start.value! <= tick && tick < c.stop.value!))
      throw new Error('LUNA cannot ' + action + ' MIDI ' + note.pitch + ' at clip beat ' + note.startTick / beat +
        ' because it is covered by a higher MIDI clip. Move the covering clip aside in LUNA and try again.');
  }
}

function read(clips: Luna.Clip[]) {
  return clips.flatMap(clip => clip.midi.notes.items.map(note => ({
    key: `${clip.id}:${note.rowid}`, clipId: clip.id, note,
    pitch: note.pitch, velocity: note.velocity, channel: note.channel, muted: note.muted,
    tick: note.startTick, durationBeats: ((note.stopTick ?? note.startTick) - note.startTick) / beat,
  })));
}

function shape(n: Row | Target) {
  return [n.clipId, n.channel, n.pitch, n.tick, Math.round(n.durationBeats * beat)].join(':');
}

function position(n: Row | Target) {
  return [n.clipId, n.pitch, n.tick].join(':');
}

// Reserve exact matches across the whole clip before allowing trimmed or
// channel-normalized replacements to claim a candidate at the same position.
function bind(rows: Row[], ids: Bindings, expected: Target[]): Bindings {
  const bound: Bindings = {};
  const used = new Set<string>();
  for (const r of rows) {
    if (ids[r.key]) used.add(bound[r.key] = ids[r.key]);
  }
  for (const key of [shape, position]) {
    const candidates = new Map<string, Target[]>();
    for (const n of expected) {
      if (used.has(n.id)) continue;
      const k = key(n);
      if (!candidates.has(k)) candidates.set(k, []);
      candidates.get(k)!.push(n);
    }
    for (const r of rows) {
      if (bound[r.key]) continue;
      const matches = candidates.get(key(r));
      if (!matches?.length) continue;
      const best = matches.find(n => n.velocity === r.velocity && n.channel === r.channel)
        ?? matches.find(n => n.velocity === r.velocity)
        ?? matches.find(n => n.channel === r.channel) ?? matches[0];
      matches.splice(matches.indexOf(best), 1);
      bound[r.key] = best.id;
      used.add(best.id);
    }
  }
  for (const r of rows) bound[r.key] ??= crypto.randomUUID();
  return bound;
}

function isApplied(rows: Row[], ids: Bindings, notes: Target[], target: Map<string, Target>): Bindings | null {
  // LUNA can merge simultaneous hits. Verify coverage in both directions.
  const present = new Set(rows.map(position));
  if (notes.some(n => n.durationBeats > 0 && !present.has(position(n)))) return null;
  const bound = bind(rows, ids, notes);
  for (const r of rows) {
    const n = target.get(bound[r.key]);
    if (!n || position(n) !== position(r) || n.velocity !== r.velocity || (r.muted && !n.muted)) return null;
  }
  return bound;
}

function applyError(label: string, clips: Luna.Clip[], rows: Row[], ids: Bindings,
                    notes: Target[], target: Map<string, Target>): Error {
  const where = (n: Row | Target) =>
    'clip ' + (clips.findIndex(c => c.id === n.clipId) + 1) + ', MIDI ' + n.pitch +
    ' at clip beat ' + Number((n.tick / beat).toFixed(3));
  const present = new Set(rows.map(position));
  const missing = notes.filter(n => n.durationBeats > 0 && !present.has(position(n)));
  let detail = 'read-back did not match';
  if (missing.length) {
    detail = missing.length + ' expected note position(s) missing; first: ' + where(missing[0]);
  } else {
    const bound = bind(rows, ids, notes);
    for (const r of rows) {
      const n = target.get(bound[r.key]);
      let mismatch = '';
      if (!n || position(n) !== position(r)) {
        mismatch = 'unexpected note in ' + where(r);
        if (n) mismatch += '; expected ' + where(n);
      } else if (n.velocity !== r.velocity) {
        mismatch = where(r) + ' has velocity ' + r.velocity + '; expected ' + n.velocity;
      } else if (r.muted && !n.muted) {
        mismatch = where(r) + ' is muted; expected unmuted';
      }
      if (mismatch) {
        detail = mismatch;
        break;
      }
    }
  }
  return new Error('LUNA did not apply the MIDI edit (' + label + '): ' + detail +
    '. Expected ' + notes.length + ' notes, read ' + rows.length + '.');
}

function addition(n: Row | Target) {
  return { pitch: n.pitch, channel: n.channel, tick: n.tick,
    velocity: n.velocity, lengthTicks: Math.max(1, Math.round(n.durationBeats * beat)) };
}

// createNotes posts before it reads the new selection and may reject
// during read-back. Only claim a new clip containing exactly our seeds.
async function findSeeds(lane: Luna.Playlist, existing: Set<string>, seeds: readonly Luna.NewNote[]) {
  await lane.clips.reload();
  const candidates = midiClips([lane]).filter(c => !existing.has(c.id) &&
    c.start.value != null && c.start.value <= seeds[0].startTick &&
    c.stop.value != null && c.stop.value > seeds[0].startTick);
  if (candidates.length !== 1) return;
  const [candidate] = candidates;
  await candidate.midi.ready();
  await candidate.midi.refresh();
  await lane.client.settled();
  const rows = candidate.midi.notes.items;
  if (rows.length !== seeds.length) return;
  const starts = new Map(seeds.map(n => [n.startTick, n]));
  const start = candidate.start.value!;
  if (rows.every(n => {
    const seed = starts.get(start + n.startTick);
    return seed && n.pitch === seed.pitch && n.velocity === seed.velocity && n.channel === 0 &&
      n.stopTick === seed.stopTick - start;
  })) return candidate;
}

type LinkWrites = { count: number; restore: boolean; queue: Promise<void> };
const linkWrites = new Map<string, LinkWrites>();

function queueLink<T>(state: LinkWrites, action: () => Promise<T>): Promise<T> {
  const next = state.queue.then(action);
  state.queue = next.then(() => {}, () => {});
  return next;
}

export class LunaAdapter {
  readonly engine = new TrackEngine((label, doc, notes, draft) =>
    this.commit(label, doc, notes, undefined, draft));
  private store: Luna.StorageContext;
  private variantStore: VariantStore;
  private variantWork: Promise<unknown> = Promise.resolve();
  private rowStore: Luna.StorageContext;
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
  private loopSave = Promise.resolve();
  private loopRequest = 0;
  private revision?: string;
  private pendingRowReplay = false;
  private history = new Set<string>();
  private focusChanged = false;
  private undoUid?: string | null;
  private snapshot = '';
  private markerWork: Promise<unknown> = Promise.resolve();
  private work = Promise.resolve();

  constructor(private session: Luna.Session, private luna?: Luna.Client,
              private options?: { settleTimeoutMs?: number }) {
    this.store = session.storage.context('drum-programmer');
    this.variantStore = new VariantStore(session.storage.context('drum-programmer.variants'));
    this.rowStore = session.storage.context('drum-programmer.rows');
    this.markerStore = session.storage.context('drum-programmer.markers');
    this.midi = new Luna.SendMidi(session.client);
  }

  get trackId() { return this.track === this.session.focusedTrack.value ? this.track?.id : undefined; }
  get rowLayout() {
    return parseRowLayout(this.trackId && this.rowStore.value(this.trackId, 'layout').value);
  }

  async setRowLayout(layout: RowLayout) {
    const id = this.trackId;
    if (!id || this.disposed) return;
    const current = this.rowStore.value(id, 'layout').value;
    const value = JSON.stringify(layout);
    if (current === value) return;
    const method = current === undefined ? 'add' : 'set';
    await this.rowStore[method](id, 'layout', value, { undoable: false });
  }

  get midiCapable() {
    const type = this.track?.trackType.value;
    return type === 'instrument' || type === 'midi_matrix';
  }
  get sourceHint() { return detectBuiltInMapForPlugin(this.plugin ?? '')?.id; }
  get trackName() { return this.track?.name.value; }
  get playlistId() { return this.trackId ? this.track?.playlistUid.value : undefined; }
  get clipBounds() {
    const active = this.track && this.session.playlistFor(this.track);
    const playing = new Set(active?.clips.items);
    return new Map(this.clips.map(c => {
      const start = c.start.value ?? 0;
      return [c.id, {
        id: c.id, absoluteStart: start / beat, lengthBeats: ((c.stop.value ?? start) - start) / beat,
        layer: c.layer.value ?? 0, active: playing.has(c),
      }];
    }));
  }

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

  get variants(): EditVariantSummary[] {
    return this.trackId ? this.variantStore.list(this.trackId) : [];
  }

  get activeVariantId(): string | null {
    return this.trackId ? this.variantStore.active(this.trackId) : null;
  }

  onVariantsChange(listener: () => void) {
    return this.variantStore.watch(listener);
  }

  private editVariants<T>(edit: (track: string) => Promise<T>) {
    const track = this.trackId;
    const work = this.variantWork.then(async () => {
      if (!track) return null;
      await this.work;
      if (this.disposed || track !== this.trackId || this.writing || this.engine.saving)
        throw new Error('Track changed, retry the edit');
      return edit(track);
    });
    this.variantWork = work.catch(() => {});
    return work;
  }

  private async saveVariant(trackUid: string) {
    const rows = read(this.clips);
    if (JSON.stringify(rows) !== this.snapshot) throw new Error('Track changed, retry the edit');
    const clips: EditVariant['clips'] = Object.fromEntries(this.clips.map(c => [c.id, []]));
    for (const { clipId, key, note, ...data } of rows)
      clips[clipId].push({ id: this.ids[key], ...data });
    const snapshot = { trackUid, doc: this.engine.document, clips, updatedAt: Date.now() };
    const id = this.activeVariantId;
    const active = id && this.variantStore.get(trackUid, id);
    if (active) await this.variantStore.write('set', { ...summary(active), ...snapshot });
    return snapshot;
  }

  createVariant(name?: string): Promise<EditVariantSummary | null> {
    return this.editVariants(async track => {
      const variants = this.variants;
      const snapshot = await this.saveVariant(track);
      const add = async (name: string) => {
        const createdAt = Math.max(Date.now(), (variants.at(-1)?.createdAt ?? 0) + 1);
        const variant = { ...snapshot, id: crypto.randomUUID(), name, createdAt, updatedAt: createdAt };
        await this.variantStore.write('add', variant);
        const result = summary(variant);
        variants.push(result);
        return result;
      };
      if (!variants.length) await add('V1');
      let next = 1;
      while (variants.some(v => v.name === 'V' + next)) next++;
      const created = await add(name?.trim() || 'V' + next);
      await this.variantStore.activate(track, created.id);
      return created;
    });
  }

  async switchVariant(id: string) {
    await this.editVariants(async track => {
      if (id === this.activeVariantId) return;
      const variant = this.variantStore.get(track, id);
      if (!variant) return;
      await this.applyVariant(variant, true);
    });
  }

  async renameVariant(id: string, name: string) {
    if (!name.trim()) return;
    await this.editVariants(async track => {
      const variant = this.variantStore.get(track, id);
      if (variant) await this.variantStore.rename(track, id, name.trim());
    });
  }

  async updateVariantMeta(id: string, meta: VariantMeta) {
    await this.editVariants(track => this.variantStore.setMeta(track, id, meta));
  }

  async deleteVariant(id: string) {
    await this.editVariants(async track => {
      const variants = this.variants;
      const index = variants.findIndex(v => v.id === id);
      if (index < 0) return;
      if (this.activeVariantId === id) {
        // Load the neighbor so the next auto-save can't overwrite it with the deleted take.
        const neighbor = variants[index + 1] ?? variants[index - 1];
        if (neighbor) await this.applyVariant(this.variantStore.get(track, neighbor.id)!);
        else await this.variantStore.activate(track, null);
      }
      await this.variantStore.remove(track, id);
    });
  }

  private async applyVariant({ id, doc, clips }: EditVariant, saveCurrent = false) {
    const created = new Set(this.store.value<string[]>(doc.trackId, 'createdClips').value);
    const notes: Target[] = [];
    for (const clip of this.clips) {
      const clipId = clip.id;
      const saved = clips[clipId] ?? (created.has(clipId) ? [] : undefined);
      const wanted = new Map(saved?.map(n => [n.id, n]));
      for (const row of read([clip])) {
        const id = this.ids[row.key], target = wanted.get(id);
        // Preserve new LUNA clips and incomplete notes. Only edit velocity and mute on a missing note-off.
        if (!saved || !row.durationBeats || (target && !target.durationBeats)) {
          notes.push({ ...row, id, velocity: target?.velocity ?? row.velocity, muted: target?.muted ?? row.muted });
          wanted.delete(id);
        }
      }
      for (const n of wanted.values()) if (n.durationBeats > 0) notes.push({ ...n, clipId });
    }
    // Rebuilding with preserved new clips or without deleted ones changes the average behind
    // negative Humanize Vel. Keep the restored MIDI velocities as manual bases where it would.
    const merged = new TrackEngine();
    merged.loadFromClips(doc.trackId, notes.map(n => ({ ...n, startBeats: n.tick / beat })), doc.map, doc);
    const next = merged.document;
    const rendered = render(next);
    const velocities = new Map(notes.map(n => [n.id, n.velocity]));
    if (rendered.some((n, i) => n.velocity !== velocities.get(next.notes[i].id)))
      next.notes = next.notes.map((n, i) => rendered[i].velocity === velocities.get(n.id) ? n
        : { ...n, baseVelocity: velocities.get(n.id)!, manualVelocity: true });
    await this.commit('Switch variant', next, notes, { id, saveCurrent });
    this.engine.loadFromClips(doc.trackId, read(this.clips).map(r => ({
      ...r, id: this.ids[r.key], startBeats: r.tick / beat,
    })), doc.map, next);
  }

  get loopRange() {
    const { looping, loopStart, loopStop } = this.session.transport;
    return {
      active: looping.value === true,
      startBeats: (loopStart.value ?? 0) / beat,
      stopBeats: (loopStop.value ?? 0) / beat,
    };
  }

  // deleteNotes selects the target notes, and a linked play selection moves the loop with them.
  private async unlinkEditAndPlay(): Promise<() => Promise<void>> {
    const key = this.session.uid;
    let state = linkWrites.get(key);
    if (!state) {
      state = { count: 0, restore: false, queue: Promise.resolve() };
      linkWrites.set(key, state);
    }
    const shared = state;
    const link = this.session.context.linkEditAndPlay;
    shared.count++;
    const release = () => queueLink(shared, async () => {
      shared.count--;
      if (shared.count > 0) return;
      try {
        if (shared.restore) await link.set(true);
      } catch (error) {
        this.report(error);
      } finally {
        if (shared.count === 0) linkWrites.delete(key);
      }
    });
    try {
      await queueLink(shared, async () => {
        if (link.value === true) {
          await link.set(false);
          shared.restore = true;
        }
      });
    } catch (error) {
      await release();
      throw error;
    }
    return release;
  }

  async setLoop(startBeats: number, stopBeats: number): Promise<void> {
    if (stopBeats <= startBeats) return;
    const startTick = Math.max(0, Math.round(startBeats * beat));
    const stopTick = Math.max(0, Math.round(stopBeats * beat));
    const { loopStart, loopStop } = this.session.transport;
    const readLoop = () => this.session.client.store.load(this.session.path, {
      children: false, commands: false, propfilter: ['loop_start', 'loop_stop', 'looping'],
    });
    const request = ++this.loopRequest;
    const superseded = () => request !== this.loopRequest;

    // Saves run one at a time, and a newer drag replaces any save that hasn't written yet.
    const save = this.loopSave.then(async () => {
      if (superseded()) return;
      // With edit and play selections linked, LUNA's loop follows the timeline selection.
      // Setting only loop_start/loop_stop left the host range empty in the live trace.
      await this.session.context.select({ startTick, stopTick });
      if (superseded()) return;
      await loopStart.set(startTick);
      await loopStop.set(stopTick);
      await readLoop();
      if (superseded()) return;
      if (loopStart.value !== startTick || loopStop.value !== stopTick) {
        await loopStop.set(stopTick);
        await readLoop();
      }
    });
    this.loopSave = save.catch(() => {});
    return save;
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

  get bpm(): number {
    try {
      const timeline = this.session.musical.timeline;
      const bpm = timeline.tempoLoaded ? timeline.tempoAt(0) : 120;
      return Number.isFinite(bpm) && bpm > 0 ? bpm : 120;
    } catch {
      return 120;
    }
  }

  get lengthShift() {
    try {
      const timeline = this.session.musical.timeline;
      if (timeline.tempoLoaded) return (absoluteBeat: number, ms: number) => {
        const start = Math.round(absoluteBeat * beat);
        return (timeline.tickAtSeconds(timeline.seconds(start) + ms / 1000) - start) / beat;
      };
    } catch { /* Beat-based edits remain available without a tempo map. */ }
  }

  timedNudge(position: number, direction: number): number {
    try {
      const timeline = this.session.musical.timeline;
      if (timeline.tempoLoaded) {
        const tick = Math.round(position * beat);
        const delta = (timeline.tickAtSeconds(timeline.seconds(tick) + direction * 0.01) - tick) / beat;
        if (Number.isFinite(delta)) return delta;
      }
    } catch {
      // Use the same fallback as when the tempo map is unavailable.
    }
    return direction * this.bpm / 6000;
  }

  get timeSignature() {
    return this.session.transport.timeSignature.value ?? { numerator: 4, denominator: 4 };
  }

  barStartBeats(beats: number): number {
    try {
      const bar = this.barNumber(beats);
      const start = this.session.musical.timeline.tickAt({ bar }) / beat;
      if (Number.isFinite(start)) return start;
    } catch {
      // The session timeline may still be loading.
    }
    return Math.floor(beats);
  }

  nextBeatTick(beats: number): number {
    const tick = Math.round(beats * beat);
    try {
      const lines = this.session.musical.timeline.gridTicks(tick, tick + 2 * beat, 'beat', 'normal');
      const next = lines.find(line => line > tick);
      if (next !== undefined) return next;
    } catch {
      // The session timeline may still be loading.
    }
    return (Math.floor(beats + 1e-6) + 1) * beat;
  }

  formatBarBeat(tick: number): string {
    try {
      const position = this.session.musical.timeline.barBeat(tick);
      return `${position.bar}|${position.beat}`;
    } catch {
      return '–|–';
    }
  }

  barTick(bar: number) {
    return this.session.musical.timeline.tickAt({ bar });
  }

  barBeat(beats: number): { bar: number; beat: number } {
    try {
      const position = this.session.musical.timeline.barBeat(Math.round(beats * beat));
      return { bar: position.bar, beat: position.beat };
    } catch {
      const count = Math.max(1, this.timeSignature.numerator || 4);
      const index = Math.floor(beats / count);
      return { bar: index + 1, beat: Math.floor(beats - index * count) + 1 };
    }
  }

  barNumber(beats: number) {
    return this.session.musical.timeline.barBeat(Math.round(beats * beat)).bar;
  }

  draftRange(range: number | 'loop' | 'selection', at = this.playheadBeats): ClipDraft {
    const trackId = this.trackId, playlistId = this.track?.playlistUid.value;
    if (!trackId || !playlistId) throw new Error('Focus a MIDI track with an active playlist');
    let startTick: number, stopTick: number;
    if (range === 'loop') {
      const { looping, loopStart, loopStop } = this.session.transport;
      if (!looping.value) throw new Error('Enable a loop in LUNA first');
      startTick = loopStart.value ?? 0;
      stopTick = loopStop.value ?? 0;
    } else if (range === 'selection') {
      const { selectionStart, selectionStop } = this.session.context;
      startTick = selectionStart.value ?? 0;
      stopTick = selectionStop.value ?? 0;
    } else {
      const bar = this.barNumber(at);
      const timeline = this.session.musical.timeline;
      startTick = timeline.tickAt({ bar });
      stopTick = timeline.tickAt({ bar: bar + range });
    }
    const draft = { id: crypto.randomUUID(), trackId, playlistId, startTick, stopTick };
    this.checkDraft(draft);
    return draft;
  }

  private checkDraft({ trackId, playlistId, startTick, stopTick }: ClipDraft, ignore?: Luna.Clip) {
    const track = this.track;
    const lane = this.session.playlists.byId(playlistId);
    if (!track || this.trackId !== trackId || track.playlistUid.value !== playlistId ||
        !lane || lane.trackUid.value !== trackId)
      throw new Error('Track or playlist changed. Start a new draft');
    if (track.frozen.value || lane.frozen.value) throw new Error('Unfreeze the track first');
    if (!this.midiCapable)
      throw new Error('Focus an instrument or MIDI track');
    if (!Number.isSafeInteger(startTick) || !Number.isSafeInteger(stopTick) || stopTick <= startTick)
      throw new Error('Choose a non-empty range in LUNA');
    for (const c of lane.clips.items) {
      if (c === ignore) continue;
      if (c.start.value == null || c.stop.value == null) throw new Error('Waiting for clip bounds');
      if (c.start.value < stopTick && c.stop.value > startTick)
        throw new Error('Range overlaps clip “' + (c.name.value || c.id) + '”');
    }
    return lane;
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
    const selectionChanged = () => { if (!this.writing) refresh(); };
    const stops = [this.session.musical.timeline.onChange(refresh), this.engine.subscribe(refresh),
      this.session.focusedTrack.onChange(refresh),
      context.selectionStart.onChange(selectionChanged), context.selectionStop.onChange(selectionChanged),
      context.selectionPlaylists.onChange(selectionChanged), context.selectionTracks.onChange(selectionChanged)];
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
      this.store.load(), this.rowStore.load(), this.markerStore.load(), this.variantStore.load(), this.session.markers?.load().catch(() => {})]);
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
    const created = mirror.cell(path, 'createdClips'), createdVersion = created.version;
    const reply = await mirror.load(path, { flatvalue: true, commands: false }) as { properties?: { state?: unknown; createdClips?: unknown } };
    if (created.version === createdVersion && !reply.properties?.createdClips) created.update(undefined);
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
    // The history notification can precede the MIDI push.
    if (undoUid !== this.undoUid) this.pendingRowReplay = !switched && !!replay;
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
    this.stops.push(track.name.onChange(refresh), track.playlistUid.onChange(refresh),
      ...clips.flatMap(c => [c.start.onChange(refresh), c.stop.onChange(refresh)]),
      this.rowStore.value(track.id, 'layout').onChange(refresh),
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
      const checkRowMix = !switched && (replay || this.pendingRowReplay);
      const midiChanged = snapshot !== this.snapshot;
      this.pendingRowReplay = false;
      this.snapshot = snapshot;
      let document = restore ? saved?.doc ?? null : undefined;
      // Stored row mix can lag behind restored MIDI. Match the notes before
      // importing their mute flags as individual note edits.
      if (saved && checkRowMix && (saved.previousMix || saved.doc.rowMix)) {
        const base = document ?? this.engine.document;
        for (const rowMix of [saved.doc.rowMix, saved.previousMix]) {
          const candidate = { ...base, rowMix };
          const flags = new Map(render(candidate).map(n => [n.id, n.muted]));
          if (flags.size === rows.length && rows.every(r => flags.get(this.ids[r.key]) === r.muted)) {
            document = candidate;
            if (!midiChanged && rowMix !== saved.doc.rowMix) this.pendingRowReplay = true;
            break;
          }
        }
      }
      this.engine.loadFromClips(track.id, rows.map(r => ({
        ...r, id: this.ids[r.key], startBeats: r.tick / beat,
      })), source ?? getBuiltInMap('gm')!, document);
      // Undo and redo replay a recorded state. Reconciling it would push a new edit and drop redo.
      const mix = this.engine.hasRowMix;
      if (!replay && (mix || expected.some(n => n.link))) {
        const desired = new Map(this.engine.getRenderedNotes().filter(n => mix || n.link).map(n => [n.id, n.muted]));
        const notes = rows.map(({ key, note, ...row }) => ({
          ...row, id: this.ids[key], muted: desired.get(this.ids[key]) ?? row.muted,
        }));
        if (notes.some((n, i) => n.muted !== rows[i].muted)) {
          try {
            const reconciled = await this.commit(mix ? 'Apply row mute/solo' : 'Sync choke mute', this.engine.document, notes);
            if (reconciled) this.engine.loadFromClips(track.id, read(clips).map(r => ({
              ...r, id: this.ids[r.key], startBeats: r.tick / beat,
            })), reconciled.map, reconciled);
          } catch (error) {
            if (!this.disposed) this.report(error);
          }
        }
      }
    } else if (clipsChanged || changed) refresh();
    if (changed && !restore && !replay && this.engine.sourceMapConfirmed) {
      if (map && map.id !== this.engine.activeMapId) await this.engine.requestMapSwitch(map);
      else if (this.engine.pendingPlan) this.engine.preview();
    }
  }

  private async createClip(draft: ClipDraft, doc: Document, prior?: Saved) {
    const lane = this.checkDraft(draft);
    const { trackId, startTick, stopTick } = draft;
    const fresh = doc.notes.filter(n => n.clipId === draft.id);
    if (!fresh.length || trackId !== doc.trackId) throw new Error('Invalid drum clip draft');
    const absolute = fresh.map(n => {
      const start = startTick + Math.round(n.baseStartBeats * beat);
      return { pitch: n.originalMidi, velocity: n.baseVelocity, startTick: start,
        stopTick: start + Math.round(n.durationBeats * beat) };
    });
    const seeds = fresh.some(n => n.channel !== 0) ? absolute.slice(0, 1) : absolute;
    const before = read(this.clips);
    const known = new Set(before.map(row => this.ids[row.key]));
    const additions = render(doc).filter(n => n.clipId !== draft.id && !known.has(n.id));
    const touched = new Set<Luna.Clip>();
    const existing = new Set(lane.clips.items.map(c => c.id));
    const registry = this.store.value<string[]>(trackId, 'createdClips');
    const previous = registry.value;
    const revision = crypto.randomUUID();
    let created: Luna.Clip | undefined;
    this.writing = true;
    let releaseLink: (() => Promise<void>) | undefined;
    try {
      releaseLink = await this.unlinkEditAndPlay();
      const { clip, notes } = await lane.createNotes(seeds).catch(async error => {
        created = await findSeeds(lane, existing, seeds);
        throw error;
      });
      const returned = new Set(notes.map(n => n.rowid));
      if (existing.has(clip.id) || !lane.clips.items.includes(clip) || clip.midi.notes.items.some(n => !returned.has(n.rowid))) {
        // createNotes can land in a clip that moved under the stroke.
        const inserted = notes.filter(n => !this.ids[clip.id + ':' + n.rowid]);
        if (inserted.length) await clip.midi.deleteNotes(inserted);
        throw new Error('Range overlaps clip “' + (clip.name.value || clip.id) + '”');
      }
      created = clip;
      this.checkDraft(draft, clip);
      if (clip.start.value !== startTick || clip.stop.value !== stopTick)
        await clip.trim(startTick, stopTick);
      await clip.midi.refresh();
      await this.session.client.settled();
      const start = clip.start.value;
      if (start !== startTick || clip.stop.value !== stopTick)
        throw new Error('LUNA did not apply the requested clip bounds');
      fresh.forEach((n, i) => {
        n.clipId = clip.id;
        n.baseStartBeats = (absolute[i].startTick - start) / beat;
      });
      const all = render(doc);
      const targets = new Map(all.map(n => [n.id, n]));
      const expected = all.filter(n => n.clipId === clip.id);
      const target = new Map(expected.map(n => [shape(n), n]));
      const matches = (rows: Row[]) => rows.length === expected.length &&
        new Set(rows.map(shape)).size === expected.length &&
        rows.every(r => target.get(shape(r))?.velocity === r.velocity && !r.muted);
      // SDK note ticks already account for midiSourceStart. A left trim can
      // leave that origin unchanged and move the seeds in session time.
      const rows = read([clip]);
      this.checkDraft(draft, clip);
      if (this.disposed || parseSaved(this.store.value(trackId, 'state').value)?.revision !== this.revision ||
          JSON.stringify(read(this.clips)) !== this.snapshot)
        throw new Error('Track changed, retry the edit');
      const current = midiClips(this.playlists(this.track));
      if (!current.includes(clip) || current.length !== this.clips.length + 1 ||
          this.clips.some(c => !current.includes(c))) throw new Error('Playlist changed, retry the edit');
      this.clips = current;
      const ids = { ...this.ids };
      const replace = !matches(rows);
      if (!replace) for (const row of rows) ids[row.key] = target.get(shape(row))!.id;
      await this.session.transaction('Drum Programmer: New Drum Clip', async () => {
        for (const other of current) {
          const add = additions.filter(n => n.clipId === other.id);
          if (!add.length) continue;
          touched.add(other);
          await other.addNotes(add.map(addition));
        }
        if (replace) {
          if (rows.length) await clip.midi.deleteNotes(rows.map(r => r.note));
          await clip.addNotes(expected.map(addition));
        }
        const state = JSON.stringify({ revision, doc, ids });
        await this.store[prior ? 'set' : 'add'](trackId, 'state', state, { undoable: true });
        await this.store[previous ? 'set' : 'add'](trackId, 'createdClips',
          [...(previous ?? []), clip.id], { undoable: true });
      });
      const deadline = performance.now() + (this.options?.settleTimeoutMs ?? 2000);
      for (;;) {
        await Promise.all([clip, ...touched].map(c => c.midi.refresh()));
        await this.session.client.settled();
        if (parseSaved(this.store.value(trackId, 'state').value)?.revision !== revision ||
            !registry.value?.includes(clip.id)) throw new Error('Document was not saved');
        if (clip.start.value !== startTick || clip.stop.value !== stopTick)
          throw new Error('Clip bounds changed during creation');
        const actual = read([clip]);
        const live = read(current);
        const bound = isApplied(live, ids, all, targets);
        if (matches(actual) && bound) {
          this.checkDraft(draft, clip);
          if (JSON.stringify(live.filter(r => known.has(bound[r.key]))) !== this.snapshot)
            throw new Error('Track changed during creation');
          for (const c of [clip, ...touched]) {
            const muted = live.filter(r => r.clipId === c.id && targets.get(bound[r.key])!.muted && !r.muted);
            if (muted.length) await c.midi.setMuted(muted.map(r => r.note), true);
          }
          this.ids = bound;
          break;
        }
        if (performance.now() >= deadline) throw new Error('New clip notes did not match the stroke');
        await new Promise(resolve => setTimeout(resolve, 60));
      }
      this.revision = revision;
      this.snapshot = JSON.stringify(read(this.clips));
    } catch (error) {
      try {
        if (created) await created.delete();
      } finally {
        this.clips = this.clips.filter(c => c !== created);
        if (touched.size) await this.restore(touched, before, trackId, prior, { ...this.ids }, additions);
        await this.refreshState(trackId);
        if (parseSaved(this.store.value(trackId, 'state').value)?.revision === revision) {
          if (prior) await this.store.set(trackId, 'state', JSON.stringify(prior));
          else await this.store.remove(trackId, 'state');
        }
        if (created && registry.value?.includes(created.id)) {
          if (previous) await this.store.set(trackId, 'createdClips', previous);
          else await this.store.remove(trackId, 'createdClips');
        }
      }
      throw new Error('Could not create drum clip. ' + (error instanceof Error ? error.message : error));
    } finally {
      await releaseLink?.();
      this.writing = false;
      this.changed();
    }
  }

  private async commit(label: string, doc: Document, notes: Target[] | null, variant?: { id: string; saveCurrent: boolean }, draft?: ClipDraft) {
    const checkTrack = () => {
      const before = read(this.clips);
      const lanes = this.playlists(this.track);
      const current = midiClips(lanes);
      const prior = parseSaved(this.store.value<unknown>(doc.trackId, 'state').value);
      if (this.disposed || this.track !== this.session.focusedTrack.value || this.track?.id !== doc.trackId ||
          prior?.revision !== this.revision || current.length !== this.clips.length ||
          current.some((c, i) => c !== this.clips[i]) || JSON.stringify(before) !== this.snapshot)
        throw new Error('Track changed, retry the edit');
      return { before, lanes, prior };
    };
    if (this.writing) throw new Error('Track changed, retry the edit');
    const { before, lanes, prior } = checkTrack();
    if (draft) return this.createClip(draft, doc, prior);
    const revision = crypto.randomUUID();
    const ids = { ...this.ids };
    const target = new Map(notes?.map(n => [n.id, n]));
    const additions = new Map(target);
    const touched = new Set<Luna.Clip>();
    const edits = (notes ? this.clips : []).flatMap(clip => {
      const remove: Luna.Note[] = [];
      const velocities: { note: Luna.Note; velocity: number }[] = [];
      const mute: Luna.Note[] = [], unmute: Luna.Note[] = [];
      for (const r of before) {
        if (r.clipId !== clip.id) continue;
        const n = target.get(ids[r.key]);
        // Preserve incomplete hits unless explicitly removed.
        if (!n || (r.durationBeats && shape(n) !== shape(r))) {
          remove.push(r.note);
          delete ids[r.key];
        } else if (n) {
          additions.delete(n.id);
          if (n.velocity !== r.velocity) velocities.push({ note: r.note, velocity: n.velocity });
          if (n.muted !== r.muted) (n.muted ? mute : unmute).push(r.note);
        }
      }
      const add = Array.from(additions.values()).filter(n => n.clipId === clip.id && n.durationBeats > 0);
      if (!(remove.length || add.length || velocities.length || mute.length || unmute.length)) return [];
      return [{ clip, remove, add, velocities, mute, unmute }];
    });
    const checkEdits = (lanes: Luna.Playlist[]) => {
      for (const { clip, remove, unmute } of edits) {
        checkCoverage(lanes, clip, remove, 'delete');
        checkCoverage(lanes, clip, unmute, 'unmute');
      }
    };
    checkEdits(lanes);
    const variantId = variant?.id;
    const previous = variantId ? this.activeVariantId : null;
    this.writing = true;
    let releaseLink: (() => Promise<void>) | undefined;
    let transactionStarted = false;
    try {
      if (variant?.saveCurrent) {
        await this.saveVariant(doc.trackId);
        checkEdits(checkTrack().lanes);
      }
      releaseLink = await this.unlinkEditAndPlay();
      transactionStarted = true;
      await this.session.transaction('Drum Programmer: ' + label, async () => {
        for (const { clip, remove, add, velocities, mute, unmute } of edits) {
          touched.add(clip);
          if (remove.length) await clip.midi.deleteNotes(remove);
          if (add.length) await clip.addNotes(add.map(addition));
          if (velocities.length) await clip.midi.setVelocities(velocities);
          if (mute.length) await clip.midi.setMuted(mute, true);
          if (unmute.length) await clip.midi.setMuted(unmute, false);
        }
        const previousMix = this.engine.hasRowMix ? this.engine.rowMix : undefined;
        const state = JSON.stringify({ revision, doc, ids, previousMix });
        await this.store[prior ? 'set' : 'add'](doc.trackId, 'state', state, { undoable: true });
        if (variantId) await this.variantStore.activate(doc.trackId, variantId, true);
      });
      // Batch MIDI deltas can arrive after commit, even after the first refresh.
      const deadline = performance.now() + (this.options?.settleTimeoutMs ?? 2000);
      let rows: Row[], bound: Bindings | null;
      for (;;) {
        await Promise.all(Array.from(touched, c => c.midi.refresh()));
        await this.session.client.settled();
        const stored = parseSaved(this.store.value<unknown>(doc.trackId, 'state').value);
        if (stored?.revision !== revision) throw new Error('Document was not saved');
        if (!notes) {
          this.revision = revision;
          return;
        }
        rows = read(this.clips);
        bound = isApplied(rows, ids, notes, target);
        if (bound) break;
        const remaining = deadline - performance.now();
        if (remaining <= 0) throw applyError(label, this.clips, rows, ids, notes, target);
        await new Promise(resolve => setTimeout(resolve, Math.min(60, remaining)));
      }
      // addNotes cannot set enabled, and new row IDs are hidden until commit.
      for (const clip of touched) {
        const muted = rows.filter(r => r.clipId === clip.id && !r.muted && target.get(bound[r.key])!.muted);
        if (muted.length) await clip.midi.setMuted(muted.map(r => r.note), true);
      }
      this.pendingRowReplay = false;
      this.revision = revision;
      this.ids = bound;
      rows = read(this.clips);
      this.snapshot = JSON.stringify(rows);
      // A merged hit has no live row. Rebuild from the same rows used for the snapshot.
      const liveIds = new Set(Object.values(bound));
      if (notes.some(n => n.durationBeats > 0 && !liveIds.has(n.id))) {
        const reconciled = new TrackEngine();
        reconciled.loadFromClips(doc.trackId, rows.map(r => ({
          ...r, id: bound[r.key], startBeats: r.tick / beat,
        })), doc.map, doc);
        return reconciled.document;
      }
    } catch (error) {
      // A failed preflight must never restore over a concurrent edit.
      if (!transactionStarted) throw error;
      await this.restore(touched, before, doc.trackId, prior, ids, Array.from(additions.values()));
      if (variantId && this.variantStore.active(doc.trackId) === variantId)
        await this.variantStore.activate(doc.trackId, previous);
      throw error;
    } finally {
      await releaseLink?.();
      this.writing = false;
      this.changed();
    }
  }

  // A real batch abort rolls back. MockEngine and failures after commit can leave edits visible.
  private async restore(clips: Set<Luna.Clip>, before: Row[], trackId: string,
                        prior: Saved | undefined, retained: Bindings, additions: Target[]) {
    await this.refreshState(trackId);
    const repairs = [];
    const added = new Set(additions.map(position));
    await Promise.all(Array.from(clips, clip => clip.midi.refresh()));
    await this.session.client.settled();
    for (const clip of clips) {
      const old = before.filter(r => r.clipId === clip.id);
      const current = read([clip]);
      if (JSON.stringify(old) === JSON.stringify(current)) continue;
      const remove = current.filter(r => !retained[r.key] && added.has(position(r)));
      repairs.push({ clip, old, current, remove });
    }
    const stored = parseSaved(this.store.value<unknown>(trackId, 'state').value);
    if (stored?.revision !== prior?.revision) {
      if (prior) await this.store.set(trackId, 'state', JSON.stringify(prior));
      else await this.store.remove(trackId, 'state');
    }
    for (const { clip, old, current, remove } of repairs) {
      const kept = new Map(current.filter(r => !remove.includes(r)).map(r => [r.key, r]));
      const missing = old.filter(r => !kept.has(r.key));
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
