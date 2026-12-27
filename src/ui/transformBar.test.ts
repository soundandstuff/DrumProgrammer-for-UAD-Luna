import { expect, it } from 'vitest';
import { autoScope } from './transformBar';

it('follows hits, then timeline clips, and preserves manual scope until selection changes', () => {
  const view = { trackId: 'kit', selected: new Set<string>(), lunaSelectedClips: new Set<string>() };
  const track = autoScope(view)!;
  expect(track.kind).toBe('Track');
  view.lunaSelectedClips.add('verse');
  const clips = autoScope(view, track.signature)!;
  expect(clips.kind).toBe('Clips');
  view.selected = new Set(['b', 'a']);
  const hits = autoScope(view, clips.signature)!;
  expect(hits.kind).toBe('Selection');
  view.selected = new Set(['a', 'b']);
  expect(autoScope(view, hits.signature)).toBeUndefined();
  expect(autoScope({ ...view, trackId: 'other' }, hits.signature)?.kind).toBe('Selection');
});
