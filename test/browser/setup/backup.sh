#!/bin/sh
# The data of the scenario system-backup: an inventory, the backup the first
# tick makes and a second one asked for. Starts from nothing: it deletes the
# database, the runs, the projects and the backups first.
set -eu
IT=${IT_DIR:-/it}
. "$IT/lib.sh"
require_root
USER=${BROWSER_USER:-tester}

echo "clearing"
wipe || true  # lib.sh is written for set -u alone
ctl "$USER" inventory.create '{"name": "room", "kind": "managed", "content": "all:\n  hosts:\n    pc-01:\n"}' >/dev/null

echo "backups"
systemctl start cockpit-fleet-scheduler.service
sleep 1  # a name to the second
[ "$(get "$(ctl "$USER" backup.now)" 'a["data"]["ok"]')" = True ] ||
    { echo "setup: no backup was made" >&2; exit 1; }
echo "ready: $(ls /var/backups/cockpit-fleet | tr '\n' ' ')"
