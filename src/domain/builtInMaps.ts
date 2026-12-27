import { parseDrumMapJson } from './mapParser';
import type { DrumMap } from './types';

const pitches = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

function drumMap(id: string, name: string, rows: [number, string][]): DrumMap {
  const entries = rows.map(([midi, label]) => ({
    name: label,
    note: pitches[midi % 12] + (Math.floor(midi / 12) - 2),
    midi,
  }));
  return parseDrumMapJson(JSON.stringify({ id, name, entries }));
}

const gm = drumMap('gm', 'General MIDI', [
  [35, 'Kick Alternative'], [36, 'Kick'], [37, 'Snare Sidestick'], [38, 'Snare'],
  [39, 'Clap'], [40, 'Snare Alternative'], [41, 'Floor Tom 2'], [42, 'Hi-Hat Closed'],
  [43, 'Floor Tom 1'], [44, 'Hi-Hat Pedal'], [45, 'Rack Tom 4'], [46, 'Hi-Hat Open 1'],
  [47, 'Rack Tom 3'], [48, 'Rack Tom 2'], [49, 'Crash 1'], [50, 'Rack Tom 1'],
  [51, 'Ride'], [52, 'China 1'], [53, 'Ride Bell'], [54, 'Tambourine'],
  [55, 'Splash 1'], [56, 'Cowbell'], [57, 'Crash 2'], [59, 'Ride 2'],
]);

const mlDrums = drumMap('ml-drums', 'ML Drums', [
  [36, 'Kick'], [37, 'Snare Sidestick'], [38, 'Snare'], [41, 'Floor Tom 2'],
  [42, 'Hi-Hat Closed Edge'], [43, 'Floor Tom 1'], [44, 'Hi-Hat Pedal'],
  [45, 'Rack Tom 3'], [46, 'Hi-Hat Open 4'], [47, 'Rack Tom 2'], [48, 'Rack Tom 1'],
  [49, 'Crash 1'], [50, 'Crash 2'], [51, 'Crash 3'], [52, 'Ride'], [53, 'Ride Bell'],
  [54, 'Splash 1'], [55, 'China 1'], [56, 'Splash 2'], [57, 'China 2'],
  [58, 'Stack'], [59, 'China 3'], [60, 'Ride Edge'],
  [61, 'Crash 1 Choke'], [62, 'Crash 2 Choke'], [63, 'Crash 3 Choke'],
  [64, 'China 1 Choke'], [65, 'China 2 Choke'],
  [66, 'Hi-Hat Closed'], [67, 'Hi-Hat Closed Edge Alternative'],
  [68, 'Hi-Hat Open 1'], [69, 'Hi-Hat Open 2'], [70, 'Hi-Hat Open 3'],
  [71, 'Hi-Hat Open 4 Alternative'], [72, 'Cymbal Bell'],
]);

const sd3 = drumMap('sd3', 'Superior Drummer 3 Core', [
  [21, 'Hi-Hat Pedal'], [22, 'Hi-Hat Closed Edge'], [23, 'Hi-Hat Pedal Splash'],
  [24, 'Hi-Hat Open 1'], [25, 'Hi-Hat Open 2'], [26, 'Hi-Hat Open 3'],
  [34, 'Kick Open'], [35, 'Kick Alternative'], [36, 'Kick'], [37, 'Snare Sidestick'],
  [38, 'Snare'], [40, 'Snare Rimshot'], [41, 'Floor Tom 2'],
  [42, 'Hi-Hat Closed Alternative'], [43, 'Floor Tom 1'], [44, 'Hi-Hat Pedal Alternative'],
  [45, 'Rack Tom 3'], [46, 'Hi-Hat Open 2 Alternative'], [47, 'Rack Tom 2'],
  [48, 'Rack Tom 1'], [49, 'Crash 1'], [50, 'Crash 1 Choke'], [51, 'Ride'],
  [52, 'China 1'], [53, 'Ride Bell'], [54, 'China 1 Choke'],
  [55, 'Splash 1'], [56, 'Splash 1 Choke'], [57, 'Crash 2'], [58, 'Crash 2 Choke'],
  [59, 'Ride Edge'], [60, 'Hi-Hat Open 4'], [61, 'Hi-Hat Closed'],
  [62, 'Hi-Hat Tight Edge'], [63, 'Hi-Hat Tight'], [118, 'Ride Choke'],
]);

const ggd = drumMap('ggd-mm2', 'GGD Modern & Massive 2', [
  [36, 'Kick'], [37, 'Snare Sidestick'], [38, 'Snare'], [39, 'Snare Off'],
  [42, 'Rack Tom 1'], [43, 'Rack Tom 2'], [44, 'Rack Tom 2 Alternative'],
  [45, 'Floor Tom 1'], [46, 'Floor Tom 1 Alternative'],
  [47, 'Floor Tom 2'], [48, 'Floor Tom 2 Alternative'],
  [49, 'Hi-Hat Tight'], [50, 'Hi-Hat Tight Edge'],
  [51, 'Hi-Hat Closed'], [52, 'Hi-Hat Closed Edge'],
  [53, 'Hi-Hat Open 1'], [54, 'Hi-Hat Open 2'], [55, 'Hi-Hat Open 3'],
  [56, 'Hi-Hat Pedal'], [57, 'Hi-Hat Pedal Splash'],
  [58, 'Crash 1'], [59, 'Crash 1 Choke'], [60, 'Crash 2'], [61, 'Crash 2 Choke'],
  [64, 'Crash 3'], [65, 'Crash 3 Choke'],
  [68, 'Ride'], [69, 'Ride Bell'], [70, 'Ride Edge'], [71, 'Ride Choke'],
  [74, 'China 1'], [75, 'China 1 Choke'], [76, 'Splash 1'], [77, 'Splash 1 Choke'],
]);

export const BUILT_IN_MAPS: readonly DrumMap[] = [gm, mlDrums, sd3, ggd];

export function getBuiltInMap(id: string): DrumMap | undefined {
  return BUILT_IN_MAPS.find(map => map.id === id);
}

export function detectBuiltInMapForPlugin(pluginName: string): DrumMap | undefined {
  const name = pluginName.trim().toLowerCase().replace(/\s*\((?:vst3?|au|aax)\)$/, '')
    .replace(/\s+/g, ' ');
  switch (name) {
    case 'general midi': return gm;
    case 'ml drums':
    case 'ml drums free': return mlDrums;
    case 'superior drummer 3': return sd3;
    case 'ggd modern and massive 2':
    case 'ggd modern & massive 2': return ggd;
  }
}
