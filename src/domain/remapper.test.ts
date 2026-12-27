import { expect, it } from 'vitest';
import { BUILT_IN_MAPS, detectBuiltInMapForPlugin, getBuiltInMap } from './builtInMaps';
import { parseDrumMapJson } from './mapParser';
import { applyRemapDecisions, canonicalizeNotes, planRemap } from './remapper';
import type { DrumMap, TrackDocument } from './types';

const gm = getBuiltInMap('gm')!;
const extendedAcoustic = getBuiltInMap('extended-acoustic')!;
const rockCore = getBuiltInMap('rock-core')!;
const modernMetal = getBuiltInMap('modern-metal')!;

function notes(map: DrumMap, ...pitches: number[]) {
  return canonicalizeNotes(pitches.map((pitch, i) => ({
    id: 'n' + i, clipId: 'clip', pitch, channel: 9,
    startBeats: i + 0.25, durationBeats: 0.5, velocity: 98,
  })), map);
}

it('round-trips the four built-in maps through the JSON parser', () => {
  expect(BUILT_IN_MAPS).toEqual([gm, extendedAcoustic, rockCore, modernMetal]);
  for (const map of BUILT_IN_MAPS) {
    expect(parseDrumMapJson(JSON.stringify(map))).toEqual(map);
  }
});

it('matches preset names, IDs and custom plugin patterns', () => {
  expect(detectBuiltInMapForPlugin('Rock Core (VST3)')).toBe(rockCore);
  expect(detectBuiltInMapForPlugin('extended acoustic')).toBe(extendedAcoustic);
  expect(detectBuiltInMapForPlugin('modern-metal')).toBe(modernMetal);
  expect(detectBuiltInMapForPlugin('General MIDI')).toBe(gm);
  expect(detectBuiltInMapForPlugin('My Kit', { 'rock-core': /^My Kit$/ })).toBe(rockCore);
  for (const name of ['Rock Core 2', 'Modern', 'My Kit', 'Extended Acoustic FX']) {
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
  expect(planRemap(notes(gm, 35, 42, 44, 52, 55), rockCore)).toEqual({
    targetMapId: 'rock-core',
    assignments: [
      { noteId: 'n0', midi: 36 }, { noteId: 'n1', midi: 61 }, { noteId: 'n2', midi: 21 },
      { noteId: 'n3', midi: 52 }, { noteId: 'n4', midi: 55 },
    ],
    mutedNoteIds: [],
    unmatched: [],
  });
});

it('reports only used missing articulations and never assigns suggestions', () => {
  const plan = planRemap(notes(extendedAcoustic, 51, 36, 51, 58), rockCore);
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

  expect(suggestions(extendedAcoustic, modernMetal, 71, 45)).toEqual([55, 43]); // Open 4 and rack tom 3
  expect(suggestions(gm, rockCore, 45)).toEqual([45]); // Rack tom 3 wins the tie with floor tom 1
  expect(suggestions(rockCore, gm, 63, 23, 40, 59)).toEqual([42, 44, 38, 51]);
  expect(suggestions(extendedAcoustic, rockCore, 63)).toEqual([58]); // Crash 3 choke to crash 2 choke
  expect(suggestions(rockCore, gm, 50, 54, 56, 118)).toEqual([49, 52, 55, 51]);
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
  expect(planRemap(source, rockCore).assignments.map(a => a.midi)).toEqual([38, 38, 48, 50]);
  expect(planRemap(source, imported).assignments.map(a => a.midi)).toEqual([60, 61, 62, 63]);
  expect(planRemap(notes(rockCore, 38, 48, 50), imported).assignments.map(a => a.midi))
    .toEqual([61, 62, 63]);
  expect(planRemap(notes(imported, 64, 65, 66, 67, 68), rockCore).assignments.map(a => a.midi))
    .toEqual([22, 63, 25, 51, 54]);
  expect(planRemap(notes(extendedAcoustic, 58, 72), imported).assignments.map(a => a.midi)).toEqual([69, 70]);
  expect(planRemap(notes(rockCore, 62), imported).unmatched[0].suggestion?.midi).toBe(65);
});

it('applies target-specific decisions and separates unknown pitches by channel', () => {
  const source = notes(extendedAcoustic, 51, 58, 100, 100, 100, 101);
  source[4].channel = 3;
  const decisions: TrackDocument['decisions'] = [
    { targetMapId: 'gm', source: { articulationId: 'crash 3' }, decision: { kind: 'redirect', midi: 0 } },
    { targetMapId: 'gm', source: { articulationId: 'stack' }, decision: { kind: 'mute' } },
    {
      targetMapId: 'gm', source: { articulationId: null, originalMidi: 100, channel: 9 },
      decision: { kind: 'keep' },
    },
    {
      targetMapId: 'rock-core', source: { articulationId: null, originalMidi: 101, channel: 9 },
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
    expect(() => applyRemapDecisions(notes(extendedAcoustic, 58), gm, [
      { targetMapId: 'gm', source: { articulationId: 'stack' }, decision: { kind: 'redirect', midi } },
    ])).toThrow(RangeError);
  }
});
