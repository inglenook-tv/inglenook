#!/usr/bin/env bash
# set-console-password.sh [ROOTFS_PARTITION]: give user "tv" on an inglenook
# TEST card a password for logging in at the TV (console only; SSH stays
# key-only). Run it yourself: it asks for the password and never prints it.
set -euo pipefail
export PATH="$PATH:/usr/sbin:/sbin"
part="${1:-/dev/sdb2}"
[[ $(lsblk -no LABEL "$part") == rootfs ]] || { echo "$part is not a Raspberry Pi OS rootfs partition" >&2; exit 1; }
[[ -z $(lsblk -no MOUNTPOINT "$part") ]] || { echo "$part is mounted; unmount it first" >&2; exit 1; }
read -rsp "New console password for tv: " p1; echo
read -rsp "Type it again: " p2; echo
[[ $p1 == "$p2" ]] || { echo "the two passwords differ" >&2; exit 1; }
[[ -n $p1 ]] || { echo "empty password" >&2; exit 1; }
hash=$(printf '%s' "$p1" | openssl passwd -6 -stdin); unset p1 p2
m=$(mktemp -d)
sudo mount "$part" "$m"
trap 'sync; sudo umount "$m"; rmdir "$m"' EXIT
sudo usermod -R "$m" -p "$hash" tv
unset hash
sudo grep -q '^tv:\$6\$' "$m/etc/shadow" && echo "done: tv has a console password now (keep it in your password manager)"
