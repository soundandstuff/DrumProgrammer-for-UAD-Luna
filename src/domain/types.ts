export type ArticulationId = string;

export interface DrumMapEntry {
  name: string;
  note: string;
  midi: number;
  articulationId: ArticulationId;
  alternative: boolean;
}

export interface DrumMap {
  id: string;
  name: string;
  vendor?: string;
  userPreset?: boolean;
  tags?: string[];
  entries: DrumMapEntry[];
}

export interface CanonicalNote {
  id: string;
  clipId: string;
  originalMidi: number;
  channel: number;
  articulationId: ArticulationId | null;
  baseStartBeats: number;
  durationBeats: number;
  lengthEdit?: { originalBeats: number };
  chokedByLength?: boolean;
  ornament?: { kind: 'flam' | 'drag' };
  velocityShape?: { kind: 'ghost'; velocity: number };
  link?: { parentId: string; kind: 'choke' | 'ornament'; offsetBeats: number; offsetMs?: number; explicit?: boolean };
  baseVelocity: number;
  manualTiming?: boolean;
  exactPitch?: number;
  pinnedPitch?: number;
  manualVelocity?: boolean;
}

export interface QuantizeConfig {
  gridBeats: number;
  strength: number; // 0–1
  swing: number;
}

export interface HumanizeConfig {
  seed: number;
  maxOffsetBeats: number;
  maxVelocityChange: number;
}

export type TransformScope =
  | { kind: 'track' }
  | { kind: 'clips'; clipIds: string[] }
  | { kind: 'selection'; noteIds: string[] };

export type UnmatchedDecision =
  | { kind: 'redirect'; midi: number }
  | { kind: 'mute' }
  | { kind: 'keep' };

type UnmatchedSource =
  | { articulationId: ArticulationId }
  | { articulationId: null; originalMidi: number; channel: number };

export interface UnmatchedGroup {
  source: UnmatchedSource;
  suggestion: { articulationId: ArticulationId; midi: number } | null;
  noteIds: string[];
}

export interface RemapPlan {
  targetMapId: string;
  assignments: { noteId: string; midi: number }[];
  mutedNoteIds: string[];
  unmatched: UnmatchedGroup[];
}

export interface RowMix {
  muted: number[];
  solo: number[];
}

// TrackEngine owns this snapshot. Rendering never overwrites the canonical notes.
export interface TrackDocument {
  sourceMapConfirmed?: boolean;
  version: 1;
  trackId: string;
  targetMapId: string | null;
  rowMix?: RowMix;
  defaultLengths?: Record<string, number>;
  customNames?: Record<string, string>;
  notes: CanonicalNote[];
  transforms: {
    scope: TransformScope;
    meanVelocity?: number;
    quantize: QuantizeConfig | null;
    humanize: HumanizeConfig | null;
  }[];
  decisions: {
    targetMapId: string;
    source: UnmatchedSource;
    decision: UnmatchedDecision;
  }[];
}
