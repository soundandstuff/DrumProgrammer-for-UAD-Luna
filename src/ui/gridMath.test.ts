import { expect, it } from 'vitest';
import { getBuiltInMap } from '../domain/builtInMaps';
import { parseDrumMapCsv } from '../domain/mapParser';
import { chipLefts, dragAxis, dragDelta, dragRowOffset, followScrollLeft, hitDiamond, loopBeat, marquee, resizeLoop, rowPitches, xBeat, zoomScrollLeft, zoomScrollLeftAt } from './gridMath';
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
  expect(dragDelta(8.5, 0.125, -0.5)).toBeCloseTo(0.125);
  expect(dragDelta(8.5, -1, -0.5)).toBeCloseTo(0);
});

it('centers navigation near either edge and clamps to the available scroll range', () => {
  const follow = (x: number) => followScrollLeft(x, 400, 500, 1000, false);
  expect(follow(410)).toBe(160);
  expect(follow(600)).toBeNull();
  expect(follow(890)).toBe(640);
  expect(follow(0)).toBe(0);
  expect(follow(1700)).toBe(1000);
});

it('pages during playback at the right margin or on a loop back outside the view', () => {
  const follow = (x: number) => followScrollLeft(x, 400, 500, 1000, true);
  expect(follow(405)).toBeNull();
  expect(follow(880)).toBe(790);
  expect(follow(300)).toBe(210);
});

it('snaps to session lines and keeps a full step against an off-grid loop edge', () => {
  const snap = { step: 0.5, lines: () => [0, 0.5, 1, 1.5, 2] };
  const loop = { active: false, startBeats: 0.6, stopBeats: 1.9 };
  expect(loopBeat(1.26, snap)).toBe(1.5);
  expect(resizeLoop(loop, 'start', 3, snap)?.startBeats).toBe(1);
  expect(resizeLoop(loop, 'stop', 0, snap)?.stopBeats).toBe(1.5);
});

it('allows free loop movement down to zero with a quarter-beat resize minimum', () => {
  const loop = { active: true, startBeats: 1, stopBeats: 2 };
  expect(loopBeat(0.37)).toBe(0.37);
  expect(resizeLoop(loop, 'start', -1)?.startBeats).toBe(0);
  expect(resizeLoop(loop, 'start', 4)?.startBeats).toBe(1.75);
  expect(resizeLoop(loop, 'stop', 0)?.stopBeats).toBe(1.25);
});

it('nudges stacked marker chips apart so each keeps a clickable sliver', () => {
  expect(chipLefts([100, 100, 100, 110, 200])).toEqual([100, 116, 132, 148, 200]);
  expect(chipLefts([])).toEqual([]);
});

it('steps from the original rows and stops the whole group at either visible edge', () => {
  const hits = [{ id: 'a', row: 1 }, { id: 'b', row: 2 }];
  const rows = [62, 60, 55, 48, 36].map(pitch => ({ pitch }));
  expect(rowPitches(hits, rows, -1)).toEqual(new Map([['a', 62], ['b', 60]]));
  expect(rowPitches(hits, rows, -2)).toBeUndefined();
  expect(rowPitches(hits, rows, 2)).toEqual(new Map([['a', 48], ['b', 36]]));
  expect(rowPitches(hits, rows, 3)).toBeUndefined();
});

it('latches the dominant pixel direction until Shift is released and breaks ties horizontally', () => {
  expect(dragAxis(2, -2, true)).toBeUndefined();
  const axis = dragAxis(-4, 4, true);
  expect(axis).toBe('horizontal');
  expect(dragAxis(1, 30, true, axis)).toBe(axis);
  const released = dragAxis(1, 30, false, axis);
  expect(released).toBeUndefined();
  expect(dragAxis(1, 30, true, released)).toBe('vertical');
});

it('keeps the last valid row offset when either end of a group leaves the grid', () => {
  const group = [{ row: 1 }, { row: 3 }];
  const last = dragRowOffset(group, 5, 1, 0);
  expect(last).toBe(1);
  expect(dragRowOffset(group, 5, 2, last)).toBe(last);
  expect(dragRowOffset(group, 5, -2, last)).toBe(last);
});
