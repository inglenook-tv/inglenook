# Releasing inglenook

A version has two parts, built separately:

| Part | For | Built | Published at |
|---|---|---|---|
| Update bundle | boxes already running | on the publisher's machine, where it's signed | `https://inglenook.tv/updates/` |
| SD-card image | new boxes | by GitHub Actions | GitHub Releases |

The signing key never leaves the publisher's machine
(`~/.config/inglenook/release-key.pem`, plus an offline backup). Boxes trust
the public half in `rootfs/etc/inglenook/update-default.json`. If the key is
lost, installed boxes can't be updated until each one is pointed at a new key
in Settings; if it leaks, whoever has it can sign updates for them.

## Steps

1. Set the new version in `VERSION` and commit it.
2. **Try the image build:** Actions > image > Run workflow. It builds a
   `-dev` image and releases nothing. Write it to a card and start a Pi with it.
3. **Tag it** `v<version>` and push the tag. The workflow builds the image,
   attests that it came from this repository, and puts it in a *draft* release.
4. **Test the draft's image** on a Pi: first start, Wi-Fi country and
   password, a site, Settings > Updates.
5. **Publish the update bundle:**

   ```bash
   tools/make-release.py <version> --notes "What changed"
   ```

   Copy the four files from `dist/` to `updates/` in the website repository
   and push. Boxes see it at their next daily check, or with "Check now".
6. **Publish the draft release** on GitHub.

## Checking a download

```bash
sha256sum -c inglenook-<version>.img.xz.sha256
gh attestation verify inglenook-<version>.img.xz --repo inglenook-tv/inglenook
```

## The image

`image/build.sh` takes the official Raspberry Pi OS Lite image and uBlock
Origin (both pinned by hash in `image/base.env`), runs `image/setup.sh` inside
it, and then `image/verify.sh`, which stops the build if anything is off. To
move to a newer Raspberry Pi OS, change `base.env`.

Compared with a test box, the image has SSH off, no `sudo` for user `tv`, no
password, automatic security updates on, and no Wi-Fi country: the box asks
for it on the TV. SSH host keys and the machine ID are made on each box's first
start.

## Forks

Run `tools/make-release.py --init-key`, put your public key and your own
`https://` folder in `update-default.json`, and publish there.
