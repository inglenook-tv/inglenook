#!/usr/bin/env bash
# deploy-box.sh: install this checkout on an inglenook box over SSH (test/support
# boxes flashed with an SSH key for user tv), through the same path real
# updates take: an unsigned development build goes to
# /opt/inglenook/versions/<version>, `inglenook-update install-local` switches to it,
# rebuilds the browser profile when the extension or Firefox config changed,
# and waits for the home screen to report it loaded (else it goes back to
# the previous version).
#
#   tools/deploy-box.sh <ip-or-name> [~/.ssh/inglenook]
#
set -euo pipefail
host="${1:?usage: $0 <ip-or-name> [ssh-key]}"
key="${2:-$HOME/.ssh/inglenook}"
[[ $key == --no-profile ]] && key="$HOME/.ssh/inglenook"   # old flag, now automatic
root="$(cd "$(dirname "$0")/.." && pwd)"

stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
top=$(python3 "$root/tools/make-release.py" --dev --out "$stage")
version=$(cat "$top/VERSION")
echo "deploy-box: $version -> $host"

ssh_opts=(-i "$key" -o IdentitiesOnly=yes -o BatchMode=yes -o ConnectTimeout=10)
tar -C "$stage" -czf - "$(basename "$top")" | ssh "${ssh_opts[@]}" "tv@$host" \
  'rm -rf /tmp/inglenook-deploy && mkdir /tmp/inglenook-deploy && tar -C /tmp/inglenook-deploy -xzf -'

ssh "${ssh_opts[@]}" "tv@$host" "sudo -n sh -s" <<'REMOTE'
set -eu
S=$(ls -d /tmp/inglenook-deploy/inglenook-*)

# ---- Prerequisites -----------------------------------------------------------
mkdir -p /opt/inglenook/firefox
[ -f /opt/inglenook/firefox/ublock-origin.xpi ] || { echo "uBlock Origin xpi missing in /opt/inglenook/firefox" >&2; exit 1; }
install -d -o tv -g tv /var/lib/inglenook

# ---- Install through the updater ---------------------------------------------
# Bootstrap: a box without inglenook-update gets this build's copy first.
install -m 755 "$S/rootfs/usr/local/bin/inglenook-update" /usr/local/bin/inglenook-update
/usr/local/bin/inglenook-update install-local "$S" || { echo "  install failed (see above)"; rm -rf /tmp/inglenook-deploy; exit 1; }
rm -rf /tmp/inglenook-deploy
echo "  running: $(readlink /opt/inglenook/current)"
REMOTE
echo "deploy-box: done"
