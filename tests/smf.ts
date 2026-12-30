// Small test tracks with one-byte chunk lengths and 100 ticks per beat.
export function smf(format: number, ...tracks: number[][]) {
  return Uint8Array.of(77, 84, 104, 100, 0, 0, 0, 6, 0, format, 0, tracks.length, 0, 100,
    ...tracks.flatMap(events => [77, 84, 114, 107, 0, 0, 0, events.length + 4, ...events, 0, 255, 47, 0]));
}
