# LUNA SDK limitations

Some Drum Programmer behaviour is shaped by what the LUNA Builder SDK can and
cannot do today. This page lists each such decision, what it affects and why.
It is updated whenever a release adds, changes or removes one.

## Row Mute & Solo during undo and redo

**Affects:** undo and redo of row mute and solo, and hits added or changed
directly in LUNA while a row is muted or soloed.

LUNA reports history changes before the restored MIDI arrives. Notes can
arrive in several updates, and the SDK gives no signal that the last one
has arrived. Writing during any update can create an undo step and clear
Redo. Drum Programmer therefore checks the saved row controls against the
current note mutes without writing MIDI or session storage. Only edits in
Drum Programmer apply the row mix to new hits.

## Linked choke mute and undo

LUNA stores mute on individual MIDI notes. The SDK has no parent–choke
link and reports external edits after they happen. Drum Programmer can
mute both notes together with its row controls. When you mute or unmute
the parent in LUNA, Drum Programmer updates the linked choke in a separate
undo step on the focused track. It skips this update during undo and redo
to preserve redo history. Undoing just the follow-up edit can therefore
leave the two notes with different mute states in LUNA.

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
