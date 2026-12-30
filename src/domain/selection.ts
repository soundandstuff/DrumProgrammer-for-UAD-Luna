export type SelectionScope = 'track' | 'clips' | 'selection';

export type SelectableHit = {
  id: string;
  clipId: string;
  pitch: number;
  bar: number;
  beatInBar: number;
  velocity: number;
  ownMuted: boolean;
};

type Hits = readonly SelectableHit[];
type Ids = ReadonlySet<string>;

export function scopedHits(hits: Hits, scope: SelectionScope, selectedIds: Ids, selectedClipIds: Ids) {
  switch (scope) {
    case 'track': return hits;
    case 'clips': return hits.filter(hit => selectedClipIds.has(hit.clipId));
    case 'selection': return hits.filter(hit => selectedIds.has(hit.id));
  }
}

export function selectRowHits(hits: Hits, pitch: number, currentSelected: Ids, additive: boolean) {
  const ids = new Set(additive ? currentSelected : []);
  for (const hit of hits) if (hit.pitch === pitch) ids.add(hit.id);
  return ids;
}

export function selectAllHits(scoped: Hits) {
  return new Set(scoped.map(hit => hit.id));
}

export function invertSelectionHits(scoped: Hits, currentSelected: Ids) {
  const ids = new Set(currentSelected);
  for (const { id } of scoped) if (!ids.delete(id)) ids.add(id);
  return ids;
}

export function selectBarHits(scoped: Hits, bar: number) {
  return selectAllHits(scoped.filter(hit => hit.bar === bar));
}

export function selectBeatHits(scoped: Hits, beats: ReadonlySet<number>) {
  return selectAllHits(scoped.filter(hit => beats.has(hit.beatInBar)));
}

export function selectVelocityHits(scoped: Hits, min: number, max: number) {
  const lo = Math.min(min, max), hi = Math.max(min, max);
  return selectAllHits(scoped.filter(hit => hit.velocity >= lo && hit.velocity <= hi));
}

export function selectMutedHits(scoped: Hits) {
  return selectAllHits(scoped.filter(hit => hit.ownMuted));
}
