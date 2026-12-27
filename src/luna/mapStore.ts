import { getBuiltInMap } from '../domain/builtInMaps';
import { parseDrumMapCsv, parseDrumMapJson } from '../domain/mapParser';
import type { DrumMap } from '../domain/types';

export class MapStore {
  private context: Luna.GlobalStorageContext;
  private queue = Promise.resolve();

  constructor(luna: Luna.Client) {
    this.context = luna.storage.context('drum-programmer-maps');
  }

  async load(): Promise<DrumMap[]> {
    const stored = await this.context.get('maps');
    if (stored === undefined) return [];
    if (!Array.isArray(stored)) throw new Error('Invalid drum map catalog');
    const ids = new Set<string>();
    return stored.map(value => {
      const map = parseDrumMapJson(JSON.stringify(value));
      if (getBuiltInMap(map.id) || ids.has(map.id)) throw new Error('Duplicate drum map ID');
      ids.add(map.id);
      return map;
    });
  }

  importFile(file: File) {
    const task = this.queue.then(async () => {
      const text = await file.text();
      const maps = await this.load();
      const id = 'custom-' + crypto.randomUUID();
      const map = /\.csv$/i.test(file.name)
        ? parseDrumMapCsv(text, { id, name: file.name.slice(0, -4) })
        : { ...parseDrumMapJson(text), id };
      maps.push(map);
      await this.context.set('maps', maps);
      return maps;
    });
    this.queue = task.then(() => {}, () => {});
    return task;
  }
}
