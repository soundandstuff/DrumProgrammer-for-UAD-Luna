import { Luna } from '@uaudio/luna-builder-sdk';
import { expect, it } from 'vitest';
import { getBuiltInMap } from '../domain/builtInMaps';
import { serializeDrumMapBundle } from '../domain/mapParser';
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
    expect(loaded.every(map => map.userPreset)).toBe(true);
    expect(loaded.slice(0, 2)).toEqual(saved);
    expect(new Set(['gm', ...loaded.map(m => m.id)]).size).toBe(4);
    await client.storage.context('drum-programmer-maps').set('maps', [{ ...saved[0], entries: [] }]);
    await expect(store.load()).rejects.toThrow('entries');
  } finally {
    await client.close();
  }
});

it('keeps both concurrent imports from separate editors alongside legacy maps', async () => {
  const mock = new Luna.MockEngine();
  const legacy = { ...getBuiltInMap('gm'), id: 'legacy', name: 'Legacy' };
  mock.preferenceFiles.set('drum-programmer-maps', { maps: [legacy] });
  const first = await Luna.connect({ port_: mock.port() });
  const second = await Luna.connect({ port_: mock.port() });
  try {
    const csv = 'Name,Note,Midi Value\nKick,C1,36';
    const results = await Promise.all([
      new MapStore(first).importFile(new File([csv], 'One.csv')),
      new MapStore(second).importFile(new File([csv], 'Two.csv')),
    ]);
    expect(results.map(maps => maps.at(-1)?.name)).toEqual(['One', 'Two']);
    const loaded = await new MapStore(first).load();
    expect(loaded.map(map => map.name).sort()).toEqual(['Legacy', 'One', 'Two']);
    expect(await first.storage.context('drum-programmer-maps').get('maps')).toEqual([legacy]);
  } finally {
    await Promise.all([first.close(), second.close()]);
  }
});

it('persists a named copy and appends every bundled map with a fresh ID', async () => {
  const client = await Luna.connect({ port_: new Luna.MockEngine().port() });
  try {
    const store = new MapStore(client);
    const base = getBuiltInMap('gm')!;
    const copy = await store.createCustomMap(base, ' Kit ');
    expect(copy).toMatchObject({ name: 'Kit', vendor: 'Custom', userPreset: true, entries: base.entries });
    const tagged = await store.updateTags(copy, [' Rock ', 'rock', '', 'Live']);
    const bundle = new File([serializeDrumMapBundle([base, tagged])], 'maps.json');
    const maps = await store.importFile(bundle);
    expect(maps.map(m => m.tags)).toEqual([['Rock', 'Live'], undefined, ['Rock', 'Live']]);
    expect(maps.map(m => m.name)).toEqual(['Kit', base.name, 'Kit']);
    expect(new Set(maps.filter(m => m.id.startsWith('custom-')).map(m => m.id)).size).toBe(3);
    expect(await store.load()).toEqual(maps);
  } finally {
    await client.close();
  }
});

it('keeps concurrent legacy tag edits from separate editors without duplicate map IDs', async () => {
  const mock = new Luna.MockEngine();
  const legacy = [{ ...getBuiltInMap('ml-drums')!, id: 'legacy-a' }, { ...getBuiltInMap('gm')!, id: 'legacy-b' }];
  mock.preferenceFiles.set('drum-programmer-maps', { maps: legacy });
  const first = await Luna.connect({ port_: mock.port() });
  const second = await Luna.connect({ port_: mock.port() });
  try {
    const store = new MapStore(first);
    const [a, b] = await store.load();
    expect(a.userPreset).toBe(true);
    await Promise.all([store.updateTags(a, ['Live']), new MapStore(second).updateTags(b, ['Rock'])]);
    const tagged = await store.load();
    expect(tagged.map(map => [map.id, map.tags])).toEqual([['legacy-a', ['Live']], ['legacy-b', ['Rock']]]);
    await store.updateTags(tagged[0], []);
    expect(await store.load()).toEqual([{ ...a, tags: [] }, { ...b, tags: ['Rock'] }]);
    expect(await first.storage.context('drum-programmer-maps').get('maps')).toEqual(legacy);
  } finally {
    await Promise.all([first.close(), second.close()]);
  }
});
