# Roadmap

Ideas and known gaps, roughly in the order they are likely to be tackled.
Nothing here is a promise. See [CHANGELOG.md](../CHANGELOG.md) for what has shipped.

## Needs testing on real equipment

- QLab, Mitti and Millumin cards. Their module ids and variable names come from
  module documentation and manifests, not from a live install. Reports of
  mismatches are welcome (see [CONTRIBUTING.md](../CONTRIBUTING.md)). The
  variable lists used are in [CompanionModule-variables.md](CompanionModule-variables.md).
- The macOS Intel build has been tested. The Apple Silicon build has not yet
  been run on real hardware.
- The CI workflows (including the Windows build job) have not been run yet.

## Possible features

- Playback support for PVP (Renewed Vision). The official Companion module
  exposes no variables, so this depends on a third-party variables module.
- A filename line for modules other than OSCPoint, possibly with an on/off
  setting.
- Keep card titles aligned across tiles when only some tiles have a filename line.
- An option to stop a saved windowed Output reopening at launch on a machine
  with two or more displays.

## Maintenance

- Upgrade electron-builder (and Electron) to clear deprecation warnings from the
  build tooling. This is a breaking change and needs a Windows build test.
- Code signing for the Windows exe, so SmartScreen does not warn on first run.
