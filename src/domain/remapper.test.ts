import { expect, it } from 'vitest';
import { BUILT_IN_MAPS, detectBuiltInMapForPlugin, getBuiltInMap } from './builtInMaps';
import { parseDrumMapJson } from './mapParser';
import { applyRemapDecisions, canonicalizeNotes, detectBestSourceMap, planRemap } from './remapper';
import type { DrumMap, TrackDocument } from './types';

const gm = getBuiltInMap('gm')!;
const ml = getBuiltInMap('ml-drums')!;
const sd3 = getBuiltInMap('sd3')!;
const ggd = getBuiltInMap('ggd-mm2')!;

function notes(map: DrumMap, ...pitches: number[]) {
  return canonicalizeNotes(pitches.map((pitch, i) => ({
    id: 'n' + i, clipId: 'clip', pitch, channel: 9,
    startBeats: i + 0.25, durationBeats: 0.5, velocity: 98,
  })), map);
}

it('keeps the core maps first and round-trips the entire catalog', () => {
  expect(BUILT_IN_MAPS).toHaveLength(100);
  expect(BUILT_IN_MAPS.slice(0, 4)).toEqual([gm, ml, sd3, ggd]);
  expect(new Set(BUILT_IN_MAPS.map(map => map.id)).size).toBe(100);
  expect(ggd.entries.find(entry => entry.midi === 37)?.name).toBe('Snare Sidestick');
  for (const map of BUILT_IN_MAPS) {
    expect(map.vendor?.trim()).toBeTruthy();
    expect(parseDrumMapJson(JSON.stringify(map))).toEqual(map);
  }
});

it('ranks the full catalog consistently regardless of input order', () => {
  const rank = (maps: readonly DrumMap[]) => detectBestSourceMap([36], maps, sd3.id);
  const ranked = rank(BUILT_IN_MAPS);
  expect(ranked[0]).toMatchObject({ map: sd3, matched: 1, percent: 100 });
  expect(ranked.find(item => item.matched && item.unused === ggd.entries.length - 1)?.map).toBe(ggd);
  expect(ranked.map(item => item.map.id)).toEqual(rank([...BUILT_IN_MAPS].reverse()).map(item => item.map.id));
});

it('detects supported plugin names and excludes other products and versions', () => {
  expect(detectBuiltInMapForPlugin('Superior Drummer 3 (VST3)')).toBe(sd3);
  expect(detectBuiltInMapForPlugin('ml drums')).toBe(ml);
  expect(detectBuiltInMapForPlugin('ML Drums Free (AU)')).toBe(ml);
  expect(detectBuiltInMapForPlugin('GGD Modern and Massive 2')).toBe(ggd);
  expect(detectBuiltInMapForPlugin('GGD Modern & Massive 2')).toBe(ggd);
  expect(detectBuiltInMapForPlugin('General MIDI')).toBe(gm);
  for (const [name, id] of [
    ['Addictive Drums 2 (VST3)', 'addictive-drums-2'],
    ['EZdrummer 2', 'toontrack-ezdrummer-2'],
    ['EZdrummer 3 (AU)', 'toontrack-ezdrummer-3'],
    ['Steven Slate Drums 5', 'steven-slate-drums-ssd5'],
    ['SSD5 (AAX)', 'steven-slate-drums-ssd5'],
    ['BFD3 (VST)', 'bfd3-drums'],
  ]) {
    expect(detectBuiltInMapForPlugin(name)?.id).toBe(id);
  }
  for (const name of ['Superior Drummer 2', 'GGD Modern & Massive', 'EZdrummer', 'SSD4', 'BFD2', 'ML Drums FX']) {
    expect(detectBuiltInMapForPlugin(name)).toBeUndefined();
  }
});

it('preserves the original performance and normalizes alternative triggers', () => {
  const [kick, primary, unknown] = notes(gm, 35, 36, 100);
  expect(kick).toEqual({
    id: 'n0', clipId: 'clip', originalMidi: 35, channel: 9, articulationId: 'kick',
    baseStartBeats: 0.25, durationBeats: 0.5, baseVelocity: 98,
  });
  expect(primary.articulationId).toBe(kick.articulationId);
  expect(unknown).toMatchObject({ originalMidi: 100, articulationId: null });
});

it('assigns exact articulations to primary pitches even when alternatives come first', () => {
  expect(planRemap(notes(gm, 35, 42, 44, 52, 55), sd3)).toEqual({
    targetMapId: 'sd3',
    assignments: [
      { noteId: 'n0', midi: 36 }, { noteId: 'n1', midi: 61 }, { noteId: 'n2', midi: 21 },
      { noteId: 'n3', midi: 52 }, { noteId: 'n4', midi: 55 },
    ],
    mutedNoteIds: [],
    unmatched: [],
  });
});

it('reports only used missing articulations and never assigns suggestions', () => {
  const plan = planRemap(notes(ml, 51, 36, 51, 58), sd3);
  expect(plan.assignments).toEqual([{ noteId: 'n1', midi: 36 }]);
  expect(plan.unmatched).toEqual([
    {
      source: { articulationId: 'crash 3' },
      suggestion: { articulationId: 'crash 2', midi: 57 },
      noteIds: ['n0', 'n2'],
    },
    { source: { articulationId: 'stack' }, suggestion: null, noteIds: ['n3'] },
  ]);
});

it('suggests nearby positions and preserves cymbal choke intent where possible', () => {
  const suggestions = (from: DrumMap, to: DrumMap, ...pitches: number[]) =>
    planRemap(notes(from, ...pitches), to).unmatched.map(group => group.suggestion?.midi);

  expect(suggestions(ml, ggd, 71, 45)).toEqual([55, 43]); // Open 4 and rack tom 3
  expect(suggestions(gm, sd3, 45)).toEqual([45]); // Rack tom 3 wins the tie with floor tom 1
  expect(suggestions(sd3, gm, 63, 23, 40, 59)).toEqual([42, 44, 38, 51]);
  expect(suggestions(ml, sd3, 63)).toEqual([58]); // Crash 3 choke to crash 2 choke
  expect(suggestions(sd3, gm, 50, 54, 56, 118)).toEqual([49, 52, 55, 51]);
});

it('matches imported labels in both directions while preferring exact IDs', () => {
  const imported = parseDrumMapJson(JSON.stringify({
    id: 'local', name: 'Local', entries: [
      { name: 'Snare Hit', note: 'C3', midi: 60 },
      { name: 'Snare', note: 'C#3', midi: 61 },
      { name: 'Racktom 1 Hit', note: 'D3', midi: 62 },
      { name: 'Cymbal Crash 1 Mute/Choke', note: 'D#3', midi: 63 },
      { name: 'Hi Hat Closed Edge', note: 'E3', midi: 64 },
      { name: 'Hihat Tight Tip', note: 'F3', midi: 65 },
      { name: 'Hi-Hat Open 2 Edge', note: 'F#3', midi: 66 },
      { name: 'Ride 1 Bow Tip', note: 'G3', midi: 67 },
      { name: 'Cymbal China 1 Mute/Choke', note: 'G#3', midi: 68 },
      { name: 'Cymbal Stack 1 Hit', note: 'A3', midi: 69 },
      { name: 'Cymbal Bell 1 Hit', note: 'A#3', midi: 70 },
    ],
  }));
  const source = notes(imported, 60, 61, 62, 63);
  expect(planRemap(source, sd3).assignments.map(a => a.midi)).toEqual([38, 38, 48, 50]);
  expect(planRemap(source, imported).assignments.map(a => a.midi)).toEqual([60, 61, 62, 63]);
  expect(planRemap(notes(sd3, 38, 48, 50), imported).assignments.map(a => a.midi))
    .toEqual([61, 62, 63]);
  expect(planRemap(notes(imported, 64, 65, 66, 67, 68), sd3).assignments.map(a => a.midi))
    .toEqual([22, 63, 25, 51, 54]);
  expect(planRemap(notes(ml, 58, 72), imported).assignments.map(a => a.midi)).toEqual([69, 70]);
  expect(planRemap(notes(sd3, 62), imported).unmatched[0].suggestion?.midi).toBe(65);
});

it('applies target-specific decisions and separates unknown pitches by channel', () => {
  const source = notes(ml, 51, 58, 100, 100, 100, 101);
  source[4].channel = 3;
  const decisions: TrackDocument['decisions'] = [
    { targetMapId: 'gm', source: { articulationId: 'crash 3' }, decision: { kind: 'redirect', midi: 0 } },
    { targetMapId: 'gm', source: { articulationId: 'stack' }, decision: { kind: 'mute' } },
    {
      targetMapId: 'gm', source: { articulationId: null, originalMidi: 100, channel: 9 },
      decision: { kind: 'keep' },
    },
    {
      targetMapId: 'sd3', source: { articulationId: null, originalMidi: 101, channel: 9 },
      decision: { kind: 'mute' },
    },
  ];
  const before = structuredClone({ source, decisions });
  expect(applyRemapDecisions(source, gm, decisions)).toEqual({
    targetMapId: 'gm',
    assignments: [{ noteId: 'n0', midi: 0 }, { noteId: 'n2', midi: 100 }, { noteId: 'n3', midi: 100 }],
    mutedNoteIds: ['n1'],
    unmatched: [
      { source: { articulationId: null, originalMidi: 100, channel: 3 }, suggestion: null, noteIds: ['n4'] },
      { source: { articulationId: null, originalMidi: 101, channel: 9 }, suggestion: null, noteIds: ['n5'] },
    ],
  });
  expect({ source, decisions }).toEqual(before);
});

it('rejects invalid redirect pitches', () => {
  for (const midi of [-1, 60.5, 128]) {
    expect(() => applyRemapDecisions(notes(ml, 58), gm, [
      { targetMapId: 'gm', source: { articulationId: 'stack' }, decision: { kind: 'redirect', midi } },
    ])).toThrow(RangeError);
  }
});

it('ranks distinct pitch coverage before plugin hints and map specificity', () => {
  const custom = { ...ml, id: 'custom', entries: ml.entries.filter(e => [36, 66].includes(e.midi)) };
  const maps = [gm, ml, custom];
  const pitches = [36, 36, 66];
  expect(detectBestSourceMap(pitches, maps, 'gm')).toMatchObject([
    { map: { id: 'custom' }, matched: 2, percent: 100 },
    { map: { id: ml.id }, matched: 2, percent: 100 },
    { map: { id: gm.id }, matched: 1, percent: 50 },
  ]);
  expect(detectBestSourceMap(pitches, maps, ml.id)[0].map).toBe(ml);
  expect(detectBestSourceMap([], maps)).toEqual([]);
});
