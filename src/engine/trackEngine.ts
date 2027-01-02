import { linkedPitch, prepareChoke } from '../domain/choke';
import { prepareOrnament } from '../domain/ornaments';
import { planLength, type ExpressionEdit, type Shift } from '../domain/noteLength';
import { mappedRows } from '../domain/rowLayout';
import { introducesOverlap } from '../domain/noteEditing';
import {
  position, editable, editTransforms, planInsert, planNudge, type Bounds, type ClipDraft, type NoteEdit,
} from '../domain/noteEditing';
import { getBuiltInMap } from '../domain/builtInMaps';
import { applyRemapDecisions, canonicalizeNotes, type RawNote } from '../domain/remapper';
import { applyScopedTransforms, LUNA_TICKS_PER_BEAT, scopeMatcher, type RenderedNote } from '../domain/transform';
import type {
  CanonicalNote, DrumMap, HumanizeConfig, QuantizeConfig, RemapPlan, RowMix, TrackDocument, TransformScope,
} from '../domain/types';

export interface Document extends TrackDocument {
  map: DrumMap;
  sourceMapId?: string;
  originalSourceMapId?: string;
  notes: (CanonicalNote & { userMuted: boolean })[];
}

type Decisions = Document['decisions'];
type Input = RawNote & { muted: boolean };
type Commit = (label: string, doc: Document, notes: ClipNote[] | null, draft?: ClipDraft) => Promise<Document | void>;
export type ClipNote = ReturnType<typeof render>[number];

function ornamentParents(notes: CanonicalNote[]) {
  return new Set(notes.flatMap(n => n.link?.kind === 'ornament' ? [n.link.parentId] : []));
}

function moveDelta(rendered: RenderedNote[], ids: Set<string>, deltaBeats: number) {
  for (const note of rendered) {
    if (ids.has(note.id))
      deltaBeats = Math.max(deltaBeats, -Math.max(0, note.startBeats));
  }
  return deltaBeats;
}

function normalizeScope(scope: TransformScope): TransformScope {
  switch (scope.kind) {
    case 'track': return { kind: 'track' };
    case 'clips': return { kind: 'clips', clipIds: [...new Set(scope.clipIds)].sort() };
    case 'selection': return { kind: 'selection', noteIds: [...new Set(scope.noteIds)].sort() };
  }
}

function normalizeMix(mix?: RowMix): RowMix | undefined {
  if (!mix) return;
  const pitches = (values: number[]) => [...new Set(values)]
    .filter(p => Number.isInteger(p) && p >= 0 && p <= 127).sort((a, b) => a - b);
  const muted = pitches(mix.muted), solo = pitches(mix.solo);
  if (muted.length || solo.length) return { muted, solo };
}

function deriveRowMix(stored: RowMix | undefined, notes: Input[]) {
  if (!stored) return;
  const audible = new Set(notes.filter(n => !n.muted).map(n => n.pitch));
  const muted = stored.muted.filter(p => !audible.has(p));
  // Solos act together. Any audible hit outside the set contradicts the whole set.
  const solo = [...audible].every(p => stored.solo.includes(p)) ? stored.solo : [];
  return normalizeMix({ muted, solo });
}

export function render(doc: Document) {
  const notes = applyScopedTransforms(doc.notes, doc.transforms);
  // A null target means the imported voicing, including alternative pitches.
  const plan = doc.targetMapId ? applyRemapDecisions(notes, doc.map, doc.decisions) : null;
  const pitches = new Map(plan?.assignments.map(a => [a.noteId, a.midi]));
  const remapMuted = new Set(plan?.mutedNoteIds);
  const rowMuted = new Set(doc.rowMix?.muted), rowSolo = new Set(doc.rowMix?.solo);
  const hasSolo = rowSolo.size > 0;
  const rendered = notes.map((note, i) => {
    const pitch = note.pinnedPitch ?? note.exactPitch ?? pitches.get(note.id) ?? note.originalMidi;
    const ownMuted = doc.notes[i].userMuted || (note.exactPitch == null && remapMuted.has(note.id));
    const mixMuted = rowMuted.has(pitch) || (hasSolo && !rowSolo.has(pitch));
    return { ...note, pitch, ownMuted, muted: ownMuted || mixMuted };
  });
  if (notes.some(n => n.link)) {
    const byId = new Map(rendered.map(n => [n.id, n]));
    for (const child of rendered) {
      if (!child.link) continue;
      const parent = byId.get(child.link.parentId);
      if (parent) {
        child.muted = child.ownMuted || parent.muted || rowMuted.has(child.pitch);
        child.ownMuted = child.ownMuted || parent.ownMuted;
      }
    }
  }
  return rendered;
}

export class TrackEngine {
  private doc!: Document;
  private pending?: { map: DrumMap; decisions: Decisions; plan: RemapPlan };
  private listeners = new Set<() => void>();
  private busy = false;

  constructor(private commit?: Commit) {}

  get activeMap() { return structuredClone(this.doc?.map); }
  get sourceMapConfirmed() { return this.doc?.sourceMapConfirmed === true; }
  get sourceMapId() { return this.doc?.sourceMapId; }
  get originalSourceMapId() { return this.doc?.originalSourceMapId ?? this.sourceMapId; }
  get activeMapId() { return this.doc?.map.id; }
  get document() { return structuredClone(this.doc); }
  get rowMix(): RowMix {
    return structuredClone(this.doc?.rowMix) ?? { muted: [], solo: [] };
  }
  get hasRowMix() { return !!this.doc?.rowMix; }
  get customNames() { return { ...this.doc?.customNames }; }
  get transforms() { return structuredClone(this.doc.transforms); }
  get saving() { return this.busy; }
  get pendingMap() { return structuredClone(this.pending?.map); }
  get pendingPlan() { return structuredClone(this.pending?.plan); }
  getRenderedNotes() { return render(this.doc); }

  subscribe(listener: () => void) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private notify() { this.listeners.forEach(listener => listener()); }

  loadFromClips(trackId: string, notes: Input[], map: DrumMap, saved?: Document | null,
                storedMutes?: Pick<Document, 'rowMix' | 'notes'>) {
    if (this.busy) throw new Error('Edit in progress');
    const previous = saved === undefined && this.doc?.trackId === trackId ? this.doc : saved;
    const old = new Map(previous ? render(previous).map(n => [n.id, n]) : []);
    const imported = canonicalizeNotes(notes, previous?.map ?? map);
    const bases = new Map(previous?.notes.map(n => [n.id, n]));
    const live = new Map(notes.map(n => [n.id, n]));
    // Recheck the stored mix on every chunk, even if an earlier chunk hid it.
    const mixSource = storedMutes ?? previous;
    const rowMix = deriveRowMix(mixSource?.rowMix, notes);
    const individual = rowMix && new Map(mixSource?.notes.map(n => [n.id, n.userMuted]));
    const next = imported.map((note, i) => {
      const row = notes[i], last = old.get(note.id), base = bases.get(note.id);
      if (!previous) return { ...note, userMuted: row.muted };
      if (!note.durationBeats) note.pinnedPitch = row.pitch;
      if (!last || !base) return { ...note, userMuted: row.muted, manualTiming: true, manualVelocity: true };
      // Compare each column against the last render, never against the base.
      if (row.pitch === last.pitch) {
        note.articulationId = base.articulationId;
        note.originalMidi = base.originalMidi;
        if (base.exactPitch != null) note.exactPitch = base.exactPitch;
      }
      const moved = Math.round(row.startBeats * LUNA_TICKS_PER_BEAT) !== last.tick;
      const velocityChanged = row.velocity !== last.velocity;
      if (base.lengthEdit && Math.round(row.durationBeats * LUNA_TICKS_PER_BEAT) ===
          Math.round(last.durationBeats * LUNA_TICKS_PER_BEAT)) note.lengthEdit = { ...base.lengthEdit };
      if (note.lengthEdit && base.chokedByLength) note.chokedByLength = true;
      if (!velocityChanged) {
        if (base.velocityShape) note.velocityShape = base.velocityShape;
        note.baseVelocity = base.baseVelocity;
      }
      if (base.link) {
        const parent = live.get(base.link.parentId);
        if (!moved && row.pitch === last.pitch && parent && parent.clipId === row.clipId &&
            parent.pitch === old.get(parent.id)?.pitch &&
            Math.round(parent.startBeats * LUNA_TICKS_PER_BEAT) === old.get(parent.id)?.tick)
          note.link = base.link;
        else return { ...note, manualTiming: true, manualVelocity: true, userMuted: row.muted };
      } else if (!moved) note.baseStartBeats = base.baseStartBeats;
      if (moved || base.manualTiming) note.manualTiming = true;
      if (velocityChanged || base.manualVelocity) note.manualVelocity = true;
      // Start with the individual flag from before the row control was applied.
      // A partial replay may have temporarily exposed a row mute as an individual mute.
      const userMuted = row.muted && (individual?.get(note.id) ?? base.userMuted);
      return { ...note, userMuted };
    });
    const parents = ornamentParents(next);
    for (const n of next) {
      const ornament = bases.get(n.id)?.ornament;
      if (ornament && parents.has(n.id)) n.ornament = ornament;
    }
    this.doc = {
      version: 1, trackId, map: structuredClone(map), sourceMapId: map.id,
      targetMapId: null, transforms: [], decisions: [],
      ...previous, notes: next, rowMix,
      // Saved documents from before source selection already have a configured map.
      sourceMapConfirmed: previous?.sourceMapConfirmed ?? !!previous,
    };
    // Keep every host mute no longer explained by a row or remap. Conversely,
    // a host unmute can override a remap mute at the hit's current pitch.
    if (rowMix || this.doc.targetMapId) {
      const rendered = render({ ...this.doc, transforms: [] });
      rendered.forEach((hit, i) => {
        if (hit.muted === notes[i].muted) return;
        if (notes[i].muted) {
          const note = next[i];
          const exactPitch = note.exactPitch;
          if (exactPitch != null) {
            delete note.exactPitch;
            const [restored] = render({ ...this.doc, transforms: [], notes: [note] });
            if (restored.muted && restored.pitch === notes[i].pitch) return;
            note.exactPitch = exactPitch;
          }
          note.userMuted = true;
        } else next[i].exactPitch = notes[i].pitch;
      });
    } else {
      next.forEach((note, i) => { note.userMuted = notes[i].muted; });
    }
    if (!previous || saved) this.pending = undefined;
    if (this.pending) this.preview(this.pending.map, this.pending.decisions);
    else this.notify();
  }

  toggleRowMute(pitch: number) {
    return this.toggleRow(pitch, 'muted', 'Mute row', 'Unmute row');
  }

  toggleRowSolo(pitch: number) {
    return this.toggleRow(pitch, 'solo', 'Solo row', 'Unsolo row');
  }

  private async toggleRow(pitch: number, key: keyof RowMix, enable: string, disable: string) {
    if (!Number.isInteger(pitch) || pitch < 0 || pitch > 127) return;
    const mix = this.rowMix;
    const index = mix[key].indexOf(pitch);
    if (index < 0) mix[key].push(pitch);
    else mix[key].splice(index, 1);
    await this.edit(index < 0 ? enable : disable, { rowMix: normalizeMix(mix) });
  }

  async clearRowMix() {
    if (this.hasRowMix) await this.edit('Clear mute/solo', { rowMix: undefined });
  }

  async setCustomName(key: string, value: string) {
    const customNames = this.customNames;
    const name = value.trim();
    if ((customNames[key] ?? '') === name) return;
    if (name) customNames[key] = name;
    else delete customNames[key];
    await this.edit('Rename instrument', { customNames }, true);
  }

  async setInitialSourceMap(mapId: string, catalog: readonly DrumMap[] = []) {
    const map = mapId === this.activeMapId ? this.doc.map
      : catalog.find(m => m.id === mapId) ?? getBuiltInMap(mapId);
    if (!map) throw new Error('Unknown source map');
    const ids = new Map(map.entries.map(entry => [entry.midi, entry.articulationId]));
    const current = this.getRenderedNotes();
    // Store only each note's own mute; a linked note inherits its parent's mute when rendered.
    const independent = this.doc.notes.some(n => n.link)
      ? render({ ...this.doc, transforms: [], notes: this.doc.notes.map(({ link, ...n }) => n) })
      : current;
    const notes = this.doc.notes.map((note, i) => ({
      ...note, originalMidi: current[i].pitch, userMuted: independent[i].ownMuted,
      articulationId: ids.get(current[i].pitch) ?? null,
    }));
    await this.edit('Set source map', {
      originalSourceMapId: this.originalSourceMapId,
      map, sourceMapId: map.id, sourceMapConfirmed: true, notes, targetMapId: null, decisions: [],
    }, true);
  }

  private async edit(label: string, patch: Partial<Document>, displayOnly = false, draft?: ClipDraft) {
    if (this.busy) throw new Error('Edit in progress');
    const next = { ...this.doc, ...structuredClone(patch) };
    if (patch.notes?.some(n => n.ornament)) {
      const parents = ornamentParents(next.notes);
      for (const n of next.notes) if (n.ornament && !parents.has(n.id)) delete n.ornament;
    }
    // A display-only edit must never reconcile or rewrite MIDI.
    let rendered = displayOnly ? null : render(next);
    if (rendered?.some(n => !n.durationBeats)) {
      const current = new Map(render(this.doc).map(note => [note.id, note]));
      next.notes = next.notes.slice();
      for (const [i, after] of rendered.entries()) {
        const before = current.get(after.id)!;
        if (after.durationBeats || (before.startBeats === after.startBeats && before.pitch === after.pitch)) continue;
        next.notes[i] = {
          ...next.notes[i], baseStartBeats: before.startBeats, manualTiming: true, pinnedPitch: before.pitch,
        };
      }
      rendered = render(next);
    }
    // LUNA pairs each note-off with the earliest open note of the same pitch, so overlapping
    // same-pitch notes read back with swapped or lost ends and later edits corrupt them.
    if (rendered && !patch.map && introducesOverlap(render(this.doc), rendered))
      throw new Error('Edit would overlap another hit of the same pitch');
    this.busy = true;
    try {
      if (patch.map) this.notify();
      const reconciled = draft
        ? await this.commit?.(label, next, rendered, draft)
        : await this.commit?.(label, next, rendered);
      this.doc = reconciled ?? next;
      if (patch.map) this.pending = undefined;
    } finally {
      this.busy = false;
      this.notify();
    }
  }

  private row(pitch: number) {
    return this.doc.map.entries.find(e => e.midi === pitch)?.articulationId ?? null;
  }

  private preserveRows(notes: Document['notes']) {
    if (!this.doc.targetMapId) return;
    const plan = applyRemapDecisions(notes, this.doc.map, this.doc.decisions);
    const pitches = new Map(plan.assignments.map(a => [a.noteId, a.midi]));
    for (const note of notes) {
      if (note.articulationId === null || pitches.get(note.id) !== note.originalMidi)
        note.exactPitch = note.originalMidi;
    }
  }

  private rowKey(pitch: number) {
    return mappedRows(this.doc.map).get(pitch)?.key ?? `pitch:${pitch}`;
  }

  async applyExpression(label: string, edit: ExpressionEdit, bounds: Bounds, shift?: Shift) {
    if (this.pending) throw new Error('Finish the map switch first');
    if (edit.kind === 'ornament') {
      const plan = prepareOrnament(this.getRenderedNotes(), this.doc.map, edit.noteIds, bounds);
      const result = plan(edit.options, shift);
      const { added, removed, parents, velocityShapes } = result;
      if (!added.length && !removed.size && !parents.size && !velocityShapes.size) return result;
      const notes = this.doc.notes.filter(n => !removed.has(n.id)).map(n => {
        if (!parents.has(n.id) && !velocityShapes.has(n.id)) return n;
        const next = { ...n };
        if (parents.has(n.id)) next.ornament = parents.get(n.id) ?? undefined;
        if (velocityShapes.has(n.id)) next.velocityShape = velocityShapes.get(n.id) ?? undefined;
        return next;
      });
      const fresh = added.map(n => ({ ...n, id: crypto.randomUUID() }));
      this.preserveRows(fresh);
      await this.edit(label, { notes: [...notes, ...fresh],
        ...(fresh.length || removed.size ? { transforms: editTransforms(this.doc, removed) } : {}) });
      return result;
    }
    if (edit.kind === 'choke') {
      const plan = prepareChoke(this.getRenderedNotes(), this.doc.map, edit.noteIds, bounds);
      const result = plan(edit.options, shift);
      const { changes, added, removed } = result;
      if (!changes.size && !added.length && !removed.size) return result;
      const notes = this.doc.notes.filter(n => !removed.has(n.id)).map(n => {
        const durationBeats = changes.get(n.id);
        if (durationBeats === undefined) return n;
        const next = { ...n, durationBeats };
        if (!result.restore.has(n.id)) {
          next.lengthEdit ??= { originalBeats: n.durationBeats };
          next.chokedByLength = true;
        } else {
          delete next.lengthEdit;
          delete next.chokedByLength;
        }
        return next;
      });
      const fresh = added.map(n => ({ ...n, id: crypto.randomUUID() }));
      this.preserveRows(fresh);
      await this.edit(label, { notes: [...notes, ...fresh],
        ...(fresh.length || removed.size ? { transforms: editTransforms(this.doc, removed) } : {}) });
      return result;
    }
    const result = planLength(this.getRenderedNotes(), edit, bounds, shift);
    const { changes, defaultLength } = result;
    const patch: Partial<Document> = {};
    if (defaultLength) {
      const key = this.rowKey(defaultLength.pitch);
      if (this.doc.defaultLengths?.[key] !== defaultLength.beats)
        patch.defaultLengths = { ...this.doc.defaultLengths, [key]: defaultLength.beats };
    }
    if (changes.size) patch.notes = this.doc.notes.map(note => {
      const durationBeats = changes.get(note.id);
      if (durationBeats === undefined) return note;
      const next = { ...note, durationBeats };
      delete next.chokedByLength;
      if (edit.length.kind === 'reset') delete next.lengthEdit;
      else next.lengthEdit ??= { originalBeats: note.durationBeats };
      return next;
    });
    if (patch.notes || patch.defaultLengths) await this.edit(label, patch, !patch.notes);
    return result;
  }

  async applyNoteEdit(label: string, edit: NoteEdit, bounds: Bounds) {
    if (this.pending) throw new Error('Finish the map switch first');
    if (this.busy) throw new Error('Edit in progress');
    const rendered = this.getRenderedNotes();
    if (edit.kind === 'insert' || edit.kind === 'paste') {
      if (edit.kind === 'insert' && this.doc.defaultLengths) {
        const durationBeats = this.doc.defaultLengths[this.rowKey(edit.pitch)];
        if (durationBeats) edit = { ...edit, durationBeats };
      }
      const { fresh, existing, sources } = planInsert(edit, rendered, bounds);
      if (edit.draft && !fresh.length) throw new Error('Draw a hit inside the draft');
      const added: Document['notes'] = fresh.map(hit => ({
        ...hit, id: crypto.randomUUID(), manualTiming: true, manualVelocity: true,
        articulationId: edit.kind === 'insert' ? this.row(edit.pitch) : hit.articulationId ?? null,
      }));
      if (added.length) {
        const copies = new Map(sources.map((h, i) => [h.sourceId, added[i]]));
        sources.forEach(({ link }, i) => {
          if (!link) return;
          const parent = copies.get(link.parentId), child = added[i];
          if (!parent) return;
          const grace = link.kind === 'ornament';
          if (parent.clipId !== child.clipId || (grace ? child.baseStartBeats >= parent.baseStartBeats
            : child.baseStartBeats <= parent.baseStartBeats))
            throw new Error(grace ? 'Paste grace notes before their parent in the same clip'
              : 'Paste the choke after its parent in the same clip');
          if (grace) parent.ornament = { kind: parent.ornament ? 'drag' : 'flam' };
          child.link = { ...link, parentId: parent.id, offsetBeats: child.baseStartBeats - parent.baseStartBeats };
        });
        this.preserveRows(added);
        await this.edit(label, {
          notes: [...this.doc.notes, ...added], transforms: editTransforms(this.doc),
          ...(!this.doc.notes.length && { sourceMapConfirmed: true }),
        }, false, edit.draft);
      }
      const selected = added.map(n => n.id);
      if (edit.kind === 'paste') return { selected, skipped: edit.hits.length - selected.length };
      return { selected: [...existing, ...selected], skipped: 0 };
    }

    const requested = new Set('pitches' in edit ? edit.pitches.keys() : edit.noteIds);
    const ids = new Set(rendered.filter(n => requested.has(n.id) && editable(n, bounds)).map(n => n.id));
    const skipped = requested.size - ids.size;
    const pitches = new Map('pitches' in edit ? edit.pitches : []);
    const byId = new Map(rendered.map(n => [n.id, n]));
    for (const child of rendered) {
      if (!child.link || !ids.has(child.link.parentId)) continue;
      if (!editable(child, bounds)) throw new Error('Cannot edit a hidden or incomplete linked note');
      ids.add(child.id);
      const parent = byId.get(child.link.parentId)!;
      const pitch = pitches.get(parent.id);
      if (pitch != null) pitches.set(child.id, linkedPitch(this.doc.map, child, parent.pitch, pitch));
    }
    if (edit.kind === 'move' || edit.kind === 'nudge') {
      const delta = Math.round(edit.deltaBeats * LUNA_TICKS_PER_BEAT);
      for (const n of rendered) {
        if (!n.link || !ids.has(n.link.parentId)) continue;
        const tick = n.tick + delta;
        if (tick < 0 || tick >= Math.round(bounds.get(n.clipId)!.lengthBeats * LUNA_TICKS_PER_BEAT))
          throw new Error('Move would push a linked note outside the clip');
      }
    }
    if (ids.size && 'pitches' in edit) {
      const delta = edit.kind === 'move' ? moveDelta(rendered, ids, edit.deltaBeats) : 0;
      const occupied = new Set(rendered.filter(n => !ids.has(n.id))
        .map(n => position(n.clipId, n.pitch, n.tick)));
      const changed: Document['notes'] = [];
      const notes = this.doc.notes.map((n, i) => {
        if (!ids.has(n.id)) return n;
        const pitch = pitches.get(n.id)!;
        if (!Number.isInteger(pitch) || pitch < 0 || pitch > 127) throw new Error('Invalid articulation pitch');
        const start = rendered[i].startBeats + delta;
        const tick = Math.round(start * LUNA_TICKS_PER_BEAT);
        const key = position(n.clipId, pitch, tick);
        if (occupied.has(key)) throw new Error('Articulation change would overlap another hit');
        occupied.add(key);
        if (n.link && ids.has(n.link.parentId) && pitch === rendered[i].pitch) return n;
        const next = { ...n, originalMidi: pitch, articulationId: this.row(pitch) };
        if (n.link && !ids.has(n.link.parentId)) {
          delete next.link;
          next.baseStartBeats = start;
        }
        if (edit.kind === 'move') {
          next.baseStartBeats = start;
          next.manualTiming = true;
        }
        delete next.exactPitch;
        changed.push(next);
        return next;
      });
      this.preserveRows(changed);
      await this.edit(label, { notes });
    } else if (ids.size && edit.kind === 'delete') {
      await this.edit(label, {
        notes: this.doc.notes.filter(n => !ids.has(n.id)), transforms: editTransforms(this.doc, ids),
      });
    } else if (ids.size && edit.kind === 'nudge') {
      const starts = planNudge(rendered, ids, edit.deltaBeats, bounds);
      if (!starts.size) return { skipped, clamped: true };
      await this.edit(label, { notes: this.doc.notes.map(n => starts.has(n.id)
        ? { ...n, baseStartBeats: starts.get(n.id)!, manualTiming: true,
            ...(n.link && !ids.has(n.link.parentId) && { link: undefined }) } : n) });
    }
    return { skipped };
  }

  moveNotes(noteIds: string[], deltaBeats: number, bounds?: Bounds) {
    if (this.pending) throw new Error('Finish the map switch first');
    if (bounds && this.doc.notes.some(n => n.link))
      return this.applyNoteEdit('Move notes', { kind: 'nudge', noteIds, deltaBeats }, bounds);
    const ids = new Set(noteIds);
    const rendered = this.getRenderedNotes();
    deltaBeats = moveDelta(rendered, ids, deltaBeats);
    return this.edit('Move notes', { notes: this.doc.notes.map((n, i) => ids.has(n.id)
      ? { ...n, baseStartBeats: rendered[i].startBeats + deltaBeats, manualTiming: true,
          ...(n.link && !ids.has(n.link.parentId) && { link: undefined }) } : n) });
  }

  async setVelocities(updates: { id: string; velocity: number }[]) {
    const values = new Map(updates.map(({ id, velocity }) => {
      if (!Number.isInteger(velocity) || velocity < 1 || velocity > 127)
        throw new RangeError('Velocity must be an integer from 1 to 127');
      return [id, velocity];
    }));
    await this.edit('Change velocities', { notes: this.doc.notes.map(n =>
      values.has(n.id) ? { ...n, baseVelocity: values.get(n.id)!, manualVelocity: true, velocityShape: undefined } : n) });
  }

  private transformPatch(entry: Document['transforms'][number]) {
    // Map replacement keeps the original position, including for legacy scopes.
    const settings = new Map<string, typeof entry>();
    for (const setting of [...this.doc.transforms, entry]) {
      const scope = normalizeScope(setting.scope);
      settings.set(JSON.stringify([!!setting.quantize, scope]), { ...setting, scope });
    }
    const matches = scopeMatcher(entry.scope);
    const notes = this.doc.notes.map(note => {
      if (note.link || !matches(note)) return note;
      const next = { ...note };
      if (entry.quantize?.strength || entry.quantize?.swing || entry.humanize?.maxOffsetBeats) {
        delete next.manualTiming;
      }
      if (entry.humanize?.maxVelocityChange) delete next.manualVelocity;
      return next;
    });
    return { transforms: [...settings.values()], notes };
  }

  setQuantize(quantize: QuantizeConfig, scope: TransformScope = { kind: 'track' }) {
    return this.edit('Quantize', this.transformPatch({ scope, quantize, humanize: null }));
  }

  setHumanize(humanize: HumanizeConfig, scope: TransformScope = { kind: 'track' }) {
    return this.edit('Humanize', this.transformPatch({ scope, humanize, quantize: null }));
  }

  previewQuantize(quantize: QuantizeConfig, scope: TransformScope = { kind: 'track' }): RenderedNote[] {
    const { notes, transforms } = this.transformPatch({ scope, quantize, humanize: null });
    return applyScopedTransforms(notes, transforms);
  }

  previewHumanize(humanize: HumanizeConfig, scope: TransformScope = { kind: 'track' }): RenderedNote[] {
    const { notes, transforms } = this.transformPatch({ scope, humanize, quantize: null });
    return applyScopedTransforms(notes, transforms);
  }

  preview(map?: DrumMap, decisions = this.doc.decisions) {
    if (map && this.busy) throw new Error('Edit in progress');
    if (!map) {
      this.pending = undefined;
      this.notify();
      return [];
    }
    return this.showPlan(map, decisions, applyRemapDecisions(this.doc.notes, map, decisions));
  }

  private showPlan(map: DrumMap, decisions: Decisions, plan: RemapPlan) {
    this.pending = plan.unmatched.length ? { map: structuredClone(map), decisions, plan } : undefined;
    this.notify();
    return structuredClone(plan.unmatched);
  }

  // A copy has the same entries, so the performance keeps its current pitches.
  adoptMapCopy(map: DrumMap) {
    if (this.busy) throw new Error('Edit in progress');
    return this.edit('Copy map', { map, ...(this.doc.targetMapId && { targetMapId: map.id }) }, true);
  }

  private switchMap(map: DrumMap, decisions = this.doc.decisions) {
    const notes = this.doc.notes.map(({ exactPitch, ...note }) => note);
    const moves = new Map<number, Set<number>>();
    const { muted, solo } = this.rowMix;
    const controlled = new Set([...muted, ...solo]);
    if (controlled.size) {
      const before = render(this.doc);
      const after = render({ ...this.doc, notes, map, targetMapId: map.id, decisions });
      before.forEach((note, i) => {
        if (!controlled.has(note.pitch)) return;
        // edit() keeps incomplete hits on their current pitch.
        const destination = after[i].durationBeats ? after[i].pitch : note.pitch;
        const targets = moves.get(note.pitch) ?? new Set<number>();
        targets.add(destination);
        moves.set(note.pitch, targets);
      });
      const empty = [...controlled].filter(pitch => !moves.has(pitch));
      const probes = canonicalizeNotes(empty.map(pitch => ({
        id: String(pitch), clipId: '', pitch, channel: 0, startBeats: 0, durationBeats: 1, velocity: 1,
      })), this.doc.map);
      const plan = applyRemapDecisions(probes, map, decisions);
      const assigned = new Map(plan.assignments.map(a => [a.noteId, a.midi]));
      const remapMuted = new Set(plan.mutedNoteIds);
      for (const probe of probes) {
        const target = assigned.get(probe.id);
        if (target !== undefined) moves.set(probe.originalMidi, new Set([target]));
        else if (remapMuted.has(probe.id) || probe.articulationId === null)
          moves.set(probe.originalMidi, new Set([probe.originalMidi]));
      }
    }
    const remap = (pitch: number) => [...(moves.get(pitch) ?? [])];
    const rowMix = normalizeMix({ muted: muted.flatMap(remap), solo: solo.flatMap(remap) });
    return this.edit('Switch map', { notes, map, rowMix, targetMapId: map.id, decisions, sourceMapConfirmed: true });
  }

  async requestMapSwitch(map: DrumMap) {
    const groups = this.preview(map);
    if (!groups.length) await this.switchMap(map);
    return groups;
  }

  async applyUnmatchedDecisions(choices: Decisions) {
    if (this.busy) throw new Error('Edit in progress');
    if (!this.pending) throw new Error('No pending map switch');
    const { map, decisions } = this.pending;
    const all = [...decisions, ...structuredClone(choices)];
    const plan = applyRemapDecisions(this.doc.notes, map, all);
    if (plan.unmatched.length) return this.showPlan(map, all, plan);
    // Keep the original unresolved rows available until Apply succeeds.
    await this.switchMap(map, all);
    return [];
  }
}
