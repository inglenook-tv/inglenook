#!/usr/bin/env bash
# find-box.sh: find inglenook boxes on a /24 network: hosts with SSH open
# that accept the inglenook key; prints IP, hostname and OS.
#
#   tools/find-box.sh [192.168.1] [~/.ssh/inglenook]
net="${1:-192.168.1}"
key="${2:-$HOME/.ssh/inglenook}"

tmp=$(mktemp)
for i in $(seq 1 254); do
  ( timeout 2 bash -c "exec 3<>/dev/tcp/$net.$i/22" 2>/dev/null && echo "$net.$i" >> "$tmp" ) &
done
wait
mapfile -t open < <(sort -t. -k4 -n "$tmp"); rm -f "$tmp"
echo "SSH open on: ${open[*]:-none}"

for ip in "${open[@]}"; do
  for user in tv root; do
    out=$(timeout 8 ssh -i "$key" -o BatchMode=yes -o IdentitiesOnly=yes -o ConnectTimeout=5 \
          -o StrictHostKeyChecking=accept-new -o UserKnownHostsFile="$HOME/.ssh/known_hosts.inglenook" \
          "$user@$ip" 'echo "$(hostname) | $(. /etc/os-release; echo $PRETTY_NAME)"' 2>/dev/null) \
      && { echo "FOUND $ip ($user): $out"; break; }
  done
done
