# inglenook

**inglenook** (lowercase) is a TV box: a Raspberry Pi 4 that boots straight into
a home screen of website cards, driven by the TV remote over HDMI-CEC.
Every site visit starts with a fresh, empty browser session.
Raspberry Pi OS Lite, Firefox + uBlock Origin in a sway kiosk, our own
extension for remote navigation, a small local agent for the Settings menu.
It needs no server or account of any kind.

- Design, decisions and findings: [docs/design-notes.md](docs/design-notes.md).
- Install: see below. The SD-card image is built from [image/](image/).
- Publish an update or an image: [docs/releasing.md](docs/releasing.md).
  Boxes pick their update source in Settings > Updates, so forks can publish
  their own releases.
- Project website: [inglenook.tv](https://inglenook.tv), source in [website/](website/) (static, no build step).

## Install

You need a Raspberry Pi 4 with 2 GB of memory or more, a microSD card (16 GB or
more) and a TV with HDMI-CEC. The image also has what a Raspberry Pi 5 needs to
start, but hasn't been tested on one yet.

1. Download the `.img.xz` file from the
   [latest release](https://github.com/inglenook-tv/inglenook/releases/latest).
2. Write it to the card with
   [Raspberry Pi Imager](https://www.raspberrypi.com/software/) (*Use custom*),
   without customisation. This erases the card.
3. Put the card in the Pi, connect the TV to the HDMI port next to the power
   socket, and plug it in. Choose your country and Wi-Fi on the TV.

New versions appear in Settings > Updates. [docs/releasing.md](docs/releasing.md)
shows how to check a download.

## Set up a development box

The image has no SSH. To install changes from a clone of this repository, set
up a box by hand. You need a computer with SSH, a key pair and some comfort
with Linux.

1. **Write the card.** Use [Raspberry Pi Imager](https://www.raspberrypi.com/software/)
   to write *Raspberry Pi OS Lite (64-bit)*, Debian 13 "Trixie", without
   customisation.
2. **Set up the first start.** On the card's boot partition, replace
   `user-data` with [cloud-init/user-data.template](cloud-init/user-data.template),
   with your own values for `@HOSTNAME@` and `@SSH_KEY@` (your **public** key). This
   creates user `tv`, who can log in only with that key and has
   passwordless `sudo`: fine for a box you're testing, more access than a
   living-room box should have.
3. **Start the Pi on a network cable** and find its address in your router.
4. **Install the packages and uBlock Origin**, on the box (`ssh tv@<address>`):

   ```bash
   sudo systemctl disable --now userconfig.service
   sudo apt update
   sudo apt install --no-install-recommends sway
   sudo apt install firefox v4l-utils ir-keytable fonts-urw-base35 pipewire-pulse wireplumber
   sudo mkdir -p /opt/inglenook/firefox
   ```

   Then take `UBO_URL` and `UBO_SHA256` from [image/base.env](image/base.env),
   download that file, check it with `sha256sum`, and save it as
   `/opt/inglenook/firefox/ublock-origin.xpi`.
5. **Install inglenook**, from a clone of this repository on your computer:

   ```bash
   tools/deploy-box.sh <address> ~/.ssh/<your-key>
   ```

   It takes about 2 minutes, then the home screen appears on the TV. Run it
   again to install later changes.

**Licence:** MIT ([LICENSE](LICENSE)). The site logos and the software
installed on a box keep their own terms; see
[THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
