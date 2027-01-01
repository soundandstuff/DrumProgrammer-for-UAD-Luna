import { expect, it } from 'vitest';
import { getBuiltInMap } from '../domain/builtInMaps';
import { instrumentOf } from '../domain/instruments';
import { drumMapEntry } from '../domain/mapParser';
import { layoutRows, visibleRows } from './rowFilter';

it('groups articulations by instrument and retains numbered drums and cymbals', () => {
  const group = (name: string) => instrumentOf(drumMapEntry(name, 'C3', 60));
  for (const name of ['Ride Bell', 'Ride Edge', 'Ride Choke', 'Ride 1 Bow Tip'])
    expect(group(name)).toEqual(group('Ride'));
  expect(group('Ride 2 Bell').name).toBe('Ride 2');
  expect(group('Crash 1 Choke')).toEqual(group('Crash 1'));
  expect(group('Crash 2')).not.toEqual(group('Crash 1'));
  expect(group('Racktom 2 Hit').name).toBe('Rack Tom 2');
  expect(group('Rack Tom 1 Rim').name).toBe('Rack Tom 1');
  expect(group('Floor Tom 1').name).toBe('Floor Tom 1');
  expect(group('Tin Lid').name).toBe('Tin Lid');
  expect(group('Tin Lid')).not.toEqual(group('Tin Cup'));
  expect(instrumentOf(undefined).name).toBe('Unmapped');
});

it('orders groups by the highest remaining pitch and folds only their visible children', () => {
  const map = getBuiltInMap('gm')!;
  const notes = [38, 42, 44, 51, 52, 60].map(pitch => ({ pitch }));
  const layout = { grouped: true, collapsed: ['hi-hat'], flatOrder: [], groupOrder: [], childOrder: {} };
  const rows = (hideUnmapped = true, hideUnused = true) =>
    layoutRows(map, visibleRows(map, notes, hideUnmapped, hideUnused), layout);
  expect(rows().map(r => r.pitch ?? r.name)).toEqual(['China 1', 52, 'Ride', 51, 'Hi-Hat', 'Snare', 38]);
  expect(rows()[4].children?.map(r => r.pitch)).toEqual([44, 42]);
  expect(rows(false)[0].name).toBe('Unmapped');
  expect(rows(true, false)[0].name).toBe('Ride 2');
});
