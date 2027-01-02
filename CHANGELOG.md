# Changelog

This project follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Fixed

- MIDI export ends each note at its rounded absolute end and no later
  than the next note of the same pitch, so exported drag strokes no longer
  overlap by one tick.
- Moves, nudges, Quantize, Humanize and other edits stop without writing
  anything if they would make a hit overlap another hit of the same pitch.
  Flams and drags whose grace notes would overlap a sustaining hit of the
  same pitch are skipped and reported as collisions.

### Added

- **Ornaments** previews and applies flams, two- or three-stroke drags
  and ghost notes. Remove grace notes and reset ghost velocities separately.
- **Cymbal Choke** stops selected hits with a linked choke articulation
  or a shorter note. Preview the timing and method for each row, or
  remove a choke to restore the original hit. Automatic mode recognizes
  Cymbal Bell and its Bell 1 Choke. Switching to Note Length removes the
  linked choke even on short hits. Cutting a parent includes its choke.
  Row mute and solo in Drum Programmer also mute and unmute the linked note.
- **Note Length** shows note-off bars by track or row. Drag selected ends,
  set or scale durations, join hits with legato, or save a row default.
- **Grouped drum rows** lets you collapse instruments into summary lanes,
  select a whole group, and move or copy hits in time while keeping their
  articulations. Each track remembers its layout.
- Drag row grips or use the row menu to move flat rows, whole instruments
  or articulations within an instrument. **Reset Row Order** restores the
  default order for the current view.

### Fixed

- MIDI export omits a linked choke when its parent is individually muted
  or muted by remapping.
- Nudges, Quantize, Humanize and other edits stop without writing anything if they
  would move a linked choke to or past the end of its clip.
- Left/Right keys with or without Shift work again for nudging hits and
  expanding or collapsing groups after a clip move in LUNA.
  The release fallback only acts on the focused drum grid and group triangles,
  and the first key press after switching windows works again.
  [Key repeat resumes when you reopen the session](docs/sdk-limitations.md#arrow-keys-after-moving-a-clip).
  A status message explains when a nudge is blocked.
- After undoing an unmute of a hit muted by remapping, switching to a map
  that supports the hit makes it audible again.
- Undoing or redoing a row mute or solo no longer adds a new
  **Apply row mute/solo** step that clears Redo (#49). Row buttons now follow
  the restored notes. Hits added or changed directly in LUNA keep their own
  mute settings instead of being muted to match the row.
- Drum Programmer stops the entire edit if it would delete or unmute a hit
  covered by a higher MIDI clip. This prevents duplicate hits after moves
  and partially applied changes when using **Clear Mute/Solo**.
- Variant switches stop if focus or track data changes while the current
  variant is being saved.

### Security

- Updated the development tooling to Vite 8.3.7 and Vitest 5.0.3 to fix
  known security advisories. The LUNA Builder SDK is unchanged.

## [0.5.0] - 2027-01-01

### Added

- **MIDI Import with Auto-Remap** opens Type 0 and Type 1 files from the map
  menu or grid drop. Preview channel selection, unmatched articulations and
  collisions before adding hits to the focused track.

- **Smart Selection** selects rows or filters editable hits by scope, bar,
  beat, velocity or individual mute state.
- **Row Mute & Solo** uses native note mute, supports multiple solos and
  leaves MIDI export unaffected.

- **Hit Clipboard** shares copied and cut hits between Drum Programmer windows.
  Paste at the playhead, next beat or next bar, or duplicate the selection.
  Pasted and duplicated hits keep their original length.
- Drag hits freely in time and across rows in one edit. Hold **Shift** to
  lock the drag to its dominant direction.
- **Option/Alt-drag** copies hits in either tool. Enable **Lock drag copies
  to their lane** in Settings to keep copies on their original rows.
- **Articulation Switch** moves hits with a plain drag or Option/Alt+Up/Down.
  The grid context menu includes a searchable articulation list and hit actions.

- **New Drum Clip** opens a draft for a bar range, active loop or time selection.
  The first hit or painted sequence creates the clip in LUNA.
- **Draw Hits** with a double-click in Select or paint a sequence in Draw.
- **Delete Hits** with Backspace, Delete or a click in Draw.
- **Precision Nudge** moves selected hits by one grid step or 10 ms.

### Changed

- **Option/Alt-click** selects hits and no longer deletes them. Use a plain
  drag to change articulation. **Option/Alt-drag** leaves the originals in place.

### Fixed

- Creating or resizing a loop on the Drum Programmer ruler selects that
  timeline range first, so LUNA keeps the intended loop start and stop.
  Quick successive drags keep the newest range. The loop display follows
  LUNA’s loop.
- Articulation changes and other MIDI edits no longer move LUNA’s loop to
  the edited note. Drum Programmer turns off the edit/play selection link
  for the write and restores it once all overlapping writes finish.
- Row Mute & Solo applies in LUNA to hits added or moved directly there.
- Switching drum maps moves Row Mute & Solo with the notes they control,
  including matched aliases and redirected rows.

- Commands and selection clicks made immediately after an Option/Alt+Up/Down
  articulation step run after that step is saved. Switching tools or changing
  row filters also saves the pending articulation step.
- Double-clicking Humanize Vel at the beginning of a save resets it afterwards.
- Paste commands show their target bar and beat. Next Beat and Next Bar use
  the right-click position. Next Bar starts on the downbeat and keeps the
  group spacing. Duplicate to Next Bar retains each hit’s in-bar offset.
- Rapid Option/Alt+Up/Down presses preview immediately and save as one edit.
  Row changes stop silently at the visible edges. Quick edits avoid toolbar
  dimming and ignore temporary selection changes during MIDI writes.
- Status messages overlay the grid without moving it. Copy and import
  confirmations clear automatically.
- Cmd/Ctrl+C, X, V and D stay in the editor even during a save or with no
  selection, preventing unintended timeline edits in LUNA.

- Switching to an older edit variant clears hits from Drum Programmer clips
  absent from that version. Switching back restores them.
- Deleting hits preserves the timing and humanize precedence of remaining hits
  when their selection scopes become identical.
- **Option/Alt+Left/Right** follows the tempo map at the selected hits when
  moving them by 10 ms.
- The grid excludes incomplete notes and hits outside trimmed clip boundaries
  from display and selection.

### Known Issues

- While Drum Programmer writes MIDI, LUNA’s numeric loop start and stop
  readout can show the edited note for a single frame, and the edit/play
  link indicator briefly turns off. The loop itself and the playhead stay
  unchanged.

## [0.4.1] - 2026-12-28

### Added

- The Drum Map menu opens a submenu for each library. **User Presets**
  keeps imports and custom maps separate in all three pickers (PR #26).
- Add or reuse tags, filter presets by tag, and keep tags in JSON maps
  and bundles (PR #26).

### Fixed

- Remapping and other MIDI edits now preserve hidden notes before the start of
  split or trimmed clips (PR #25). If LUNA does not apply an edit, the error identifies
  the clip and the mismatched note.
- Dragging a selection that includes hidden notes before a clip start moves
  the selection by the dragged amount instead of jumping forward.
- Version ratings fill all stars up to the selected rating and preview the
  rating on hover. Clicking the selected rating still clears it.
- The marker lanes are labeled **Session markers** and **Drum markers**.

## [0.4.0] - 2026-12-28

### Added

- **Export MIDI (.mid)** (PR #24) downloads a Standard MIDI File with current
  pitches or remapped for a target drum library. Export a track, selected
  clips or selected notes, optionally starting at bar 1. Scope counts stay
  current while the export panel is open.
- **Versions** (PR #23) brings switching, renaming, star ratings and notes into one
  dropdown for the focused track.
- **Drum map actions** can duplicate the current map, export JSON or CSV,
  and export or import a collection of maps as JSON.
- **Settings** groups Velocity Colors, Follow Playhead, Play From Stop
  and both marker lane toggles. Loop stays on the ruler.
- **Drum Map Catalog** (PR #21) expands the built-in selection to 100 maps
  grouped by vendor. The source picker shows the five best matches first.
- **Import Map** (PR #22) reads MIDI assignments from ML Drums `.mpreset` and `.xml` files.
- **Unmatched articulations** shows Yamaha note names for unmapped pitches
  and lets you audition each row before choosing a redirect.
- Click empty space in either marker lane to move the playhead.

### Fixed

- Live velocity edits and remaps (PR #22) now wait for delayed MIDI updates from LUNA
  before reporting a failed edit.
- Remaps accept shortened notes, channel changes and merged simultaneous
  hits while still detecting missing hits at distinct positions.
- The mini velocity fader keeps tracking outside the grid in macOS WKWebView and
  updates note colors immediately, even with **Velocity Colors** off.
- Closing a dropdown restores the spacebar playback shortcut.
- Audition notes stop when you release the pointer outside the speaker button.
- Imported ML Drums presets name the ordinary ride **Ride**, so ride notes
  match when switching between an imported preset and a built-in map.
- When LUNA merges simultaneous hits, the grid drops the merged duplicates
  so it only shows hits that exist in LUNA.
- Double-clicking a marker lane places the drum marker at the clicked beat
  even if Follow scrolls the grid after the first click.

## [0.3.0] - 2026-12-28

### Added

- **Independent Edit Variants** (PR #19) let you save and compare versions
  of a track from the toolbar. Each variant keeps its own MIDI edits,
  transforms, drum map and instrument labels.
- **Long-Press Inline Mini Velocity Fader** (PR #20) lets you adjust a hit
  or a selection directly in the drum grid. Drag vertically to preview
  velocities, then release to save one edit or press Escape to cancel.

## [0.2.0] - 2026-12-28

This release brings timeline navigation, markers and audio references into the drum grid.

### Added

- **Audio Guide Track Waveform Overlay** (PR #18) draws an audio track’s
  waveform behind the drum hits. Choose a track with **Guide** and adjust
  **Opacity** from 5% to 60%. Both settings are saved locally.

- **Session Markers** shows live LUNA markers. **Drum Markers** lets you
  add, rename and delete editor-only markers saved with the session.
  Toggle each lane independently and click any marker to seek. Edits from
  the editor and the floating window never overwrite each other, and
  markers at the same position stay individually clickable.
- **Follow** keeps the session playhead in view during navigation and playback.
  It defaults to on and remembers your choice locally.
- **Cmd+A** or **Ctrl+A** selects all hits on visible drum rows.
- Drag the top ruler strip or Shift-drag to set and enable a loop. Drag
  its edges to resize with optional **Snap**. Click **Loop** or double-click
  the loop bar to toggle looping.
- Press **T** or **Z** to zoom in or out, or hold **Option (Alt)** and
  scroll over the grid or velocity lane to zoom at the pointer.
- Click or drag the lower ruler ticks to seek. The session playhead spans
  the ruler, marker lanes, drum grid and velocity lane.
- The ruler and grid show LUNA’s loop range even when looping is off.
- **Play From Stop** stays in sync with LUNA’s **Play From Stop Location** preference.
- Drag **Quantize Strength**, **Swing** or **Humanize Timing** to preview
  hit positions and aligned velocity stems before saving on release.
- **Scope** follows selected hits, then MIDI clips in the LUNA timeline
  selection, then the track. Manual choices persist until the selection or track changes.
- **Humanize Vel** compresses velocities toward the scope average on the left
  and adds seeded variation on the right. Double-click to reset to zero.
- The compact clip checklist keeps the grid in place when switching scopes.
  Click the track name or press Enter or Space on it to clear selected hits
  and switch to **Track**.
- Diamond colors now update live during velocity lane and **Humanize Vel** drags.
- **Velocity Colors** applies the velocity lane’s color scale to drum hits and
  outlines selected diamonds in white. The toolbar remembers the choice locally.

- Source library suggestions ranked by distinct pitch coverage across built-in
  and imported maps. Confirm or dismiss once per track without changing MIDI.
- Live **Note Vel** values for single hits, selections and velocity drags.
  Velocity colors rise from cool blue to red, with outlined caps for selections.
- Floating window support alongside the LUNA editor.

- Double-click an instrument name to rename it for the current track.
  Choose **Reset to default** to restore the original name.
- Hold the speaker icon beside a name to audition the note. Clicking the
  name itself is silent.

- Drum map picker with local CSV and JSON imports saved across sessions.
- Automatic map switching when the focused track changes to a recognized
  instrument. Review missing articulations inline and redirect, mute or keep
  their original pitches before saving.

- Linked velocity lane with drag previews for individual hits and selections.
  Manual edits keep the requested velocity while humanize is active.
- Non-destructive quantize and humanize controls for tracks, clips and
  selected hits, with separate resets and saved settings for each scope.

- Drum grid with instrument audition, independent row filters, horizontal zoom,
  a session playhead and snapped or free moves for individual hits and groups.
  Manual moves preserve rendered timing offsets and leave velocity independent.
  The grid pauses selection and dragging while LUNA saves a move.

- TypeScript editor scaffold for LUNA Builder SDK 3.1.4.
- Serializable types for canonical notes, transforms and remapping.
- CSV and JSON drum map parsers with Yamaha pitch validation and alternative notes.
- Built-in maps and plugin name detection for General MIDI, ML Drums, Superior
  Drummer 3 Core and GGD Modern & Massive 2.
- In-memory drum remapping with same-family suggestions and per-target
  redirect, mute and keep decisions.
- Non-destructive quantize and seeded humanize for tracks, clips and note
  selections, with adjustable strength, swing, triplet and dotted grids.
- TrackEngine commands for canonical note edits, scoped transforms and pending
  map switches, with per-track session storage.
- Reactive LUNA track, clip and instrument subscriptions, transactional MIDI
  edits, live audition and MockEngine integration tests.

### Changed

- **New variation** generates a fresh humanize pattern with the current
  timing and velocity amounts. It replaces the seed button.

### Fixed

- Zoom is ignored while dragging or selecting drum hits or dragging in the
  ruler, and toggling the loop no longer shifts the horizontal view on short
  tracks.
- **Swing** now delays off-beat hits at 0% Strength while preserving their
  timing offsets.
- Double-clicking Humanize Vel now saves zero even if the first click is still saving.
- The grid and saved edits preserve the MIDI timing and pitch of incomplete notes.
- Humanize Vel displays saved values above ±30.
- Cancelling a zoom drag restores the original horizontal scroll position.

- Zoom keeps the center beat in view after horizontal scrolling.
- Notes with missing note-offs or zero length no longer block transforms
  on other hits. Their timing and pitch stay unchanged.

- Session updates preserve fractional beats as JSON text to avoid the four-second
  `set field` timeout. Older session data remains readable.
- Selected velocity stems stay highlighted above unselected hits. Dragging any
  selected handle previews and saves the group, even when hits share a beat.
- The velocity lane stays aligned with the grid during zoom, scroll and resize.

- Instrument changes suggest a source until confirmation, preventing premature
  remaps. Previously saved tracks retain their configured maps.
- Custom Zoom and transform sliders stop on mouse or pointer release in LUNA.
  Cancellation and window blur restore the starting value. Keyboard controls
  include arrows, Page Up, Page Down, Home and End.
- **Humanize Vel** now shows the variation amount with a ± sign.

- Prevent simultaneous drum map imports in separate editor pages from overwriting each other.
- Preserve external LUNA timing and velocity edits under active transforms.
- Keep scope precedence when clip or note IDs repeat or change order.
- Release audition notes on their original tracks after focus changes and on disposal.
