#!/usr/bin/env bash
# setup.sh: turn Raspberry Pi OS Lite into inglenook. Runs inside the image
# (chroot), started by build.sh; nothing here is for a running box.
set -euo pipefail
version="$1"
export DEBIAN_FRONTEND=noninteractive

# Packages must not start their services in the build machine.
printf '#!/bin/sh\nexit 101\n' > /usr/sbin/policy-rc.d
chmod 755 /usr/sbin/policy-rc.d
# The OS builds a start-up disk holding only the drivers of the machine it runs
# on (MODULES=dep). Here that's the build machine, and the Pi wouldn't start:
# include all of them while building, and put the setting back at the end.
initramfs=/etc/initramfs-tools/initramfs.conf
modules=$(grep '^MODULES=' "$initramfs" || true)
[ -z "$modules" ] || sed -i 's/^MODULES=.*/MODULES=most/' "$initramfs"

echo "-- packages"
apt-get update -q
apt-get full-upgrade -y -q
apt-get install -y -q --no-install-recommends sway
apt-get install -y -q firefox v4l-utils ir-keytable fonts-urw-base35 unattended-upgrades \
  pipewire-pulse wireplumber polkitd openssl

echo "-- user tv (no password, no sudo)"
# The stock image has user "pi" and a first-start wizard that renames it.
systemctl disable userconfig.service
systemctl enable getty@tty1.service
rm -f /etc/ssh/sshd_config.d/rename_user.conf /etc/sudoers.d/010_pi-nopasswd
userdel -r pi 2>/dev/null || ! id pi 2>/dev/null
adduser --disabled-password --gecos inglenook --uid 1000 tv
for g in users adm audio video render input netdev plugdev; do adduser --quiet tv "$g"; done

echo "-- system settings"
systemctl disable ssh.service
# "Nothing on the box listens on your network."
systemctl disable avahi-daemon.service avahi-daemon.socket
echo inglenook > /etc/hostname
sed -i 's/^127\.0\.1\.1.*/127.0.1.1\tinglenook/' /etc/hosts
ln -sf /usr/share/zoneinfo/Etc/UTC /etc/localtime
echo Etc/UTC > /etc/timezone
# cloud-init stays for test boxes (cloud-init/user-data.template on the boot
# partition); without such a file it must not add users or change the name.
printf '# inglenook\nusers: []\npreserve_hostname: true\n' > /etc/cloud/cloud.cfg.d/99-inglenook.cfg

echo "-- inglenook $version"
install -d /opt/inglenook/firefox
install -m 644 /tmp/ublock-origin.xpi /opt/inglenook/firefox/ublock-origin.xpi
install -d -o tv -g tv /var/lib/inglenook
src="/tmp/release/inglenook-$version"
install -m 755 "$src/rootfs/usr/local/bin/inglenook-update" /usr/local/bin/inglenook-update
/usr/local/bin/inglenook-update install-local --image "$src"

echo "-- clean up"
apt-get autoremove -y -q --purge
apt-get clean
rm -rf /var/lib/apt/lists/* /var/lib/cloud/* /root/.cache /home/tv/.cache
[ -z "$modules" ] || sed -i "s/^MODULES=.*/$modules/" "$initramfs"
rm -f /usr/sbin/policy-rc.d
# Every box makes its own SSH host keys and machine ID on its first start.
rm -f /etc/ssh/ssh_host_*_key* /var/lib/dbus/machine-id /var/lib/systemd/random-seed
echo uninitialized > /etc/machine-id
# Logs, including apt's history: Settings > Updates would offer to undo it.
find /var/log -type f -exec truncate -s 0 {} +
