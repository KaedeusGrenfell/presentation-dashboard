# Contributing

Thanks for your interest in Presentation Dashboard. By taking part you agree to follow
the [Code of Conduct](CODE_OF_CONDUCT.md). Contributions are accepted under the
project's [MIT licence](LICENSE).

## Setup

You need Node.js LTS (18 or newer) and npm.

```bash
npm install
npm start      # launch the Electron app
npm test       # run the test suite (node --test test/)
```

On a headless Linux host, wrap Electron in a virtual display:
`xvfb-run -a npm start`. The tests do not need a display.

## Project layout

- `src/main/`: main process (Companion HTTP client, single poller, store, windows, IPC).
- `src/preload/`: preload scripts for the two windows.
- `src/renderer/`: the console (`dashboard/`) and output (`output/`) windows, plus `shared/format.js`, which holds the per-module variable descriptors.
- `test/`: `node --test` suite and a mock Companion server.
- `src/renderer/help/`: the offline Quick Start page behind Help. Keep it in sync with the README's Usage and troubleshooting sections.
- `docs/`: reference notes, including [Companion module variables](docs/CompanionModule-variables.md).

## Branches and commits

- Work on a topic branch off `main`, named like `feature/<topic>` or `fix/<topic>`.
- Commit messages are short and use conventional prefixes, as in the existing
  history: `feat:`, `fix:`, `docs:`, `chore:`, `build:`, `refactor:`.
  Example: `fix: limit v0.5.2 filename line to OSCPoint only`.
- Keep commits focused. Do not change `version`, dependency pins or the
  `build` section of `package.json` unless the change is about that.
- Add a line to the `Unreleased` section of [CHANGELOG.md](CHANGELOG.md) for user-visible changes.

## Tests

Run `npm test` before opening a pull request. Please add or update tests for
behaviour changes. Display-dependent behaviour (real fullscreen, multi-monitor
geometry) is not covered by the headless suite; say in the pull request how you
checked it.

## Reporting module-variable mismatches

The app reads Companion variables by name, and the names differ per Companion
module. If a card shows the generic fallback view, or a row or the filename line
is blank, the module id or a variable name probably differs from what the app
expects.

1. In Companion, open the connection's **Variables** tab and note the module id
   and the exact variable names (shown as `$(<label>:<name>)`).
2. Open an issue with the module name and version, Companion version, the
   variable names you see, and which card or row is wrong.
3. If you want to fix it yourself: module ids (`*_MODULE_ID`), the OSCPoint
   filename variable (`OSCPOINT_FILE_VARIABLE`) and the row descriptors live
   near the top of `src/renderer/shared/format.js`.

## What needs live-Companion verification

Only OSCPoint (Zinc:OSCPoint) and the StageTimer2 module have been exercised
against a live Companion. These have **not** been verified live, and reports
from people who run them are especially welcome:

- QLab (`figure53-qlab-advance`), Mitti (`imimot-mitti`) and Millumin
  (`anomes-millumin`): module ids and variable names came from module docs and
  manifests.
- The Apple Silicon (arm64) macOS build (`npm run dist:mac`). The Intel build
  has been tested; the arm64 build has not yet been run on real hardware.

Unit tests use a mock Companion, so a passing `npm test` does not confirm any of
the above.
