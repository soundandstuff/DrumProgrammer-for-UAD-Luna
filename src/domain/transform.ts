import type {
  CanonicalNote, HumanizeConfig, QuantizeConfig, TrackDocument, TransformScope,
} from './types';

export const LUNA_TICKS_PER_BEAT = 96_000_000_000;

const divisions = {
  '1_1': 4, '1_2': 2, '1_4': 1, '1_8': 1 / 2,
  '1_16': 1 / 4, '1_32': 1 / 8, '1_64': 1 / 16, '1_128': 1 / 32,
};

export type GridDivision = keyof typeof divisions;
export type GridModifier = 'normal' | 'triplet' | 'dotted';

export interface RenderedNote extends CanonicalNote {
  tick: number;
  startBeats: number;
  velocity: number;
}

export interface TransformOptions {
  scope?: TransformScope;
  ticksPerBeat?: number;
}

export function gridBeats(division: GridDivision, modifier: GridModifier = 'normal'): number {
  const beats = divisions[division];
  if (typeof beats !== 'number') throw new RangeError('Invalid grid division');
  switch (modifier) {
    case 'normal': return beats;
    case 'triplet': return beats * 2 / 3;
    case 'dotted': return beats * 3 / 2;
    default: throw new RangeError('Invalid grid modifier');
  }
}

function checkResolution(ticksPerBeat: number): void {
  if (!Number.isSafeInteger(ticksPerBeat) || ticksPerBeat <= 0) {
    throw new RangeError('ticksPerBeat must be a positive safe integer');
  }
}

function toTick(beats: number, ticksPerBeat: number): number {
  const tick = Math.round(beats * ticksPerBeat);
  if (!Number.isSafeInteger(tick)) {
    throw new RangeError('Tick value exceeds the safe integer range');
  }
  return tick;
}

export function gridTicks(
  division: GridDivision,
  modifier: GridModifier = 'normal',
  ticksPerBeat = LUNA_TICKS_PER_BEAT,
): number {
  checkResolution(ticksPerBeat);
  return toTick(gridBeats(division, modifier), ticksPerBeat);
}

function checkAmount(name: string, value: number, max = Infinity): void {
  if (!Number.isFinite(value) || value < 0 || value > max) {
    throw new RangeError(`Invalid ${name}`);
  }
}

export function scopeMatcher(scope: TransformScope): (note: CanonicalNote) => boolean {
  switch (scope.kind) {
    case 'track': return () => true;
    case 'clips': {
      const ids = new Set(scope.clipIds);
      return note => ids.has(note.clipId);
    }
    case 'selection': {
      const ids = new Set(scope.noteIds);
      return note => ids.has(note.id);
    }
    default: throw new RangeError('Invalid transform scope');
  }
}

type PreparedHumanize = HumanizeConfig & { meanVelocity: number };

export function prepareTransform(
  { scope, quantize, humanize, meanVelocity: stored }: TrackDocument['transforms'][number],
  notes: readonly CanonicalNote[],
) {
  const matches = scopeMatcher(scope);
  if (quantize) {
    if (!Number.isFinite(quantize.gridBeats) || quantize.gridBeats <= 0) {
      throw new RangeError('gridBeats must be positive and finite');
    }
    checkAmount('strength', quantize.strength, 1);
    checkAmount('swing', quantize.swing, 1);
  }
  if (humanize) {
    if (!Number.isFinite(humanize.seed)) throw new RangeError('seed must be finite');
    checkAmount('maxOffsetBeats', humanize.maxOffsetBeats);
    if (!Number.isFinite(humanize.maxVelocityChange)) throw new RangeError('Invalid maxVelocityChange');
  }
  let meanVelocity = stored ?? 0;
  if (stored === undefined && humanize && humanize.maxVelocityChange < 0) {
    let sum = 0, count = 0;
    for (const note of notes) {
      if (note.link || !matches(note)) continue;
      sum += note.baseVelocity;
      count++;
    }
    if (count) meanVelocity = sum / count;
  }
  return { matches, quantize, humanize: humanize && { ...humanize, meanVelocity } };
}

function quantizeStart(base: number, { gridBeats, strength, swing }: QuantizeConfig): number {
  // Each pair has fixed endpoints. Swing moves the middle point by up to half a step.
  const pair = Math.floor(base / (2 * gridBeats));
  const left = pair * 2 * gridBeats;
  if (strength === 0 && swing > 0) {
    // Delay the nearest straight off-beats without removing their timing offsets.
    const offbeat = base >= left + gridBeats / 2 && base < left + 1.5 * gridBeats;
    return offbeat ? base + gridBeats * (swing / 2) : base;
  }
  const middle = left + gridBeats * (1 + swing / 2);
  const right = (pair + 1) * 2 * gridBeats;

  // Choose the later point on ties.
  let target = middle;
  if (base < (left + middle) / 2) target = left;
  if (base >= (middle + right) / 2) target = right;
  return strength === 1 ? target : base + (target - base) * strength;
}

function noteRandom(seed: number, id: string) {
  // FNV-1a over the note key initializes a local Mulberry32 stream.
  const key = `${seed}:${id}`;
  let state = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) {
    state = Math.imul(state ^ key.charCodeAt(i), 0x01000193);
  }
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), state | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 0x100000000;
  };
}

function renderNote(
  note: CanonicalNote,
  quantize: QuantizeConfig | null,
  humanize: PreparedHumanize | null,
  ticksPerBeat: number,
): RenderedNote {
  let startBeats = note.baseStartBeats;
  let velocity = note.baseVelocity;
  if (!note.manualTiming && quantize && (quantize.strength || quantize.swing)) {
    startBeats = quantizeStart(startBeats, quantize);
  }

  if (humanize && (humanize.maxOffsetBeats || humanize.maxVelocityChange)) {
    const random = noteRandom(humanize.seed, note.id);
    const timing = random() * 2 - 1;
    const dynamics = random() * 2 - 1;
    if (!note.manualTiming) startBeats += timing * humanize.maxOffsetBeats;
    if (!note.manualVelocity && humanize.maxVelocityChange) {
      const amount = humanize.maxVelocityChange;
      const next = amount < 0
        ? velocity + (humanize.meanVelocity - velocity) * Math.min(1, -amount / 30)
        : velocity + dynamics * Math.floor(amount);
      velocity = Math.max(1, Math.min(127, Math.round(next)));
    }
  }

  if (note.velocityShape?.kind === 'ghost')
    velocity = Math.max(1, Math.min(127, Math.round(note.velocityShape.velocity)));

  // Split and trimmed clips retain hidden notes before their start.
  // Keep those notes in place; explicit moves update baseStartBeats.
  startBeats = note.baseStartBeats < 0 ? note.baseStartBeats : Math.max(0, startBeats);
  const tick = toTick(startBeats, ticksPerBeat);
  return { ...note, tick, startBeats, velocity };
}

export function applyScopedTransforms(
  notes: readonly CanonicalNote[],
  transforms: readonly TrackDocument['transforms'][number][],
  ticksPerBeat = LUNA_TICKS_PER_BEAT,
): RenderedNote[] {
  checkResolution(ticksPerBeat);
  const entries = transforms.map(entry => prepareTransform(entry, notes));

  const rendered = notes.map(note => {
    if (note.link) return renderNote(note, null, null, ticksPerBeat);
    let quantize: QuantizeConfig | null = null;
    let humanize: PreparedHumanize | null = null;
    for (const entry of entries) {
      if (!entry.matches(note)) continue;
      quantize = entry.quantize ?? quantize;
      humanize = entry.humanize ?? humanize;
    }
    return renderNote(note, quantize, humanize, ticksPerBeat);
  });
  if (notes.some(n => n.link)) {
    const byId = new Map(rendered.map(n => [n.id, n]));
    for (const child of rendered) {
      if (!child.link) continue;
      const parent = byId.get(child.link.parentId);
      if (!parent) continue;
      child.tick = parent.tick + toTick(child.link.offsetBeats, ticksPerBeat);
      child.startBeats = child.tick / ticksPerBeat;
    }
  }
  return rendered;
}

export function applyTransforms(
  notes: readonly CanonicalNote[],
  quantize: QuantizeConfig | null,
  humanize: HumanizeConfig | null,
  { scope = { kind: 'track' }, ticksPerBeat }: TransformOptions = {},
): RenderedNote[] {
  return applyScopedTransforms(notes, [{ scope, quantize, humanize }], ticksPerBeat);
}
