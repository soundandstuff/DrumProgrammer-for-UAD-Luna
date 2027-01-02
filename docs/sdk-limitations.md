# LUNA SDK limitations

Some Drum Programmer behaviour is shaped by what the LUNA Builder SDK can and
cannot do today. This page lists each such decision, what it affects and why.
It is updated whenever a release adds, changes or removes one.

## Note Length handles and timing

**Affects:** dragging the end handle of a note-length bar, and setting note
lengths in milliseconds (since the Note Length feature).

LUNA's Add On web view does not draw the CSS resize cursors (SDK evidence
118). The length handle therefore uses a cursor supplied as an SVG image,
with `ew-resize` as a fallback.

Converting milliseconds to beats needs LUNA's tempo map, which the SDK
reports as unavailable until it has loaded. While it is unavailable, the
Note Length dialog disables the milliseconds unit; grid and beat values
stay available.
## Deleting hits under overlapping MIDI clips

**Affects:** edit-version switches, nudges, and other edits that delete or
replace hits in a MIDI clip covered by a higher MIDI clip on the same playlist.

LUNA can silently ignore a deletion when a higher MIDI clip on the same
playlist covers the hit's start. The SDK's `deleteNotes` selects notes and
runs `clear`. It has no command to delete a row directly from a specific
clip. A nudge can therefore add the moved hit while leaving the original
in place.

Drum Programmer checks every planned deletion before starting the edit.
If any hit starts inside the overlap, the entire edit stops and the active
variant stays unchanged. This includes variant switches, nudges and other
edits that replace hits. Move the covering clip away in LUNA and try again.

Hits that start outside the overlap remain editable. Adding hits or changing
only velocity or mute still works without this restriction.

## Loop and selection changes during MIDI edits

**Affects:** articulation changes, deleting and moving hits, and other edits
that rewrite notes (since 0.5.0).

The SDK selects notes in LUNA while it deletes or rewrites them, and LUNA links
the edit selection to the loop by default. Without a countermeasure, the loop
jumped to the edited note during each edit. Drum Programmer therefore turns off
LUNA's edit/play selection link for the duration of a MIDI write and restores
it afterwards.

Visible side effects:

- The edit/play link indicator in LUNA briefly turns off while a write runs.
- LUNA's numeric loop start and stop readout can show the edited note for a
  single frame. The loop itself and the playhead stay unchanged.

## Loops drawn on the Drum Programmer ruler

**Affects:** creating or resizing a loop on the Drum Programmer ruler (since
0.5.0).

Writing only the loop start and stop through the SDK does not give LUNA a valid
loop while the edit and play selections are linked. Drum Programmer first sets
LUNA's timeline selection to the range, then writes the loop. As a result,
drawing a loop on the ruler also sets LUNA's timeline selection to that range.

## Controller events (CC and aftertouch)

**Affects:** controller lanes and cymbal chokes via aftertouch (deferred).

The SDK can read, add and move existing controller events in a MIDI clip, but
it cannot delete or replace a single one. Editing controller data in place is
therefore not possible without leaving stale events behind. Controller lanes
and aftertouch-based cymbal chokes are deferred until the SDK supports this.
Cymbal chokes use choke articulations and note length instead.
