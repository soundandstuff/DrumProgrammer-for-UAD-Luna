import { expect, it } from 'vitest';
import { parseDrumMapCsv, parseDrumMapJson, preferredMidi } from './mapParser';

const info = { id: 'test', name: 'Test Kit' };
const header = 'Name,Note,Midi Value';

it('reads BOM, quoted labels, MIDI pitch endpoints and enharmonic spellings', () => {
  const csv = [
    '\uFEFF', header, '  ',
    '"Low, ""soft""",C-2,0',
    'Tap,C#3,61',
    'Tap,Db4,73',
    '"High\r\nring",G8,127', '', '',
  ].join('\r\n');
  const { entries } = parseDrumMapCsv(csv, info);
  expect(entries.map(e => [e.name, e.midi])).toEqual([
    ['Low, "soft"', 0], ['Tap', 61], ['Tap', 73], ['High\r\nring', 127],
  ]);
});

it('retains order and numbering while preferring the first primary note', () => {
  const map = parseDrumMapCsv([
    header,
    'Tom 1 Alternative,C3,60',
    'Tom 1,D3,62',
    'Tom 1,E3,64',
    'Alternative Tom 1,F3,65',
  ].join('\n'), info);
  expect(map.entries[0]).toEqual({
    name: 'Tom 1 Alternative', note: 'C3', midi: 60, articulationId: 'tom 1', alternative: true,
  });
  expect(map.entries.map(e => e.articulationId)).toEqual(['tom 1', 'tom 1', 'tom 1', 'alternative tom 1']);
  expect(preferredMidi(map, 'tom 1')).toBe(62);
});

it('uses the same IDs and first alternative fallback in both formats', () => {
  const json = parseDrumMapJson(JSON.stringify({ ...info, entries: [
    { name: 'Rim Alternative', note: 'C3', midi: 60 },
    { name: 'Rim Alternative', note: 'D3', midi: 62 },
  ] }));
  expect(json).toEqual(parseDrumMapCsv(`${header}\nRim Alternative,C3,60\nRim Alternative,D3,62`, info));
  expect(json).toMatchObject(info);
  expect(parseDrumMapJson(JSON.stringify(json))).toEqual(json);
  expect(preferredMidi(json, 'rim')).toBe(60);
});

it.each([
  ['Name,Note,MIDI', /line 1.*Name,Note,Midi Value/],
  [header, /line 2.*entry/],
  [header + '\n"Tap,C3,60', /line 2.*quot/i],
  [header + '\nTap,C3', /line 2/],
  [header + '\nTap,C3,60.5', /line 2.*integer/],
  [header + '\nTap,G#8,128', /line 2.*127/],
  [header + '\nTap,C4,60', /line 2.*C3 = 60/],
  [header + '\n\nTap,CB3,59', /line 3.*C3 = 60/],
  [header + '\n"Soft\nhit",C3,60\nTap,C3,60', /line 4.*duplicate/],
  [header + '\r\n"Soft\r\nhit",C3,60\r\n\r\nTap,C3', /line 5.*three fields/],
] as const)('reports the CSV line for %s', (input, message) => {
  expect(() => parseDrumMapCsv(input, info)).toThrow(message);
});

it.each([
  ['{', /JSON \$/],
  ['{}', /JSON\.id/],
  ['{"id":"test","name":" "}', /JSON\.name/],
  [JSON.stringify(info), /JSON entries/],
  [JSON.stringify({ ...info, entries: [{}] }), /entries\[0\]\.name/],
  [JSON.stringify({ ...info, entries: [{ name: 'Tap', midi: '60', note: 'C3' }] }), /entries\[0\]\.midi/],
  [JSON.stringify({ ...info, entries: [{ name: 'Tap', midi: 60, note: 'H3' }] }), /entries\[0\]\.note/],
] as const)('reports the JSON field for %s', (input, message) => {
  expect(() => parseDrumMapJson(input)).toThrow(message);
});
