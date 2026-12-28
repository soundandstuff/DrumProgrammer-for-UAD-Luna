import type { Document } from '../engine/trackEngine';

export type EditVariantSummary = { id: string; name: string; createdAt: number; updatedAt: number };
export type VariantClipNote = {
  id: string;
  pitch: number;
  channel: number;
  tick: number;
  velocity: number;
  durationBeats: number;
  muted: boolean;
};
export type EditVariant = EditVariantSummary & {
  trackUid: string;
  doc: Document;
  clips: Record<string, VariantClipNote[]>;
};

export function summary({ id, name, createdAt, updatedAt }: EditVariantSummary) {
  return { id, name, createdAt, updatedAt };
}

export class VariantStore {
  constructor(private store: Luna.StorageContext) {}

  load() { return this.store.load(); }

  watch(listener: () => void) {
    let fields: (() => void)[] = [];
    const watchFields = () => {
      fields.forEach(stop => stop());
      fields = (this.store.records.value ?? []).flatMap(key =>
        (key.startsWith('active:') ? ['active'] : ['variant', 'name'])
          .map(field => this.store.value(key, field).onChange(listener)));
    };
    watchFields();
    const records = this.store.records.onChange(() => { watchFields(); listener(); });
    return () => { records(); fields.forEach(stop => stop()); };
  }

  private read(key: string, field: string) {
    const raw = this.store.value(key, field).value;
    if (typeof raw === 'string') {
      try { return JSON.parse(raw); } catch {}
    }
  }

  get(track: string, id: string): EditVariant | undefined {
    const v = this.read(track + ':' + id, 'variant');
    if (v?.trackUid === track && v.id === id && v.doc?.trackId === track && v.clips) {
      const name = this.read(track + ':' + id, 'name');
      return typeof name === 'string' ? { ...v, name } : v;
    }
  }

  list(track: string): EditVariantSummary[] {
    const result: EditVariantSummary[] = [];
    for (const key of this.store.records.value ?? []) {
      if (!key.startsWith(track + ':')) continue;
      const v = this.get(track, key.slice(track.length + 1));
      if (v) result.push(summary(v));
    }
    return result.sort((a, b) => a.createdAt - b.createdAt);
  }

  active(track: string): string | null {
    const key = 'active:' + track;
    return this.store.records.value?.includes(key) ? this.read(key, 'active')?.id ?? null : null;
  }

  activate(track: string, id: string | null, undoable = false) {
    const key = 'active:' + track;
    if (!id) return this.store.remove(key);
    const method = this.store.records.value?.includes(key) ? 'set' : 'add';
    return this.store[method](key, 'active', JSON.stringify({ id }), { undoable });
  }

  write(method: 'add' | 'set', v: EditVariant) {
    return this.store[method](v.trackUid + ':' + v.id, 'variant', JSON.stringify(v));
  }

  async rename(track: string, id: string, name: string) {
    const key = track + ':' + id;
    if (!this.get(track, id)) return;
    const value = JSON.stringify(name);
    // The name lives in its own field, so renaming never rewrites a concurrently saved snapshot.
    if (this.store.value(key, 'name').value === undefined) await this.store.add(key, 'name', value);
    // add keeps an existing value, so another window's concurrent rename still needs this set.
    if (this.store.value(key, 'name').value !== value) await this.store.set(key, 'name', value);
    if (!this.get(track, id)) await this.store.remove(key);
  }

  remove(track: string, id: string) {
    return this.store.remove(track + ':' + id);
  }
}
