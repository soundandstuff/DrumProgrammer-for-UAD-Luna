import { expect, it } from 'vitest';
import { getBuiltInMap } from '../domain/builtInMaps';
import { TrackEngine } from './trackEngine';

it('edits canonical bases and reconciles external changes independently of scoped renders', async () => {
  const engine = new TrackEngine();
  const gm = getBuiltInMap('gm')!;
  const rows = [35, 120].map((pitch, i) => ({
    id: String(i), clipId: String(i), pitch, channel: 9, muted: false,
    startBeats: 0.3, velocity: 80, durationBeats: 0.1,
  }));
  engine.loadFromClips('kit', rows, gm);
  expect(engine.getRenderedNotes()).toMatchObject([
    { pitch: 35, articulationId: 'kick' }, { pitch: 120, articulationId: null },
  ]);
  await engine.moveNotes(['0'], 0.5);
  await engine.setVelocities([{ id: '0', velocity: 95 }]);
  const q = { gridBeats: 1, strength: 1, swing: 0 };
  await engine.setQuantize(q);
  await engine.setQuantize(q, { kind: 'clips', clipIds: ['0'] });
  await engine.setQuantize({ ...q, strength: 0 });
  expect(engine.getRenderedNotes()).toMatchObject([
    { startBeats: 1, baseStartBeats: 0.8, baseVelocity: 95 }, { startBeats: 0.3 },
  ]);
  engine.loadFromClips('kit', [{ ...rows[0], startBeats: 1, velocity: 55 }, rows[1]], gm);
  expect(engine.document.notes[0]).toMatchObject({ originalMidi: 35, baseStartBeats: 0.8, baseVelocity: 55 });
});
