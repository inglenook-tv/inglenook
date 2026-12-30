#!/usr/bin/env bash
# verify.sh: check the finished image from the inside (chroot, run by
# build.sh). Any failed check stops the build.
set -uo pipefail
version="$1" ubo_sha256="$2" bad=0
check() {   # description, command...
  if "${@:2}" >/dev/null 2>&1; then echo "ok    $1"; else echo "FAIL  $1"; echo "::error::image check failed: $1"; bad=1; fi
}
not() { ! "$@"; }
enabled() { [ "$(systemctl is-enabled "$1" 2>/dev/null)" = enabled ]; }
none() { ! compgen -G "$1"; }

check "inglenook $version is current" test "$(readlink /opt/inglenook/current)" = "versions/$version"
for u in inglenook-agent.service inglenook-cec.service inglenook-kiosk.service inglenook-update-check.timer; do
  check "$u starts at boot" enabled "$u"
done
check "browser profile has uBlock Origin" test -f /var/lib/inglenook/profile-template/extensions/uBlock0@raymondhill.net.xpi
check "uBlock Origin is the pinned one" sh -c "echo '$ubo_sha256  /opt/inglenook/firefox/ublock-origin.xpi' | sha256sum -c"
check "update source and publisher key are set" python3 -c '
import json; c = json.load(open("/etc/inglenook/update-default.json"))
assert c["source"].startswith("https://") and "BEGIN PUBLIC KEY" in c["publisherKey"]'
check "automatic security updates are on" sh -c 'apt-config dump APT::Periodic::Unattended-Upgrade | grep -q "\"1\""'
for p in firefox sway swaymsg cec-ctl ir-keytable nmcli raspi-config wireplumber pipewire-pulse openssl; do
  check "$p is installed" command -v "$p"
done

check "the TV remote uses inglenook's key map" sh -c \
  '[ "$(awk "!/^[[:space:]]*#/ && \$2 == \"rc-cec\" { print \$3; exit }" /etc/rc_maps.cfg)" = /etc/rc_keymaps/inglenook-cec.toml ]'
check "SSH is off" not enabled ssh.service
check "SSH doesn't start on demand" not enabled ssh.socket
check "no SSH host keys" none '/etc/ssh/ssh_host_*_key*'
check "no SSH login keys" sh -c '! find /root /home -name authorized_keys | grep -q .'
check "tv has no password" sh -c 'passwd -S tv | grep -q "^tv L"'
check "tv isn't in sudo" sh -c '! id -nG tv | grep -qw sudo'
check "tv has no sudo rule" sh -c '! grep -rqE "^(tv|pi)[[:space:]]" /etc/sudoers /etc/sudoers.d'
check "the stock user is gone" not id pi
check "the first-start wizard is off" not enabled userconfig.service
check "mDNS is off" not enabled avahi-daemon.service

for f in kernel8.img initramfs8 kernel_2712.img initramfs_2712; do     # Pi 4, Pi 5
  check "start-up file $f" test -s "/boot/firmware/$f"
done
check "no saved networks" none '/etc/NetworkManager/system-connections/*'
check "Wi-Fi waits for a country" grep -q WirelessEnabled=false /var/lib/NetworkManager/NetworkManager.state
check "no country is preset" not grep -q ieee80211_regdom /boot/firmware/cmdline.txt
check "the card grows on first start" grep -qw resize /boot/firmware/cmdline.txt
check "machine ID is made on first start" grep -qx uninitialized /etc/machine-id
check "build leftovers are gone" test ! -e /usr/sbin/policy-rc.d

# The agent answers with the home screen and the country list.
runuser -u tv -- python3 /opt/inglenook/current/agent/inglenook-agent.py --root /opt/inglenook/current/site --port 8080 &
agent=$!
sleep 2
check "the agent serves the home screen" curl -fsS http://127.0.0.1:8080/sites.json
check "the agent lists Wi-Fi countries" sh -c 'curl -fsS -H "X-Inglenook: 1" http://127.0.0.1:8080/api/wifi/countries | grep -q "\"NL\""'
# Wait until it's really gone: it holds the image open, and build.sh unmounts
# the image next.
kill "$agent"
wait "$agent"
exit "$bad"
