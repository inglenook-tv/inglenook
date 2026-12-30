#!/usr/bin/env bash
# probe.sh HOST PORT: is a TCP port open? (same method as find-box.sh)
timeout 2 bash -c "exec 3<>/dev/tcp/$1/$2" 2>/dev/null && echo "$1:$2 open" || echo "$1:$2 closed/no answer"
