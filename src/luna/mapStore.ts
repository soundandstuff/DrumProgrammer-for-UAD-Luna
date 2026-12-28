import { getBuiltInMap } from '../domain/builtInMaps';
import { normalizeTags, parseDrumMapBundle, parseDrumMapCsv, parseDrumMapJson, parseMlDrumsMpreset } from '../domain/mapParser';
import type { DrumMap } from '../domain/types';

export class MapStore {
  private context: Luna.GlobalStorageContext;
  private queue = Promise.resolve();

  constructor(private readonly luna: Luna.Client) {
    this.context = luna.storage.context('drum-programmer-maps');
  }

  async load(): Promise<DrumMap[]> {
    // Reading the legacy key also loads the whole preferences context from disk.
    const legacy = (await this.context.get('maps')) ?? [];
    if (!Array.isArray(legacy)) throw new Error('Invalid drum map catalog');
    const node = await this.luna.raw.get(`/preferences/${this.context.name}`, { properties: true }) as {
      properties?: Record<string, { value: unknown }>;
    };
    const parse = (value: unknown): DrumMap => ({ ...parseDrumMapJson(JSON.stringify(value)), userPreset: true });
    const maps = legacy.map(parse);
    const legacyIndex = new Map<string, number>();
    for (const [index, map] of maps.entries()) {
      if (getBuiltInMap(map.id) || legacyIndex.has(map.id)) throw new Error('Duplicate drum map ID');
      legacyIndex.set(map.id, index);
    }
    // A per-map key overrides its legacy entry so legacy tag edits never rewrite the shared array.
    const ids = new Set(legacyIndex.keys());
    for (const [key, { value }] of Object.entries(node.properties ?? {})) {
      if (!key.startsWith('map:') || value == null) continue;
      const map = parse(value);
      const index = legacyIndex.get(map.id);
      if (index !== undefined) {
        maps[index] = map;
        legacyIndex.delete(map.id);
        continue;
      }
      if (getBuiltInMap(map.id) || ids.has(map.id)) throw new Error('Duplicate drum map ID');
      ids.add(map.id);
      maps.push(map);
    }
    return maps;
  }

  private enqueue<T>(save: () => Promise<T>) {
    const task = this.queue.then(save);
    this.queue = task.then(() => {}, () => {});
    return task;
  }

  createCustomMap(source: DrumMap, name: string) {
    return this.enqueue(async () => {
      if (!name.trim()) throw new Error('Enter a map name');
      const map = { ...structuredClone(source), id: 'custom-' + crypto.randomUUID(), name: name.trim(), vendor: 'Custom', userPreset: true };
      await this.context.set('map:' + map.id, map);
      return map;
    });
  }

  updateTags(map: DrumMap, tags: string[]) {
    return this.enqueue(async () => {
      if (getBuiltInMap(map.id)) throw new Error('Cannot tag a built-in map');
      const updated = { ...map, userPreset: true, tags: normalizeTags(tags) };
      await this.context.set('map:' + map.id, updated);
      return updated;
    });
  }

  importFile(file: File) {
    return this.enqueue(async () => {
      const text = await file.text();
      const maps = await this.load();
      const info = () => ({ id: 'custom-' + crypto.randomUUID(), name: file.name.replace(/\.[^.]+$/, '') });
      let imported: DrumMap[];
      if (/\.csv$/i.test(file.name)) imported = [parseDrumMapCsv(text, info())];
      else if (/\.(mpreset|xml)$/i.test(file.name)) imported = [parseMlDrumsMpreset(text, info())];
      else imported = parseDrumMapBundle(text).map(map => ({ ...map, id: 'custom-' + crypto.randomUUID() }));
      imported = imported.map(map => ({ ...map, userPreset: true }));
      for (const map of imported) await this.context.set('map:' + map.id, map);
      return [...maps, ...imported];
    });
  }
}
