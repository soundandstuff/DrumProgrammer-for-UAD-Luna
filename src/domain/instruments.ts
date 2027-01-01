import type { DrumMapEntry } from './types';

export function instrumentOf(entry: DrumMapEntry | undefined) {
  if (!entry) return { id: 'unmapped', name: 'Unmapped' };
  const { articulationId } = entry;
  const id = articulationId.replace(/^hi[ -]?hat\b/, 'hi-hat')
    .replace(/^(rack|floor)tom /, '$1 tom ').replace(/^cymbal /, '');
  if (/^hi-hat\b/.test(id)) return { id: 'hi-hat', name: 'Hi-Hat' };
  const match = /^(kick|snare|(?:rack|floor) tom \d+|(?:crash|china|splash|stack|ride)(?: \d+)?)(?: |$)/.exec(id);
  if (!match) return { id: 'custom:' + articulationId, name: entry.name.trim().replace(/\s+Alternative$/, '') };
  const group = match[1].replace(/^(ride|stack) 1$/, '$1');
  return { id: group, name: group.replace(/\b[a-z]/g, c => c.toUpperCase()) };
}
