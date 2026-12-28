import type { DrumMap } from '../domain/types';

export const USER_PRESETS = 'User Presets';

function group(label: string, maps: readonly DrumMap[], title: (map: DrumMap) => string) {
  const element = document.createElement('optgroup');
  element.label = label;
  for (const map of maps) element.append(new Option(title(map), map.id));
  return element;
}

export function mapGroups(maps: readonly DrumMap[], bestCount = 0) {
  const users: DrumMap[] = [];
  const best: DrumMap[] = [];
  const vendors = new Map<string, DrumMap[]>();
  for (const map of maps) {
    if (map.userPreset) users.push(map);
    else if (best.length < bestCount) best.push(map);
    else {
      const vendor = map.vendor || 'Other';
      if (!vendors.has(vendor)) vendors.set(vendor, []);
      vendors.get(vendor)!.push(map);
    }
  }
  const groups = [...vendors].sort(([a], [b]) => a.localeCompare(b));
  groups.unshift([USER_PRESETS, users]);
  for (const [, items] of groups) items.sort((a, b) => a.name.localeCompare(b.name));
  if (best.length) groups.splice(1, 0, ['Best Matches', best]);
  return groups;
}

function options(maps: readonly DrumMap[], title: (map: DrumMap) => string, bestCount = 0) {
  return mapGroups(maps, bestCount).filter(([, items]) => items.length)
    .map(([label, items]) => group(label, items, title));
}

export function populateMapPicker(select: HTMLSelectElement, maps: readonly DrumMap[], selectedId?: string): void {
  select.replaceChildren(...options(maps, map => map.name));
  select.value = selectedId ?? '';
}

export function populateSourceMapPicker(
  select: HTMLSelectElement,
  ranked: readonly { map: DrumMap; percent: number }[],
  selectedId?: string,
): void {
  const titles = new Map<string, string>();
  const maps: DrumMap[] = [];
  for (const { map, percent } of ranked) {
    if (titles.has(map.id)) continue;
    titles.set(map.id, `${map.name} (${percent}% matched)`);
    maps.push(map);
  }
  const title = (map: DrumMap) => titles.get(map.id)!;
  select.replaceChildren(...options(maps, title, 5));
  select.value = selectedId && titles.has(selectedId) ? selectedId : maps[0]?.id ?? '';
}
