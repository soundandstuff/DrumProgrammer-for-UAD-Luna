import { Luna } from '@uaudio/luna-builder-sdk';
import { expect, it } from 'vitest';
import { getBuiltInMap } from '../domain/builtInMaps';
import { MapStore } from './mapStore';

it('serializes local imports and reloads validated maps with independent IDs', async () => {
  const mock = new Luna.MockEngine();
  const client = await Luna.connect({ port_: mock.port() });
  try {
    const store = new MapStore(client);
    const csv = new File(['Name,Note,Midi Value\nKick,C1,36'], 'Kit.csv');
    const json = new File([JSON.stringify(getBuiltInMap('gm'))], 'map.json');
    await expect(store.importFile(new File(['bad'], 'bad.csv'))).rejects.toThrow('CSV');
    const [, saved] = await Promise.all([store.importFile(csv), store.importFile(json), store.importFile(csv)]);
    expect(saved.map(m => m.name)).toEqual(['Kit', 'General MIDI']);
    const loaded = await new MapStore(client).load();
    expect(loaded.slice(0, 2)).toEqual(saved);
    expect(new Set(['gm', ...loaded.map(m => m.id)]).size).toBe(4);
    await client.storage.context('drum-programmer-maps').set('maps', [{ ...saved[0], entries: [] }]);
    await expect(store.load()).rejects.toThrow('entries');
  } finally {
    await client.close();
  }
});
