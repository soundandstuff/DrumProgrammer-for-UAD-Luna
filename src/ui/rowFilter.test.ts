import { expect, it } from 'vitest';
import { getBuiltInMap } from '../domain/builtInMaps';
import { instrumentOf } from '../domain/instruments';
import { drumMapEntry } from '../domain/mapParser';
import { parseRowLayout } from '../domain/rowLayout';
import { layoutRows, resetRowOrder, rowMove, visibleRows } from './rowFilter';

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

it('moves between visible rows while preserving filtered and absent slots and appending new keys', () => {
  const map = getBuiltInMap('gm')!;
  const notes = [51, 44, 42, 38, 36].map(pitch => ({ pitch }));
  const [ride, pedal, closed, snare, kick] = visibleRows(map, notes).map(row => row.key);
  const layout = { ...parseRowLayout(null), flatOrder: [closed, pedal, 'absent', ride] };
  const rows = layoutRows(map, visibleRows(map, notes.filter(n => n.pitch !== 44)), layout);
  const action = rowMove(rows, 1);
  expect(action.move(layout, 1)).toBe(layout);
  expect(action.move(layout, 0).flatOrder).toEqual([ride, pedal, 'absent', closed, snare, kick]);
});

it('moves whole groups across expanded children and limits child moves to siblings', () => {
  const map = getBuiltInMap('gm')!;
  const visible = visibleRows(map, [51, 44, 42, 38].map(pitch => ({ pitch })));
  const layout = { ...parseRowLayout(null), grouped: true, collapsed: ['snare'] };
  const rows = layoutRows(map, visible, layout);
  const header = rowMove(rows, 5);
  expect(header.boundaries).toEqual([0, 2, 5, 6]);
  const child = rowMove(rows, 3);
  expect(child.boundaries).toEqual([3, 4, 5]);
  expect(child.move(layout, 2)).toBe(layout);
  const moved = header.move(child.move(layout, 1), 0);
  expect(layoutRows(map, visible, moved).map(r => r.pitch ?? r.name))
    .toEqual(['Snare', 'Ride', 51, 'Hi-Hat', 42, 44]);
});

it('resets only the active order and keeps collapsed groups', () => {
  const layout = { grouped: true, collapsed: ['ride'], flatOrder: ['a'], groupOrder: ['ride'], childOrder: { ride: ['b'] } };
  const reset = resetRowOrder(layout);
  expect(reset).toEqual({ ...layout, groupOrder: [], childOrder: {} });
  expect(resetRowOrder(reset)).toBe(reset);
  expect(resetRowOrder({ ...layout, grouped: false })).toEqual({ ...layout, grouped: false, flatOrder: [] });
});
