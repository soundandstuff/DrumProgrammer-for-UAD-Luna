# Drum Programmer for UAD LUNA

Drum Programmer is a LUNA add-on by soundandstuff for writing drum MIDI
and moving parts between drum libraries. Open it in the editor or use a
floating window alongside your session.

## Versions

On an instrument track, open **Versions** and choose **+ New Version**.
This saves the current part as **V1** and starts you on a copy, **V2**.
The toolbar button now shows the active version. Open it and select **V1**
to hear the original. Switching or duplicating saves your live edits first.

Edit the active name or notes and click away to save. Enter saves a name
and Cmd/Ctrl+Enter saves notes. Click a star to rate the version or click
the same star again to clear it. Hover over a star to preview the rating. **Delete** loads the neighboring version.
Deleting the last one leaves the current MIDI in place.

Variants are saved per track in the session, independently of LUNA playlists
and track versions. They include transforms, maps, remap decisions and custom
instrument names. Switching skips deleted clips and leaves newer clips created
directly in LUNA untouched. A Drum Programmer clip missing from a version
stays in place but becomes empty. Switch back to restore that version’s hits.
Notes without a note-off can only change velocity and mute state.

## Drum grid

Focus an instrument track in LUNA. The grid places hits from all its MIDI clips
on the session timeline. By default, brighter diamonds indicate higher velocity.
Turn on **Velocity Colors** in **⚙ Settings** to use the velocity lane’s color scale for the
diamonds. Selected hits then have a white outline. The editor remembers this
preference locally when browser storage is available.

Use the **Guide** picker to choose an audio track while keeping your drum
track focused. The Audio Guide Track Waveform Overlay shows the active
playlist behind the grid so you can line up hits with transients. It follows
clip edits, tempo changes, scrolling and zoom. Audio without a waveform
overview leaves the grid clear.

Adjust **Opacity** from 5% to 60% (default 25%) or choose **Guide: Off**
to hide the waveform. The editor remembers both settings locally. If the
saved track is missing from the session, the guide stays off.

Press **T** to zoom in or **Z** to zoom out around the center beat.
Hold **Option (Alt)** and scroll over the grid or velocity lane to zoom
around the beat under the pointer.

The playhead follows LUNA across the ruler, marker lanes, grid and velocity lane.
In **⚙ Settings**, **Follow Playhead** scrolls the view as you navigate or play. It starts on and the
editor remembers your choice locally. Click or drag the lower ruler ticks
away from loop edges to move the playhead.

In **⚙ Settings**, **Session Markers** shows LUNA’s markers and updates as you edit them in
LUNA. **Drum Markers** shows a separate set saved with the session and
shared across tracks in this editor. The **Session markers** lane starts visible and
the **Drum markers** lane starts hidden. The editor remembers each choice locally.

- Click a marker or empty space in either lane to move the playhead there.
- In the drum lane, click **+** to add a marker at the playhead or
  double-click empty space to place one there. **Snap** applies to both.
- Double-click a drum marker to rename it. Press **Enter** or click away
  to save, or press **Escape** to cancel.
- Hover over a drum marker and click **×** to delete it. You can also
  **Option-click (Alt-click)** or right-click it.
- Markers at or near the same position sit side by side so each stays
  clickable. Hover over one to see its full name.

Drag the top strip of the ruler or **Shift-drag** anywhere on the ruler
to set a loop and enable looping. Drag either edge to resize the range.
**Snap** uses the current grid division and modifier for both gestures.
Click **Loop** or double-click the loop bar to toggle looping without
changing the range.
The ruler shows the loop range in amber when looping is on and in a muted
color when it’s off. Shading and boundary lines mark the same range behind the hits.

In **⚙ Settings**, **Play From Stop** switches LUNA’s **Play From Stop Location** preference
on or off. When it’s on, playback resumes where you stopped. Changes in
LUNA also update the checkbox.

**Smart Selection** works on editable hits in visible rows without writing to LUNA.
Click an instrument name or focus it and press **Enter** to select the row.
**Shift-click** or **Shift+Enter** adds the row to your selection.

Open **Select ▾** and choose **Whole Track**, **Selected Clips** or **Current
Selection**. Select all hits in that scope, invert the selection, or filter
by the playhead’s bar, beat numbers, or an inclusive velocity range.
Inverting leaves hits outside the scope unchanged. **Select Muted** finds
individual and remap mutes and ignores row controls.

Press **Cmd+A** (Mac) or **Ctrl+A** (Windows) to select all hits on visible
rows across the track, including hits outside the viewport. **Scope** switches
to **Selection** and **Note Vel** updates for those hits.

**Row Mute & Solo** uses LUNA’s native MIDI note mute. Click **M** to mute
a row or **S** to solo it. You can solo several rows at once. Mute takes
priority, even on a soloed row. Muted hits appear dimmed. **Clear Mute/Solo**
restores the mix while preserving individual and remap mutes.

Row controls apply to hits you add in Drum Programmer. Hits you add or
change directly in LUNA keep their LUNA mute settings. An unmuted hit
on a muted row turns off its **M** indicator. An unmuted hit outside the
soloed rows turns off the **S** indicators. Other muted hits stay muted.

Hold the speaker icon at the right of a row to audition its note, even when
muted. With the icon focused, hold Space or Enter. Release to stop.

Double-click an instrument name or press **F2** while it has focus to rename it.
Press Enter or click away to save, or press Escape to cancel. Choose
**Reset to default** in the editor or
use the reset arrow beside a custom name to restore the original label.
Names are saved per track without changing MIDI. They follow matching
articulations across maps, with separate names for alternative rows.
Unmapped rows keep their names by pitch.

By default, only used drum map rows appear. Clear **Hide Unused** to see the
whole map. Clear **Hide Unmapped** to add pitches outside the map (C3 = 60).
Clear both to show all 128 pitches.

Click a hit, Shift-click to toggle others, or drag on empty space to select a
rectangle. In **Select**, drag a hit or a selected group horizontally to
change timing, vertically to change articulation, or diagonally to do both
in one edit. **Snap** aligns the grabbed hit to the chosen division and
modifier. Turn it off for free timing. The group stops when any hit reaches
its clip start or the edge of the visible rows.

Hold **Shift** before or during a drag to lock the stronger direction.
Release Shift to move freely again. **Escape** cancels the preview.
Wait for LUNA to finish each move before dragging again. Use LUNA undo
to revert.

**Option/Alt-drag** a hit in either tool to copy it or the selected group.
The originals stay in place. Release to select the new hits. Copies use
the same Snap and Shift controls and leave the clipboard unchanged.
Overlaps are skipped and reported. As with paste, you can drop copies
into a free gap to create a clip. To keep each copy on its original row,
enable **Lock drag copies to their lane** in **⚙ Settings**. This setting
starts off and is saved locally.

## Grouped drum rows

Open **Rows ▾** and turn on **Group by Instrument**. The flat view is the
default. Each track remembers its layout across edit versions. **Hide Unused**
and **Hide Unmapped** filter the rows before grouping. By default, the highest
visible pitch in each group determines its position.

Drag the grip at the left of a label and release at the insertion line.
In flat view you can move any row anywhere. In grouped view, drag a header
to move the whole instrument, even when collapsed. Articulations move
within their instrument. Press **Escape** to cancel a drag.

Click a grip or right-click a label or header for **Move Up**, **Move Down**,
**Move to Top** and **Move to Bottom**. You can also focus a grip and press
**Enter**, or press **Shift+F10** on a label. Moves skip hidden rows and
keep their saved positions. New rows appear at the end in default order.

**Rows ▾ → Reset Row Order** restores the default order in the current view.
In grouped view it resets both instruments and their articulations. The
other view’s order and collapsed groups stay as they were. Reordering
leaves MIDI and undo history unchanged.

Click the triangle beside an instrument to collapse or expand it. With the
triangle focused, press **Left** to collapse or **Right** to expand. Use
**Collapse All** or **Expand All** in **Rows ▾** to change all visible groups.
Click an instrument name to select its editable hits. **Shift-click** adds
them to the selection.

A collapsed group shows one summary lane and keeps its selected hits.
Hover over a hit to see its articulation. Click, Shift-click or drag a
selection box to select hits. You can still edit velocity and see muted
hits. Dragging a selection that includes a summary hit changes only timing.
**Option/Alt-drag** copies each hit on its original articulation.

Double-click the summary lane in **Select**, or click it in **Draw**, to
expand without writing a hit. Draw reveals unused mapped rows and keeps
groups collapsed until you expand them. Expand a group to use its row
mute and solo buttons or change a hit’s articulation with **Option/Alt+Up/Down**.
These keys skip collapsed groups.

## New Drum Clip

Choose **1, 2, 4 or 8 bars** starting at the playhead’s bar (default **2**),
the active **Loop**, or the current LUNA time **Selection**. Click **New Drum
Clip** in the toolbar or in the middle of an empty track. A dashed draft
opens in **Draw**. For a one-bar draft, double-click a gap in **Select** or
click it in **Draw**. If the range overlaps a clip on the active playlist,
the status message names the conflicting clip.

Click inside the draft or paint a row of hits to create the clip in LUNA.
New hits use **Vel** (default 100) and the track’s most common MIDI channel,
or channel 1 on an empty track. **Escape**, **Cancel** or changing tracks
discards an uncommitted draft without writing to LUNA.

Creating a clip takes multiple undo steps. LUNA creates the clip separately
from the undoable save, which includes any note corrections. Trimming the
clip to the draft range can add another step. Use **Undo** until the clip
disappears.

## Draw, delete and nudge hits

- **Select (V)** is the default. Double-click empty space on a row to add a hit
  inside an existing MIDI clip on the active playlist.
- **Draw (D)** temporarily shows all mapped rows. Click to add a hit or drag
  horizontally to paint a row at grid intervals. Release to save the sequence
  as one edit or press **Escape** to cancel. Turn off **Snap** or hold
  **Cmd/Ctrl** for free placement.
- Set **Vel** in the toolbar from 1 to 127 (default 100). Drag vertically
  when drawing a single hit to adjust its velocity.
- Click a hit in **Draw** to erase it. **Option/Alt-click** selects a hit in either tool.
  **Backspace** or **Delete** removes the selected hits and keeps the clip.
- **Left/Right** moves the selection by one grid step, including triplet or
  dotted timing. **Option/Alt+Left/Right** moves it by 10 ms according to the
  tempo map, even with Snap off. A group uses the position of its earliest hit
  and stops together at clip boundaries.
  After moving a clip in LUNA, **Left/Right** with or without **Shift** acts
  on release. [Key repeat resumes when you reopen the session](docs/sdk-limitations.md#arrow-keys-after-moving-a-clip).
  **Option+Left/Right** is unaffected.

## Note Length

Choose **Rows ▾ → Show Note Lengths** or press **L** to show or hide bars
across the track. Right-click a row label to toggle just that row. Bars
start hidden. Each track remembers its display settings independently of undo.

In **Select**, drag the end of a selected bar to snap the note-off to the
grid. Hold **Cmd/Ctrl** for free adjustment. All selected hits change by the
same amount, limited by the shortest hit and each clip end. Diamonds take
priority over handles. For very short hits, zoom in or use the menu.

Right-click a hit and choose **Expression ▾ → Note Length…**. **Set** accepts
a grid value, beats or milliseconds. **Scale** accepts 10–400%. **Legato to
Next Hit** ends each hit at the next one on its row and channel in the same
clip, leaving the last one unchanged. **Reset Note Length** restores the
duration before the first edit. Press **Enter** to apply or **Escape** to cancel.

With one row selected, **Use as default for new hits in this row** saves the
Set length for drawing. Copies and pastes keep their own lengths. Milliseconds
require the tempo map and convert to beats at each hit when applied. The
row default uses the first selected hit’s converted length. Later tempo
changes leave the written beat lengths intact.

## Cymbal Choke

Right-click selected hits and choose **Expression ▾ → Cymbal Choke…**.
Set **After** to a grid division or 10–10000 ms (default 250 ms).
Milliseconds require a tempo map. The preview shows the stop time on
the grid and the method for each row. Press **Enter** to apply or
**Escape** to cancel.

- **Automatic** prefers the matching choke articulation, such as Crash 2
  Choke for Crash 2, because some samples ignore MIDI note-off. If the map
  has no match, it uses **Note Length**.
- **Choke Articulation** adds a linked hit and leaves the original duration
  intact. Use **Choke by** to choose a specific sound, such as a closed
  hi-hat to stop an open one.
- **Note Length** shortens the MIDI note. It stops the sound only if the
  instrument responds to note-off. For ML Drums Crash 1, use Crash 1 Choke.
  For other drums, choose this method or pick an explicit **Choke by** sound.

Chokes at or beyond the clip end or the next strike of the same cymbal
on the same channel are skipped. Reapply to replace a choke. Switching to
**Note Length** removes the linked hit even if the parent already ends
before the requested stop. **Remove Choke**
deletes the linked hit or restores the original duration. After a manual
length change, use **Reset Note Length** instead.

Moving, muting or deleting a parent hit affects its linked choke. Changing
the parent’s articulation retargets an automatic choke when a match exists.
An explicit choice stays fixed. Moving the choke alone detaches it.
If a move, nudge, Quantize or Humanize would push a linked choke to or past the
end of its clip, Drum Programmer rejects the whole edit and writes nothing.
MIDI export omits an individually muted parent together with its linked
choke. It still ignores row mute and solo.
Row mute and solo in Drum Programmer mute and unmute the linked choke
together with its parent. If you mute or unmute the parent directly in
LUNA, the choke note keeps its own mute state in LUNA, but Drum Programmer
draws it as muted while the parent is muted. See
[SDK limitations](docs/sdk-limitations.md#linked-choke-mute).

## Ornaments

Right-click selected hits and choose **Expression ▾ → Ornaments…**.
Preview the result on the grid. Press Enter to apply or Escape to cancel.

- **Flam** adds one grace note, initially 25 ms early at 60% of the hit’s velocity.
- **Drag** adds two or three grace notes. The default is two strokes spaced
  35 ms apart, rising from 40% to 60% of the hit’s velocity.
- **Ghost** sets a fixed velocity (default 40) after Humanize. **Reset
  Velocity Shape** restores the underlying velocity. Editing velocity by
  hand also clears the shape.

Grace notes follow the parent’s timing, articulation and mute. Reapplying
a flam or drag replaces its grace notes. A collision or clip boundary
skips the entire ornament for that hit. A collision also includes a hit
of the same pitch that sustains into a grace note. Moving, nudging or
transforming hits stops without writing anything if it would make a hit
overlap another hit of the same pitch. **Remove Ornaments** removes the
selected grace notes or those of selected parents, keeping chokes and
ghost velocities intact.

## Hit clipboard and articulation

- **Cmd/Ctrl+C** copies the selected hits with their audible timing and velocity.
  Copy a hit and its choke together to preserve the link. A choke copied
  alone becomes independent. **Cmd/Ctrl+X** cuts the selected hits and
  includes each parent’s linked choke automatically. The panel
  and floating window share a private clipboard. Your system clipboard stays unchanged.
- **Cmd/Ctrl+V** and **Paste at Playhead** use the playhead position. With
  Snap on, the first hit aligns to the grid.
- Right-click a hit or an empty spot on the grid. **Paste at Next Beat** uses
  the next musical beat after that position. **Paste at Next Bar** starts on
  beat 1 of the following bar. Each paste command shows its destination as
  `bar|beat` and preserves the spacing between hits.
- **Cmd/Ctrl+D** duplicates and selects the copies. The distance is the
  selection span plus one grid step, rounded up to a whole beat. Repeat to
  extend the pattern. **Duplicate to Next Bar** moves the copies one bar
  forward from the selection, preserving each hit’s position within its bar.
- **Option/Alt+Up/Down** previews one visible row per press and stops when
  any selected hit reaches the edge. Rapid presses save as one edit after a
  short pause. **Escape** cancels the preview. Right-click and
  choose **Change Articulation…** to search all rows, including unused ones.
  An overlap cancels the whole change.

Right-click the grid for all clipboard actions and **Delete**. Paste skips
overlaps and reports the count. Hits can span clips and one free gap wide
enough for whole bars, or use an existing draft. On another track, resolve
any unmatched articulations before pasting. These choices apply only to
the new hits.

## Switching drum maps

Open **Drum Map** in the toolbar and hover over or click a library to see
its maps. The 100 built-in maps are grouped by vendor. Imports and custom
maps appear under **User Presets** at the top of the menu, Source Map picker
and MIDI export Target Library picker. **Best Matches** lists the five
highest-ranked built-in source maps.

Click **Tags** beside a user preset or choose **⋯ → Tags** for the active
preset. Type a tag and press Enter or click **+**, or pick an existing tag.
Click **×** to remove a tag, then **Save**. Click a tag at the top of
**User Presets** to filter the list and click it again to clear the filter.
Single-map JSON files and bundles keep tags. Editing tags leaves MIDI unchanged.

When you first open a track with MIDI notes, choose the library that created
the part. The percentage shows how many distinct pitches each built-in or
imported map covers. A recognized instrument helps break ties. Several maps
can match every pitch, so check the suggestion before accepting it.

**Set as Source** updates the articulation labels without writing MIDI.
**Dismiss** keeps the current map. LUNA saves either choice per track.
Previously configured tracks skip this step.

Choose a drum map in the toolbar to remap all MIDI clips on the focused track.
Completing a switch also confirms the current source if you skipped the prompt.
After confirmation, changing the instrument selects its map if the plugin is
recognized. Opening a session or returning to a track recalls its saved map.

When every hit has a match, the switch saves immediately. Otherwise the
**Unmatched articulations** panel lists only the missing sounds used in the
part. Unmapped pitches show Yamaha note names and MIDI numbers (C3 = 60).
Hold a row’s speaker button to audition its original pitch, then choose an
action for that row.

- **Redirect** sends the hits to a target articulation. Review the suggested
  match or choose another one.
- **Mute** silences the hits.
- **Keep Pitch** retains each original MIDI pitch. This is the default when
  there is no suggestion.

**Apply** saves the switch and remembers your choices for this track and
target map. **Cancel** leaves the MIDI and active map unchanged. Changing
tracks discards unapplied choices.

Open **⋯** beside the drum map picker. **New Custom Map** duplicates the
current map. Enter a name and click **Save** to switch to the copy.
Export the current map as JSON or CSV, or export all built-in and saved maps
in one JSON bundle. Importing a bundle adds a fresh copy of each map.

Use **Import Map** in the same menu to load an ML Drums preset (`.mpreset` or `.xml`) or a
[CSV or JSON map](#drum-map-formats). The importer reads the preset’s MIDI
key assignments and uses the preset name, falling back to the filename.
Each import gets a new ID. CSV maps use the filename without its extension.
Select the imported map in the toolbar to use it. Imported maps remain
available across sessions on this computer.

## MIDI Import with Auto-Remap

Focus a drum track and choose **⋯ → Import MIDI (.mid)…** beside the drum map,
or drop a `.mid` or `.midi` file onto the grid. Type 0 and Type 1 files with
PPQ timing up to 5 MB are supported. Only notes are imported.

Select tracks and channels in the preview. Channel 10 is preselected when present.
Check the suggested **Source Map** or choose a built-in map or user preset.
The **Target Map** stays on the focused track’s active map.

Choose the playhead or the start of its bar as the origin. Leading silence is
preserved. Use the track channel or keep each note’s file channel. The preview
counts overlaps that will be skipped and flags placement errors. Hits in a gap
use the active draft or create a clip spanning the required whole bars.

Audition unmatched articulations and choose **Redirect**, **Mute** or **Keep Pitch**.
These choices apply only to this import. **Row Mute & Solo** applies to hits
imported here. Clearing the row mix leaves individually muted hits muted.

## Export MIDI

Open **⋯** beside the drum map and choose **Export MIDI (.mid)…**.
**Current / Original** keeps your edited pitches. Choose another **Target Library**
to remap the file without changing the track. Unmatched hits keep their pitches.
The status message reports how many were kept.

**Scope** defaults to selected notes, then selected clips, then the whole track.
MIDI export ignores Row Mute/Solo and skips individually muted hits and remap
mutes. **Start at Bar 1** moves the bar containing the first exported hit to
bar 1, preserving the hit’s position within that bar. Turn it off to keep
session positions.

Click **Export .mid** to download a single-track Standard MIDI File (Type 0,
480 PPQ) with edited timing and velocities, the session’s initial tempo and
the current time signature.

## Inline velocity fader

Press and hold a diamond in the drum grid for **220 ms** to open a mini
fader beside it. Keep holding and drag up to play louder or down to play
softer. The badge shows the held hit’s velocity (1–127). Moving more than
4 pixels before the fader opens keeps the normal note drag active.

Hold a selected hit to adjust the whole selection by the same amount.
Each hit stops at 1 or 127. **Note Vel**, the velocity lane and the edited
diamonds update as you drag. The diamonds show velocity colors during the
drag even with **Velocity Colors** off. Release to save one undoable edit or press
**Escape** to cancel. The selection stays intact.

## Linked velocity lane

**Note Vel** shows the selected hit’s velocity or the range across selected
hits. It updates during selection and dragging. Stems and caps progress from
blue and teal through green, gold and orange to red at 127. White outlines
mark selected caps. With **Velocity Colors** on, diamonds change color as
you drag the stems.

Drag a stem up or down to change a hit’s velocity from 1 to 127. Drag a
selected stem to shift the whole selection, including hits outside the view.
Each hit stops at its own limit. Where stems overlap, selected stems take
priority. To edit a different hit at the same beat, select it in the grid
first. The lane stays aligned as you zoom, scroll or resize the window.

Release to save the preview in one edit. A click leaves velocities unchanged.
A manual edit sets a new base velocity even when humanize is active.

## Quantize and humanize

**Scope** follows selected grid hits (**Selection**). With no hits selected,
it picks **Clips** for MIDI clips overlapping the LUNA timeline selection on
the focused track, or **Track** if none overlap. A manual choice stays in
effect until the track, selected hits or selected clips change.

Click the track name or focus it and press Enter or Space to clear the hit
selection and switch to **Track**. For **Clips**, open the clip picker and
check clips or choose **Use selected hits’ clips**. Press Escape or click
outside to close it. Changing scope recalls the group’s settings without
moving the grid or editing notes.

Drag **Quantize Strength**, **Swing** or **Humanize Timing** to see the
diamonds and their velocity stems move together. Release to save the change
as one edit in LUNA.

- **Quantize** moves hits toward the chosen division independently of **Snap**.
  At 0% Strength, **Swing** delays off-beat hits while preserving how early
  or late you played them. On-beat hits stay put. Increase Strength to pull
  hits toward the swung grid. **Reset quantize** returns both sliders to 0%.
- **Humanize** varies timing in thousandths of a beat. Drag **Humanize Vel**
  right for seeded variation up to ±30 or left to bring velocities closer to
  the scope’s average. At −100%, hits converge on the rounded average.
  The slider snaps near zero. Double-click to reset it to zero. Handles,
  **Note Vel** and **Velocity Colors** update as you drag. **New variation**
  changes the random pattern while keeping both amounts.

Notes with a missing note-off or zero length keep their timing and pitch.
Velocity and mute edits still apply.

Click a slider to jump to a value or drag to adjust it. The **Zoom** slider keeps the
grid and velocity lane aligned. It anchors the left edge at the start and
the center beat after you scroll. Transform sliders save once on release, even outside
the slider. If the window loses focus during a drag, the previous value
returns. Use arrow keys for small steps, Page Up and Page Down for larger
steps, and Home and End for the limits.
Use LUNA undo to recall earlier settings. Each reset removes that effect for
the current scope. With both effects at zero, hits return to their base
timing and velocity, including manual edits. Where scopes overlap, the last
matching setting in the saved order wins for each effect.

## LUNA SDK limitations

Some behaviour depends on what the LUNA Builder SDK supports today, such as
how loops are written and why controller lanes are not available yet. See
[docs/sdk-limitations.md](docs/sdk-limitations.md) for each case and its
effect.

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

Vitest runs the domain and MockEngine integration tests without LUNA. The official
`add-on-typescript` build emits `dist/main.js` and `dist/main.css`.
Use `npm run dev` to rebuild on save. With LUNA running, use `npm run serve`
in another terminal and open <http://localhost:8790/> for a browser preview.

After `npm run build`, run `node tests/instrumentLabels.cjs` to check instrument
renaming, reset and audition in a browser. Run `node tests/hitEditing.cjs` for
hit editing and `node tests/nudgeFocus.cjs` for arrow-key nudging and
group controls. These tests require Playwright and Chromium. If Playwright is installed
elsewhere, set `NODE_PATH` to its parent
`node_modules` directory. To use system Chrome, set `CHROME_PATH` to its executable.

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

## Built-in maps and remapping

Use `getBuiltInMap(id)` or `detectBuiltInMapForPlugin(name)` in
`src/domain/builtInMaps.ts`. Detection ignores case and format suffixes such
as `(VST3)` and `(AU)`. Unknown names return `undefined`.

| Map ID | Recognized plugin names |
| --- | --- |
| `gm` | General MIDI |
| `ml-drums` | ML Drums, ML Drums Free |
| `sd3` | Superior Drummer 3 |
| `ggd-mm2` | GGD Modern and Massive 2, GGD Modern & Massive 2 |
| `addictive-drums-2` | Addictive Drums 2 |
| `toontrack-ezdrummer-2` | EZdrummer 2 |
| `toontrack-ezdrummer-3` | EZdrummer 3 |
| `steven-slate-drums-ssd5` | Steven Slate Drums 5, SSD5 |
| `bfd3-drums` | BFD3 |

The SD3 map uses Core defaults. Cymbal assignments depend on the loaded kit.

Built-in maps share articulation names. Use those names in the `name` field
of an imported map to match across kits, even when MIDI pitches differ.
For example, `China 1` and `China 1 Choke` are separate articulations.
The remapper also recognizes `Cymbal China 1 Mute/Choke` as `China 1 Choke`.

In `src/domain/remapper.ts`, `canonicalizeNotes` preserves the performance and
identifies source articulations. `planRemap` prefers exact IDs, then checks
common imported labels. It groups only missing articulations used in the part.
Unknown notes group by original pitch and channel and receive no suggestion.

Same-family suggestions are never applied automatically. `applyRemapDecisions`
uses only the current target map’s decisions to redirect a group to a MIDI
pitch (0–127), mute it or keep each original pitch. Undecided groups remain
unmatched.

## Quantize and humanize

Use `applyTransforms` from `src/domain/transform.ts` to render canonical notes
in input order. For example, this applies sixteenth-note triplets and a small
amount of timing and velocity variation to one clip.

```ts
const rendered = applyTransforms(
  notes,
  { gridBeats: gridBeats('1_16', 'triplet'), strength: 0.75, swing: 0 },
  { seed: 42, maxOffsetBeats: 0.01, maxVelocityChange: 5 },
  { scope: { kind: 'clips', clipIds: ['verse'] } },
);
```

- Scope defaults to the whole track. Use `clips` with `clipIds` or `selection`
  with `noteIds` to limit both transforms. Pass `null` to disable either one.
- `gridBeats` and `gridTicks` accept divisions from `1_1` through `1_128` in
  powers of two. Modifiers are `normal` (default), `triplet` (⅔) and `dotted` (3/2).
- The grid starts at beat zero. Swing runs from 0 (straight) to 1 (maximum,
  delaying every second subdivision by half a step). At zero strength, only
  hits nearest an unswung off-beat receive that delay. Positive strength
  interpolates toward the nearest swung point, reaching it at 1. Ties go
  to the later point.
- Humanize runs after quantize. The seed and note ID determine independent
  timing and velocity offsets for positive amounts. Negative `maxVelocityChange`
  compresses toward the mean base velocity of all notes in that scope, reaching
  full compression at −30 and below. Timing stops at zero for notes that start within a clip. Hidden notes retained
  before the start of a split or trimmed clip keep their positions unless you
  move them explicitly. MIDI velocity stays within 1–127 in whole steps.
- Each result preserves the canonical fields and adds `startBeats`, `tick` and
  `velocity`. Only `tick` rounds to the nearest tick. Setting amounts to zero
  restores the exact base timing and velocity. The default `ticksPerBeat` is
  96,000,000,000 per quarter note. Invalid settings and unsafe tick results
  raise `RangeError`.

For stored settings, `applyScopedTransforms(document.notes, document.transforms)`
uses the last matching non-null setting for each transform independently.
A zero amount overrides an earlier setting. Each note renders once from its
canonical values.

## Track editing

After `await adapter.start()`, use `adapter.engine` for the focused track.
Await each command before issuing another. A MIDI edit renders from canonical
values, writes MIDI and session storage, then publishes the document to
subscribers. Track-wide edits include all playlists on the track. Undo and
redo restore the stored document alongside the MIDI. An unrecognized instrument
defaults to GM, and alternative and unknown pitches stay as imported.

```ts
const [hit] = adapter.engine.getRenderedNotes();
if (hit) {
  await adapter.engine.moveNotes([hit.id], 0.25);
  await adapter.engine.setVelocities([{ id: hit.id, velocity: 96 }]);
}
```

Pass an optional track, clips or selection scope as the second argument to
`setQuantize` or `setHumanize`. Updating a setting keeps its position in
the scope order. Clip and note IDs form sets, so order and duplicates
do not affect precedence. Use zero amounts to restore the edited bases.

Timing and velocity edits in LUNA become new base values independently.
New notes keep both entered values. For matching notes, `setQuantize`
reapplies timing and `setHumanize` reapplies each property with a nonzero
amount. Other edits leave these manual values intact.

Audition releases go to the track where each note started, even after focus
changes. Await `adapter.dispose()` to finish releasing all held notes.

The `drum-programmer` storage context keeps the map, canonical notes, settings
and decisions per track. It stores each update as a JSON string to preserve
fractional beat values. Existing sessions with object values still open and
switch to the string format on the next edit.
The adapter matches replacement rows by clip, channel,
pitch, timing and velocity because LUNA assigns new row IDs.

Use `setInitialSourceMap(mapId, catalog)` to identify a source without
repitching notes. The catalog is optional for built-in maps.
The picker calls `requestMapSwitch(map)`. After source confirmation,
recognized instrument changes use the same command.
For unresolved groups, TrackEngine exposes `pendingPlan` and `pendingMap`.
Pass choices to `applyUnmatchedDecisions` or call `preview()` to cancel.
MapStore keeps custom maps in the global `drum-programmer-maps` context.

SDK 3.1.4 exposes replacement row IDs after the transaction and has no mute
flag on `addNotes`. Moving or repitching a muted hit therefore needs a separate
mute undo step. Incomplete notes cannot be rewritten.

## Stage 1 roadmap

| PR | Deliverable |
| --- | --- |
| 1 | Editor scaffold, core domain types and CSV/JSON parsing |
| 2 | Drum map catalog and remap engine |
| 3 | Non-destructive quantize and deterministic humanize |
| 4 | TrackEngine, LunaAdapter and session storage |
| 5 | Drum grid, instrument labels, audition, two levels of unused-note hiding and snapped or free moves for single notes and groups |
| 6 | Linked velocity lane below the grid and transform controls for tracks, clips and selections |
| 8 | Map picker, local imports, automatic switching and inline unmatched articulation decisions |
| 10 | Source library confirmation, slider release fixes, live velocity values, colored stems and floating window support |
| 11 | Session save fixes, group velocity editing, synchronized zoom, custom sliders and optional velocity colors |
| 13 | Live diamond colors, bipolar velocity humanization, compact clip picker and track scope shortcut |
| 15 | Keyboard and pointer zoom, interactive bar ruler, session loop display and Play From Stop sync |
| 17 | Live session markers and editable drum markers in independent lanes |
