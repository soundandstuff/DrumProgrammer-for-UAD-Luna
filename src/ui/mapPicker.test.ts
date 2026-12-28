import { afterEach, expect, it, vi } from 'vitest';
import { populateMapPicker, populateSourceMapPicker } from './mapPicker';

class ElementStub {
  label = '';
  text = '';
  value = '';
  children: ElementStub[] = [];
  append(...items: ElementStub[]) { this.children.push(...items); }
  replaceChildren(...items: ElementStub[]) { this.children = items; }
}

function picker() {
  vi.stubGlobal('document', { createElement: () => new ElementStub() });
  vi.stubGlobal('Option', class {
    constructor(public text: string, public value: string) {}
  });
  const stub = new ElementStub();
  return { select: stub as unknown as HTMLSelectElement, stub };
}

afterEach(() => vi.unstubAllGlobals());

function map(name: string, vendor?: string) {
  return { id: name.toLowerCase(), name, vendor, entries: [] };
}

const maps = [
  map('Local'), map('Kit', 'Other'), map('Rock', 'Z'), map('Jazz', 'A'),
  map('GM', 'Standard / DAW'), map('Pop', 'Z'), map('Blues', 'Z'),
];

it('orders vendors and map names and selects the active map', () => {
  const { select, stub } = picker();
  populateMapPicker(select, maps, 'pop');
  const groups = stub.children;
  expect(groups.map(group => group.label)).toEqual(['Standard / DAW', 'A', 'Z', 'Other', 'Imported']);
  expect(groups[2].children.map(option => option.value)).toEqual(['blues', 'pop', 'rock']);
  expect(select.value).toBe('pop');
});

it('keeps the top five in rank order and groups remaining matches without duplicates', () => {
  const { select, stub } = picker();
  const ranked = [...maps, maps[0]].map((map, i) => ({ map, percent: 100 - i }));
  populateSourceMapPicker(select, ranked, 'blues');
  const groups = stub.children;
  expect(groups.map(group => group.label)).toEqual(['Best Matches', 'Z']);
  expect(groups[0].children.map(option => option.value)).toEqual(['local', 'kit', 'rock', 'jazz', 'gm']);
  expect(groups[1].children.map(option => option.text)).toEqual(['Blues (94% matched)', 'Pop (95% matched)']);
  expect(select.value).toBe('blues');
  populateSourceMapPicker(select, ranked, 'missing');
  expect(select.value).toBe('local');
});
