import { expect, it } from 'vitest';
import { getBuiltInMap } from '../domain/builtInMaps';
import { parseDrumMapCsv } from '../domain/mapParser';
import { dragDelta, hitDiamond, marquee, xBeat, zoomScrollLeft, zoomScrollLeftAt } from './gridMath';
import { visibleRows } from './rowFilter';

it('anchors zoom at the center beat after scrolling and pins the left edge', () => {
  const left = zoomScrollLeft(320, 600, 96, 144);
  expect(xBeat(left + 300, 144)).toBeCloseTo(xBeat(620, 96));
  expect(zoomScrollLeft(0, 600, 96, 144)).toBe(0);
  expect(zoomScrollLeft(320, 0, 96, 144)).toBe(0);
  expect(zoomScrollLeft(10, 600, 96, 48)).toBe(0);
});

it('keeps the cursor beat fixed even when zooming in from the left edge', () => {
  const left = zoomScrollLeftAt(0, 157, 96, 123.5);
  expect(xBeat(left + 157, 123.5)).toBeCloseTo(xBeat(157, 96));
  expect(zoomScrollLeftAt(320, 80, 96, 48)).toBe(124);
  expect(zoomScrollLeftAt(10, 157, 96, 48)).toBe(0);
});

it('filters mapped and unused pitches independently using rendered pitches', () => {
  const map = getBuiltInMap('gm')!;
  const notes = [{ pitch: 36, originalMidi: 38 }, { pitch: 60, originalMidi: 36 }];
  expect(visibleRows(map, notes)).toEqual([{ pitch: 36, name: 'Kick', key: 'articulation:kick' }]);
  expect(visibleRows(map, notes, true, false)).toHaveLength(map.entries.length);
  const unmapped = visibleRows(map, notes, false, true);
  expect(unmapped).toContainEqual({ pitch: 60, name: 'C3', key: 'pitch:60' });
  expect(unmapped.some(row => row.pitch === 38)).toBe(false);
  expect(visibleRows(map, [], false, false)).toHaveLength(128);
});

it('keeps distinct name keys in import order even when earlier rows are hidden', () => {
  const map = parseDrumMapCsv(`Name,Note,Midi Value
Tom 1,C3,60
Tom 1 Alternative,D3,62
TOM  1,E3,64
Tom 1 Alternative,F3,65`, { id: 'kit', name: 'Kit' });
  const rows = visibleRows(map, [], true, false);
  expect(rows.map(row => row.key)).toEqual([
    'occurrence:2:articulation:tom 1:alternative', 'occurrence:2:articulation:tom 1',
    'articulation:tom 1:alternative', 'articulation:tom 1',
  ]);
  expect(visibleRows(map, [{ pitch: 64 }])).toEqual([rows[1]]);
});

it('hits diamond edges but excludes corners, and lassos centers in reverse', () => {
  const center = { x: 12, y: 13 };
  expect(hitDiamond({ x: 16, y: 17 }, center)).toBe(true);
  expect(hitDiamond({ x: 17, y: 18 }, center)).toBe(false);
  const box = marquee({ x: 18, y: 20 }, { x: 10, y: 5 });
  expect(box.contains(center)).toBe(true);
  expect(box.contains({ x: 9, y: 13 })).toBe(false);
});

it('snaps the session anchor or moves freely, clamping once across clips', () => {
  expect(dragDelta(8.1, 0.2, 0.1, [8, 8.25, 8.5])).toBeCloseTo(0.15);
  expect(dragDelta(8.1, 0.2, 0.1)).toBeCloseTo(0.2);
  expect(dragDelta(8.1, -1, 0.1, [7, 7.25])).toBe(-0.1);
  expect(dragDelta(8.1, -1, 0.1)).toBe(-0.1);
});
