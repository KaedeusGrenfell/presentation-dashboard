# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]
### Added
- Automatic ad-hoc signing step on macOS builds (`scripts/after-pack.js`, run by electron-builder `afterPack`), so no manual `codesign` step is needed.
### Changed
- README documents the macOS build, the Intel-tested status and the Gatekeeper workaround.
## [0.5.5] - 2026-11-24
### Added
- Help menu: a Quick Start Guide window that works offline, plus links to the GitHub repository, the README and the issue tracker (opened in the default browser), and an About dialog. The File, Edit, View and Window menus are unchanged.
### Changed
- On a machine with a single display, the output window no longer opens automatically at launch, even if it was open last time. Only the console appears, with a note to click **Open Output**. Machines with two or more displays restore the output as before.
- Closing the console now quits the app and closes the Output and Help windows, on all platforms including macOS. Closing only the Output or Help window does not quit the app.

### Fixed
- Console: darker connection status colours for readability on the light background.

## [0.5.4] - 2026-11-24
### Security
- Updated the transitive `fast-uri` dependency (via electron-store) from 3.1.8 to 3.1.9, a patched version; lockfile only.
### Added
- First-launch migration of saved settings (host, cards, labels, output settings) from the old settings folder (`PPT Dashboard`, or `ppt-dashboard`) to the new one. The old folder is copied, not moved or deleted.
### Changed
- Renamed from PPT Dashboard to Presentation Dashboard: product name, window titles (output window is now "Presentation Multiview"), repository name (`presentation-dashboard`) and exe file name (`Presentation-Dashboard-0.5.4-portable.exe`). The Windows application id is now `com.presentationdashboard.app` and the footer reads "Companion Monitoring".
## [0.5.3] - 2026-11-24
### Fixed
- Setup: the display list, the "Only one display detected" hint and the Fullscreen button now follow the current monitor layout. Connecting or disconnecting a display while the app runs updates them without a restart, and Refresh updates the count as well as the list. The selected display is kept across refreshes (saved display, else the first non-primary, is the default). The hint now also suggests checking that Windows is set to Extend rather than Duplicate (Win+P, Extend).
- Setup: renaming a card with Enter or Tab did not update the Optional label if the edit took longer than about a second, because the periodic data refresh replaced the card list while the rename box was open. The rename now applies to the current card, so the list, output tile and saved config all show the new name.

### Added
- README screenshots of the console and the output window.
- README note on running the dashboard on the same machine as PowerPoint: in testing, a PowerPoint slideshow took over the second display and the fullscreen output could not be used there. Use the windowed output on that machine. This is not fully characterised.
- Public repository documentation: README, LICENSE (MIT), CONTRIBUTING, CODE_OF_CONDUCT, SECURITY, issue and pull request templates, and CI configuration for GitHub Actions and Bitbucket Pipelines.

### Changed
- Neutral footer text ("PPT Dashboard") and application id.
- Internal design and review notes (`.agents/`) are no longer tracked.

## [0.5.2] - 2026-11-20

### Added
- Small filename line under the card label on each output tile, showing the file for that card's own connection. It is truncated with an ellipsis when long, shows the full text as a tooltip, and is hidden when empty.
- Filename source for OSCPoint cards: the `presentationName` variable (not yet verified against a live Companion).

### Changed
- Tile font sizing reserves height for the filename line, so 1, 2, 3, 4 and 6 card layouts (including 4:3 windows) should not clip.
- New application icons (multi-size `.ico` for Windows, `.png` for macOS).

### Notes
- The filename line is OSCPoint only. QLab, Mitti, Millumin and StageTimer cards do not show one.

## [0.5.1] - 2026-11-04

### Fixed
- Fullscreen output now fills an external monitor on mixed-DPI, multi-monitor setups instead of keeping the built-in panel's aspect ratio. The window is placed on the target display first and fullscreen is applied afterwards.
- The remembered output display resolves more reliably after reboots and cable changes (looser id, label and bounds match), so the output no longer reverts to a windowed view on the built-in screen.

### Changed
- When a non-primary display is connected and no display has been chosen explicitly, the output opens fullscreen on the first non-primary display. An explicit choice always overrides this and is remembered.

## [0.5.0] - 2026-10-26

### Added
- QLab, Mitti and Millumin as monitored card types, each leading with a remaining-time countdown. Module ids: `figure53-qlab-advance`, `imimot-mitti`, `anomes-millumin`.
- Red time-remaining rule per module: QLab follows the running-cue status; Mitti and Millumin use the 30 second threshold only because they expose no transport state.
- `docs/CompanionModule-variables.md`, listing the Companion variables for the supported modules.

### Notes
- PVP (ProVideoPlayer) is not supported, because the official Companion module exposes no variables.
- QLab, Mitti and Millumin variable names and module ids were taken from documentation and manifests and have not been verified live.

## [0.4.1] - 2026-10-25

### Added
- Optional free-text descriptor when adding a card. If left blank, the connection label is shown.
- Time Remaining turns red at 30 seconds or less and stays red through a pause, clearing when media is stopped.
- Visible border around each output tile.

### Fixed
- Output tile font size is now bounded by both tile width and height, so narrow and 4:3 windows no longer cut off rows. The grid supports up to 6 cards.

## [0.4.0] - 2026-10-23

### Added
- Fullscreen and windowed output modes, with the windowed size and position remembered.
- Esc leaves fullscreen and brings the console forward.
- Single-display safety: a fullscreen request on a one-monitor machine, or with an unresolved saved display, falls back to windowed.

### Changed
- The main window is now a light setup and control console. The full per-card readout moved to the dark output window.
- Shared formatting helpers and an extended store schema (output mode, windowed bounds).

## [0.3.0] - 2026-10-18

### Added
- Cross-platform Electron app replacing the single-file browser dashboard (`PPT_Dashboard_v0.3.html`, kept for reference).
- Single main-process poller (1 Hz) against Companion's HTTP API, with a dynamic set of monitored cards (OSCPoint and StageTimer) and Time of Day from Companion's `internal` connection.
- Multiview output window for a second or external monitor.
- Configuration persisted with `electron-store`.
- Windows portable build via electron-builder.

### Fixed
- Display re-pick wiring and handling of non-array `/api/connections` bodies.
