# LUNA SDK limitations

Some Drum Programmer behaviour is shaped by what the LUNA Builder SDK can and
cannot do today. This page lists each such decision, what it affects and why.
It is updated whenever a release adds, changes or removes one.

## Arrow keys after moving a clip

After you move a clip in LUNA, the host consumes Left/Right keydowns with or
without Shift. Drum Programmer uses the keyup event to nudge selected hits
when the drum grid is focused, or to collapse and expand a focused group.
Releasing an arrow key in another control does not nudge hits or toggle groups.
A single press still works, but
holding the key won't repeat the action until you reopen the session.
Option+Left/Right is unaffected.

## Row Mute & Solo during undo and redo

**Affects:** undo and redo of row mute and solo, and hits added or changed
directly in LUNA while a row is muted or soloed.

LUNA reports history changes before the restored MIDI arrives. Notes can
arrive in several updates, and the SDK gives no signal that the last one
has arrived. Writing during any update can create an undo step and clear
Redo. Drum Programmer therefore checks the saved row controls against the
current note mutes without writing MIDI or session storage. Only edits in
Drum Programmer apply the row mix to new hits.

## Ornaments

The SDK has no separate ornament event. Drum Programmer stores flams and
drags as MIDI notes linked to the parent hit in the track document. Apply
converts millisecond offsets to beats using the session tempo map. Later
tempo changes keep those beat offsets, so the spacing in milliseconds can
change. Reapply the ornament to recalculate it at the new tempo.

Without a tempo map, Ghost and the removal controls remain available.
As with linked chokes, muting the parent directly in LUNA affects the
grid and export but leaves the grace notes’ host mute flags unchanged.

**Affects:** overlapping notes of the same pitch and channel.

LUNA stores notes as note-on and note-off events, and the SDK pairs each
note-off with the earliest open note-on of the same pitch. When notes of
the same pitch overlap, the read-back can swap their ends or lose them,
and a later edit can delete the wrong note-off and leave stray events.
Drum Programmer therefore refuses edits that would create such an overlap
and skips ornaments whose grace notes would overlap a sustaining hit of
the same pitch. Notes that already overlap, for example after edits made
directly in LUNA, stay as they are; move them apart in LUNA before editing
them in Drum Programmer.

## Linked choke mute

**Affects:** the mute state of a linked choke note when the parent hit is
muted or unmuted directly in LUNA, and undo and redo of row mute and solo
while a linked choke is present.

LUNA stores mute on individual MIDI notes. The SDK has no parent–choke
link and reports external edits only after they happen. History changes
can arrive before the restored MIDI, sometimes in several updates, and the
SDK gives no signal that the last update has arrived. A follow-up write
from Drum Programmer could therefore add an undo step and clear Redo.

Drum Programmer writes the linked choke mute only as part of an edit made
in Drum Programmer, such as row mute or solo, applying or removing a
choke, or another edit that changes the parent's mute. It never writes
linked mute changes while syncing with LUNA. If you mute or unmute the
parent directly in LUNA, the choke note in LUNA keeps its own mute state.
Drum Programmer still draws the choke as muted whenever its parent is
muted, without changing MIDI. To bring the choke note in LUNA back in
line with its parent, toggle the parent's row mute or solo in Drum
Programmer, or mute and unmute the choke note in LUNA.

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

## Deleting or unmuting hits under overlapping MIDI clips

**Affects:** deleting hits, moving hits, drum map and articulation changes,
Note Length edits, variant switches, and unmuting hits in a lower MIDI clip
covered by a higher MIDI clip on the same playlist.

A higher MIDI clip on the same playlist can cause LUNA to silently ignore
deletions and unmuting in the lower clip. The SDK's `deleteNotes` selects
notes and runs `clear`. Its `setMuted` selects notes and runs `mute_notes`.
The internal cause in LUNA is unknown. Moving a hit can leave the original
in place while adding a second hit at the destination.

Live tests in LUNA confirmed this with full coverage, regardless of whether
the hit was imported or a hit in the higher clip started at the same time.
Partial coverage has not been verified live. Drum Programmer applies the
same rule to hits that start inside the overlap.

If an edit would delete or unmute even one covered hit, Drum Programmer
stops the entire edit before writing. This includes moving hits, drum map
and articulation changes, Note Length edits that replace hits, variant
switches, and unmuting through row controls or **Clear Mute/Solo**.
Move the covering clip aside in LUNA and try again.

Adding hits, muting, and velocity-only changes still work. Hits in the top
clip and hits starting outside the overlap remain editable.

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

**Affects:** controller lanes and Cymbal Choke.

Cymbal Choke ships with choke articulations and note length only. The SDK
can read, add and move controller events, but cannot selectively delete
them. Replacing or removing a polyphonic aftertouch choke would leave the
old event in the clip, so aftertouch chokes are excluded. Controller lanes
remain deferred.
