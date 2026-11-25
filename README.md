# Presentation Dashboard

A desktop app for monitoring [Bitfocus Companion](https://bitfocus.io/companion) sources during live events. It polls Companion's HTTP API once per second and shows presentation, timer and video-playback state for each monitored machine, including a multiview output window you can send to a second monitor for front-of-house viewing.

The app is **read-only**. It never writes values back to Companion or presses buttons.

> **Status:** version 0.5.5, pre-1.0. The Windows portable build is used and tested. See [Tested and untested](#tested-and-untested).

## Screenshots

- **Console window**: the light setup and control window.

  ![Console window](docs/images/console.png)
- **Setup dialog**: choose the Companion host, add cards from the list of active connections with an optional label, reorder or remove them, and pick the output display.

  ![Dashboard setup dialog](docs/images/dashboard_setup.png)



- **Output window**: the dark multiview, with the red time-remaining state on one card.

  ![Output window](docs/images/output_window.png)



## What it does

The dashboard has two windows:

- **Console** (light theme): setup and control. Shows connection status, an online dot per monitored instance, a compact Timer and Time of Day, instance pickers and the output-mode controls. It does not show the per-card readout.
- **Output** (dark theme): the full per-card readout in a scaling grid of up to 6 tiles. Run it fullscreen on an external monitor or as a normal resizable window.

You choose a dynamic set of **monitored cards**, one per Companion connection. Each card has an optional descriptor label (for example "Stage left laptop"). If you leave it blank, the connection's label is shown.

## What it works with

| Source      | Companion module                                                                                                                                                      | Platform notes                                                     | Tested live                               |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ | ----------------------------------------- |
| PowerPoint  | [Zinc:OSCPoint](https://github.com/bitfocus/companion-module-zinc-oscpoint), module id `zinc-oscpoint`, with the [OSCPoint add-in](https://github.com/phuvf/oscpoint) | The add-in runs on each PowerPoint machine and is **Windows only** | Yes |
| Timer       | [Neodarque StageTimer2](https://github.com/bitfocus/companion-module-neodarque-stagetimer2) (any module id containing `stagetimer`)                                   | The module is **macOS only**                                       | Yes                                       |
| QLab        | [QLab with feedback](https://github.com/bitfocus/companion-module-figure53-qlab-advance), module id `figure53-qlab-advance`, variable namespace `qlabfb`              |                                                                    | **No**                                    |
| Mitti       | [Mitti module](https://github.com/bitfocus/companion-module-imimot-mitti), module id `imimot-mitti`                                                                   |                                                                    | **No**                                    |
| Millumin    | [Millumin module](https://github.com/bitfocus/companion-module-anomes-millumin), module id `anomes-millumin`                                                          |                                                                    | **No**                                    |
| Time of Day | Companion's built-in `internal` connection                                                                                                                            |                                                                    | Yes                                       |

Companion must be running and reachable from the machine that runs the dashboard.

Other timer modules should work if their id contains `stagetimer`, but they have not been tested. Any module the app does not recognise is shown with a generic fallback view.

**PVP (Renewed Vision ProVideoPlayer) is not supported.** The official PVP Companion module exposes no variables, so there is nothing to read.

### Tested and untested

- **Tested live:** OSCPoint (slide, media and state variables, and the presentation filename variable `presentationName`), StageTimer2, and Time of Day.
- **Not verified live:** QLab, Mitti and Millumin. Their module ids and variable names come from module documentation and manifests ([docs/CompanionModule-variables.md](docs/CompanionModule-variables.md)). They are covered by unit tests against a mock Companion only.
- **Untested:** the macOS build.
- The CI workflows in this repository have not been run yet.

## Install and run from source

You need [Node.js](https://nodejs.org/) LTS (18 or newer) and npm.

```bash
git clone https://github.com/KaedeusGrenfell/presentation-dashboard.git
cd presentation-dashboard
npm install
npm start
```

The public repository is at <https://github.com/KaedeusGrenfell/presentation-dashboard>.

On a headless Linux host, run Electron under a virtual display: `xvfb-run -a npm start`.

## Build the Windows portable exe

```bash
npm run dist:win
```

The output is a single portable executable with no installer and no admin rights:

```
dist/Presentation-Dashboard-<version>-portable.exe
```

For version 0.5.5 that is `dist/Presentation-Dashboard-0.5.5-portable.exe`. The exe is unsigned, so Windows SmartScreen may warn on first run.

Build it on a Windows host. Cross-building from Linux needs Wine and is not verified.

**Windows build notes.** If the build fails while extracting `winCodeSign` with a symlink error, either:

- turn on **Developer Mode** (Settings, Privacy & security, For developers) so symlinks can be created without elevation, or
- set `CSC_IDENTITY_AUTO_DISCOVERY=false` in the build environment so electron-builder does not look for a signing identity (PowerShell: `$env:CSC_IDENTITY_AUTO_DISCOVERY = "false"`).

Neither needs a change to `package.json`.

### macOS

`npm run dist:mac` is configured (dmg and zip) but **scaffolded and untested**.

### Makefile

The Makefile wraps the npm scripts. `make` is usually not installed on Windows, where you can run the npm scripts directly.

| Target                     | Runs                       | Purpose                                                 |
| -------------------------- | -------------------------- | ------------------------------------------------------- |
| `make install`             | `npm install`              | Install dependencies                                    |
| `make start` / `make dev`  | `npm start`                | Launch the app                                          |
| `make dist` / `make build` | `npm run dist:win`         | Build the Windows portable exe                          |
| `make mac`                 | `npm run dist:mac`         | macOS build (untested)                                  |
| `make test`                | `npm test`                 | Run the tests                                           |
| `make clean`               | `rm -rf node_modules dist` | Remove dependencies and build output (POSIX shell only) |

## Usage

1. Click **Setup**.
2. Enter the Companion host as `IP:port` (the port defaults to `8000`) and click **Connect**. The status indicator turns green when the connection list loads and red if the host is unreachable. The host is saved and reconnected on the next launch.
3. Pick an enabled connection from the dropdown, optionally type a descriptor label, and click **Add Card**. Add as many as you need. You can reorder, rename and remove cards later. Each card appears in the console's **Monitored Instances** panel with an online dot and a **show on output** toggle.
4. Tick **show on output** for the cards you want on the output window. The grid scales to the number of cards: 1 fills the screen, 2 sit side by side, 3 and 4 form a 2x2 grid, and 5 or 6 form a 3x2 grid.
5. Choose **Fullscreen** or **Windowed** with the output-mode buttons, then click **Open Output**. A windowed output is resizable and its size and position are remembered. On a machine with a single display the output does not open by itself at launch; only the console appears until you click **Open Output** (it opens windowed).
6. Press **Esc** on a fullscreen output to drop back to windowed and bring the console forward.
7. Closing the console quits the app and closes the output and Help windows. Closing only the output (**Close Output** or its window's close button) or only the Help window leaves the console and the app running.

### Display selection

- The Setup panel lists the monitors you can use for the fullscreen output.
- **Single display at launch:** the output is not opened automatically, whether it was windowed or fullscreen last time. The console shows "Output is closed. Click Open Output to open it." Your saved display and windowed size and position are kept for when you open it.
- With two or more displays, the output is restored at launch. If a non-primary (external) display is connected and you have not chosen a display, the output opens fullscreen on the first non-primary display. If you last used the windowed output and its position was saved, it reopens windowed.
- An explicit display choice always overrides that default and is remembered across restarts. The remembered display is matched loosely (id, label and bounds), because Windows can change display ids after a reboot or cable change.
- With two or more displays, if the saved display cannot be matched with confidence, the app opens Setup and asks you to pick again instead of guessing.
- If the output display is unplugged while running, the output window moves to the primary display. Connecting or disconnecting a display never opens an output window that is closed.
- **Single-display safety:** with only one display, or an unresolved saved display, a fullscreen request is changed to windowed, so the output cannot cover the console.
- The console footer shows the current output display, for example `Output -> DELL U2720Q`.
- On a machine that is running a PowerPoint slideshow, use the windowed output. See [Known limitations and troubleshooting](#known-limitations-and-troubleshooting).

## What each card shows

| Card       | Rows (the first row is the large lead value)                                                                             |
| ---------- | ------------------------------------------------------------------------------------------------------------------------ |
| OSCPoint   | Time Remaining (lead), Slide (`current / total`), Media Duration, Media State, Presentation state, and the filename line |
| StageTimer | Timer (lead)                                                                                                             |
| QLab       | Time Remaining (lead), Running Cue, Cue Number, Status, Elapsed                                                          |
| Mitti      | Time Remaining (lead), Elapsed, Current Cue (the cue id)                                                                 |
| Millumin   | Time Remaining (lead, first media layer), Duration, Elapsed, Progress, Current Column                                    |

The Companion variable behind each row is listed in `src/renderer/shared/format.js`. Companion's own variable lists per module are in [docs/CompanionModule-variables.md](docs/CompanionModule-variables.md).

### Red time remaining

The lead time-remaining value turns red at **30 seconds or less**. The rule differs per module:

- **OSCPoint:** red at 30 s or less, stays red while paused, and returns to normal when media is stopped.
- **QLab:** the same rule, driven by the running cue status (`r_stat`). It stays red through a pause and clears when the cue is stopped.
- **Mitti and Millumin:** these modules expose no transport state, so the value goes red on the 30 second threshold alone and clears when the value is empty or not a number. Mitti's leading `-` on its timecode is handled.
- **StageTimer:** the lead value is a plain timer and is not coloured by this rule.

### Filename line (OSCPoint only)

OSCPoint tiles on the output window show a small line under the card label with the open presentation's filename, read from each card's own connection. It is cut with an ellipsis when long, the full text appears in the hover tooltip, and it is hidden when empty. QLab, Mitti, Millumin and StageTimer cards do not show a filename line.

## Help
The **Help** menu has a **Quick Start Guide** that opens a short help window and works offline. The Help window closes when you close the console. It also links to this repository, this README and the issue tracker (opened in your default browser), and has an **About** dialog.
## How it works

- One Electron **main process** runs the only polling loop (1 Hz) and holds a shared in-memory data store. The console and the output window are passive views that receive snapshots over IPC. Polling in the main process means there is one poller no matter how many windows are open, and browser CORS does not apply.
- The app calls two Companion endpoints, both with HTTP `GET`: `/api/connections` and `/api/variable/<label>/<name>/value`.
- Settings are saved with [electron-store](https://github.com/sindresorhus/electron-store) as `config.json` in Electron's `userData` directory (on Windows normally under `%APPDATA%`, on macOS under `~/Library/Application Support`, on Linux under `~/.config`, in a folder named after the app). The saved settings are the Companion host, the cards and their order, the output selection, the output display and the windowed bounds. If the file is unreadable, it is backed up as `config.bak` and defaults are used. On first launch of 0.5.4 (the rename from PPT Dashboard), the settings from the old folder (`PPT Dashboard`, or `ppt-dashboard` for builds that used the package name) are copied into the new settings folder, and the old folder is left in place.

## Tests

```bash
npm test      # runs: node --test test/
```

The suite runs without a display and without a real Companion. It uses a mock Companion server in `test/mock-companion.js` and covers host parsing, module descriptors and the red-time rules, the store schema and repair, window and display decisions, output tile sizing, and the single-poller invariant.

## Known limitations and troubleshooting

- **A card shows a generic fallback view.** The module id Companion reports for that connection differs from the one the app expects. Check the module id in Companion. The expected ids are the `*_MODULE_ID` constants near the top of `src/renderer/shared/format.js`.
- **The filename line is blank.** The line is hidden when the variable is empty, for example when that machine has no presentation open. If a presentation is open and it is still blank, the OSCPoint variable name may differ on your install. The app reads `presentationName` (confirmed working in testing); change `OSCPOINT_FILE_VARIABLE` in `src/renderer/shared/format.js`, or [report it](CONTRIBUTING.md#reporting-module-variable-mismatches). A wrong name fails silently.
- **To find the variables for a connection:** in Companion, open the connection's **Variables** tab. Variables appear as `$(<label>:<name>)`.
- **No authentication or TLS.** The app talks plain HTTP to Companion and sends no credentials. Use it on a trusted network. See [SECURITY.md](SECURITY.md).
- **The output window does not appear at launch.** On a single-display machine this is intended: click **Open Output**. With two displays, check that Windows is set to Extend (Win+P) so the second display is detected.
- **Unsigned exe.** SmartScreen may warn.
- **Display-dependent behaviour** (fullscreen on mixed-DPI monitors, remembered displays) depends on the operating system and has been checked on Windows only.
- **Running on the same machine as PowerPoint.** In testing, with a PowerPoint presentation open in Presentation (slideshow) mode on the dashboard machine, PowerPoint took over the second display and the output window could not be used fullscreen there. This was observed and is not fully characterised. On a machine that is running a slideshow, use the windowed output, or run the dashboard on a separate machine from the one presenting. If the output lands on the wrong screen, check PowerPoint's **Show presentation on** monitor setting.
- Up to 6 cards fit on the output grid.

## Project status and ideas

The app is pre-1.0 and under active change. Ideas that have come up, none of them committed:

- Live verification of QLab, Mitti and Millumin.
- Filename lines for other modules (the card descriptor has a generic `fileVariable` setting, currently used only by OSCPoint).
- PVP support, if the official module gains variables or a third-party variables module is adopted ([ArcFlood/Bitfocus-Companion-PVP-Variables-Module](https://github.com/ArcFlood/Bitfocus-Companion-PVP-Variables-Module)).
- A verified macOS build.

See [CHANGELOG.md](CHANGELOG.md) for release history and [docs/ROADMAP.md](docs/ROADMAP.md) for ideas and known gaps.

## Contributing, security and licence

- Contributions: [CONTRIBUTING.md](CONTRIBUTING.md). Please follow the [Code of Conduct](CODE_OF_CONDUCT.md).
- Security reports: [SECURITY.md](SECURITY.md).
- Licence: [MIT](LICENSE), copyright 2026 David Earp.

## Trademarks and affiliation

Bitfocus Companion, OSCPoint, QLab, Mitti, Millumin, StageTimer and Microsoft PowerPoint are trademarks or products of their respective owners. This project is independent and is not affiliated with, endorsed by or sponsored by any of them. Names are used only to describe compatibility.
