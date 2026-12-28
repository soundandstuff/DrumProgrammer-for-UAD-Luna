import type { DrumMap } from '../domain/types';

function vendorOrder(vendor: string) {
  switch (vendor) {
    case 'Standard / DAW': return 0;
    case 'Other': return 2;
    case 'Imported': return 3;
    default: return 1;
  }
}

function group(label: string, maps: readonly DrumMap[], title: (map: DrumMap) => string) {
  const element = document.createElement('optgroup');
  element.label = label;
  for (const map of maps) element.append(new Option(title(map), map.id));
  return element;
}

function vendorGroups(maps: readonly DrumMap[], title: (map: DrumMap) => string) {
  const groups = new Map<string, DrumMap[]>();
  for (const map of maps) {
    const vendor = map.vendor || 'Imported';
    if (!groups.has(vendor)) groups.set(vendor, []);
    groups.get(vendor)!.push(map);
  }
  return [...groups].sort(([a], [b]) => vendorOrder(a) - vendorOrder(b) || a.localeCompare(b))
    .map(([vendor, items]) => group(vendor, items.sort((a, b) => a.name.localeCompare(b.name)), title));
}

export function populateMapPicker(select: HTMLSelectElement, maps: readonly DrumMap[], selectedId?: string): void {
  select.replaceChildren(...vendorGroups(maps, map => map.name));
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
  select.replaceChildren();
  if (maps.length) select.append(group('Best Matches', maps.slice(0, 5), title));
  select.append(...vendorGroups(maps.slice(5), title));
  select.value = selectedId && titles.has(selectedId) ? selectedId : maps[0]?.id ?? '';
}
