# Changelog

This project follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Added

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
- CSV and JSON drum map parsers with pitch validation (C3 = 60) and alternative notes.
- Built-in maps for General MIDI, Extended Acoustic, Rock Core and Modern Metal.
- In-memory drum remapping with same-family suggestions and per-target
  redirect, mute and keep decisions.
- Non-destructive quantize and seeded humanize for tracks, clips and note
  selections, with adjustable strength, swing, triplet and dotted grids.
- TrackEngine commands for canonical note edits, scoped transforms and pending
  map switches, with per-track session storage.
- Reactive LUNA track, clip and instrument subscriptions, transactional MIDI
  edits, live audition and MockEngine integration tests.

### Changed

- Renamed the three non-GM presets without changing their MIDI layouts.
  Plugin detection now accepts preset names, IDs and optional custom patterns.

### Fixed

- Preserve external LUNA timing and velocity edits under active transforms.
- Keep scope precedence when clip or note IDs repeat or change order.
- Release audition notes on their original tracks after focus changes and on disposal.
