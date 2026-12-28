import { getBuiltInMap } from '../domain/builtInMaps';
import { parseDrumMapCsv, parseDrumMapJson, parseMlDrumsMpreset } from '../domain/mapParser';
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
    const stored = [...legacy];
    for (const [key, { value }] of Object.entries(node.properties ?? {})) {
      if (key.startsWith('map:') && value != null) stored.push(value);
    }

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
      const info = { id, name: file.name.replace(/\.[^.]+$/, '') };
      let map: DrumMap;
      if (/\.csv$/i.test(file.name)) map = parseDrumMapCsv(text, info);
      else if (/\.(mpreset|xml)$/i.test(file.name)) map = parseMlDrumsMpreset(text, info);
      else map = { ...parseDrumMapJson(text), id };
      await this.context.set(`map:${id}`, map);
      // The picker uses the last item to name this import.
      return [...maps, map];
    });
    this.queue = task.then(() => {}, () => {});
    return task;
  }
}
