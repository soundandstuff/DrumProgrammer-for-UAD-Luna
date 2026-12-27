# Drum Programmer for UAD LUNA

Drum Programmer is a LUNA editor add-on by soundandstuff for writing drum MIDI
and moving parts between drum libraries. The planned grid editor takes inspiration
from Superior Drummer 3 and targets rock, post-rock, punk, hardcore, prog and metal.

**PR 1 status** — The editor opens a connection status panel. Developers can parse
CSV and JSON maps in memory. This build has no file picker, bundled maps, grid,
session storage or MIDI writes.

## Local development

Use Git and Node.js 24 with npm. From the project root, fetch the prebuilt
LUNA Builder SDK once. Version 3.1.4 is distributed through GitHub outside npm.

```sh
git clone --depth 1 --branch v3.1.4 https://github.com/uaudio-labs/luna-builder-sdk.git .sdk
npm ci
npm run typecheck
npm test
npm run build
```

The relative dependency points to `.sdk/plugins/ua-luna-builder`. During
`npm ci`, the SDK's vendor script generates `vendor/luna.global.js`. Both
directories are ignored by Git. Repeat `npm ci` to regenerate the bundle.
The SDK's Apache 2.0 license and notice are in the plugin directory.

Vitest runs the synthetic parser fixtures without LUNA. The official
`add-on-typescript` build emits one classic script at `dist/main.js`.
Use `npm run dev` to rebuild on save. With LUNA running, use `npm run serve`
in another terminal and open <http://localhost:8790/> for a browser preview.

### Install in LUNA

Run `npm run install-addon` to build and install locally. On macOS this links
the project folder. In LUNA 3.1.2 or newer, open a session and choose
**Add Ons → Editors → Drum Programmer**. Reopen the add-on after a rebuild.

## Drum map formats

Pass UTF-8 text to `parseDrumMapCsv` or `parseDrumMapJson` in
`src/domain/mapParser.ts`. Both accept an optional BOM and require at least
one entry. Supply a stable ID and display name as non-empty strings with
`parseDrumMapCsv(text, { id: "test", name: "Test Kit" })`. Blank lines are
ignored outside quoted fields. CSV uses the exact header below, LF or CRLF
endings and standard CSV quoting. Double a quote inside a quoted field.

```csv
Name,Note,Midi Value
Tap,C3,60
Tap Alternative,Db3,61
```

JSON requires `id`, `name` and an ordered `entries` array with numeric `midi`
values. A parsed map can be serialized with `JSON.stringify` and parsed again.

```json
{
  "id": "test",
  "name": "Test Kit",
  "entries": [
    { "name": "Tap", "note": "C3", "midi": 60 },
    { "name": "Tap Alternative", "note": "Db3", "midi": 61 }
  ]
}
```

- Each MIDI integer from 0 through 127 can appear once. Yamaha note names
  must match it. C-2 is 0, C3 is 60 and G8 is 127. Use `#` or `b` for accidentals.
- Original labels and row order survive parsing, including repeated names.
  The parser strips only a final separate `Alternative` from the trimmed label,
  lowercases the base and collapses whitespace to derive `articulationId`.
  For example, `Tom 1 Alternative` and `Tom 1` share `tom 1`.
- `preferredMidi(map, id)` selects the first primary row, falling back to the
  first alternative. An absent ID returns `undefined`.

Future built-in maps will be maintained independently from manufacturer
documentation. Users will also be able to import their own local files.

## Stage 1 roadmap

| PR | Deliverable |
| --- | --- |
| 1 | Editor scaffold, core domain types and CSV/JSON parsing |
| 2 | Drum map catalog and remap engine |
| 3 | Non-destructive quantize and deterministic humanize |
| 4 | TrackEngine, LunaAdapter and session storage |
| 5 | Drum grid, instrument labels, audition, two levels of unused-note hiding and snapped or free moves for single notes and groups |
| 6 | Linked velocity lane below the grid and transform controls for tracks, clips and selections |
| 7 | Automatic background library switching, unmatched articulation decisions and live LUNA testing |

TrackEngine will own one JSON-serializable `TrackDocument` per track in
`session.storage`. The pure pipeline will apply quantize and seeded humanize
to canonical notes, then resolve the target map to produce clip notes.
Canonical notes retain original pitch, channel, timing and velocity even when
the source map has no matching articulation (`articulationId: null`).
For unmatched notes, users will be able to redirect to a suggested or chosen
pitch, mute the note or keep the original pitch.
Only LunaAdapter will write and synchronize changes with LUNA.
