#!/usr/bin/env bash
# build.sh: build the inglenook SD-card image from Raspberry Pi OS Lite.
#
#   sudo image/build.sh <version> [output folder]
#
# Needs a 64-bit ARM Linux machine (it runs the image's own programs in a
# chroot), root, internet access and about 10 GB of free space. Normally run
# by .github/workflows/image.yml. Writes inglenook-<version>.img.xz and its
# .sha256.
set -Eeuo pipefail
# "::error::" shows on the workflow run's page, also to people who can't see logs.
trap 'rc=$?; echo "::error::image/build.sh line $LINENO failed (exit $rc): $BASH_COMMAND"' ERR
version="${1:?usage: sudo $0 <version> [output folder]}"
here="$(cd "$(dirname "$0")" && pwd)"
root="$(dirname "$here")"
out="$(mkdir -p "${2:-$root/dist}" && cd "${2:-$root/dist}" && pwd)"
[[ $version =~ ^[0-9A-Za-z][0-9A-Za-z.+_-]{0,40}$ ]] || { echo "build: bad version '$version'" >&2; exit 1; }
[[ $(id -u) == 0 ]] || { echo "build: run as root" >&2; exit 1; }
[[ $(uname -m) == aarch64 ]] || { echo "build: needs a 64-bit ARM machine" >&2; exit 1; }
# shellcheck source=image/base.env
. "$here/base.env"

work=$(mktemp -d "$out/build.XXXXXX")
mnt="$work/mnt"
loop=""
cleanup() {
  set +e
  if mountpoint -q "$mnt"; then umount -R "$mnt" || umount -R -l "$mnt"; fi
  [[ -n $loop ]] && losetup -d "$loop"
  rm -rf --one-file-system "$work"
}
trap cleanup EXIT

fetch() {   # url sha256 file
  curl -fsSL --retry 3 -o "$3" "$1"
  echo "$2  $3" | sha256sum -c - >/dev/null || { echo "build: checksum mismatch for $1" >&2; exit 1; }
}

echo "== download"
fetch "$BASE_URL" "$BASE_SHA256" "$work/base.img.xz"
fetch "$UBO_URL" "$UBO_SHA256" "$work/ublock-origin.xpi"

echo "== unpack and make room"
img="$work/inglenook.img"
xz -dc "$work/base.img.xz" > "$img"
rm "$work/base.img.xz"
# The kernel finds its root partition by the disk ID, so that must survive.
id_before=$(sfdisk --disk-id "$img")
truncate -s +3G "$img"
echo ", +" | sfdisk -q -N 2 "$img"
[[ $(sfdisk --disk-id "$img") == "$id_before" ]] || { echo "build: the disk ID changed" >&2; exit 1; }
loop=$(losetup --show -fP "$img")
udevadm settle || true
e2fsck -fp "${loop}p2" || [[ $? == 1 ]]
resize2fs "${loop}p2"

echo "== mount"
mkdir "$mnt"
mount "${loop}p2" "$mnt"
mount "${loop}p1" "$mnt/boot/firmware"
mount -t proc proc "$mnt/proc"
mount -t sysfs -o ro sysfs "$mnt/sys"
mount --bind /dev "$mnt/dev"
mount --make-private "$mnt/dev"         # or the next two would also land on the host's /dev
mount --bind /dev/pts "$mnt/dev/pts"
mount -t tmpfs tmpfs "$mnt/dev/shm"
mount -t tmpfs tmpfs "$mnt/run"
mount -t tmpfs tmpfs "$mnt/tmp"

echo "== install"
python3 "$root/tools/make-release.py" --dev "$version" --out "$mnt/tmp/release"
install -m 644 "$work/ublock-origin.xpi" "$mnt/tmp/ublock-origin.xpi"
install -m 755 "$here/setup.sh" "$here/verify.sh" "$mnt/tmp/"
mv "$mnt/etc/resolv.conf" "$work/resolv.conf"
cp -L /etc/resolv.conf "$mnt/etc/resolv.conf"
in_image() { env -i PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin HOME=/root LC_ALL=C.UTF-8 chroot "$mnt" "$@"; }
in_image /tmp/setup.sh "$version"
rm -f "$mnt/etc/resolv.conf"
mv "$work/resolv.conf" "$mnt/etc/resolv.conf"

echo "== verify"
in_image /tmp/verify.sh "$version" "$UBO_SHA256"

echo "== pack"
fstrim "$mnt" || true           # free space becomes zeros and packs to nothing
umount -R "$mnt"
e2fsck -fp "${loop}p2" || [[ $? == 1 ]]
losetup -d "$loop"; loop=""
name="inglenook-$version.img"
xz -T0 -6 -c "$img" > "$out/$name.xz"
(cd "$out" && sha256sum "$name.xz" > "$name.xz.sha256")
ls -lh "$out/$name.xz"
