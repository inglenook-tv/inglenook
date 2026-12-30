# inglenook

**inglenook** (lowercase) is a TV box: a Raspberry Pi 4 that boots straight into
a home screen of website cards, driven by the TV remote over HDMI-CEC.
Every site visit starts with a fresh, empty browser session.
Raspberry Pi OS Lite, Firefox + uBlock Origin in a sway kiosk, our own
extension for remote navigation, a small local agent for the Settings menu.
It needs no server or account of any kind.

- Design, decisions and findings: [docs/design-notes.md](docs/design-notes.md).
- Install on a test box: `tools/deploy-box.sh <ip> [~/.ssh/inglenook]`.
- Publish an update: `tools/make-release.py <version> --notes "..."`,
  then upload `dist/` to the update source (see [docs/design-notes.md](docs/design-notes.md), "Updates").
  Boxes pick the source in Settings > Updates, so forks can publish their
  own releases.
- Project website: [inglenook.tv](https://inglenook.tv), source in [website/](website/) (static, no build step).

**Licence:** MIT ([LICENSE](LICENSE)). The site logos and the software
installed on a box keep their own terms; see
[THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
