#!/bin/sh
# The data of the scenario host-lists: an inventory of 120 hosts that are
# never reached (addresses of TEST-NET-1), read, the keys of the first 30
# trusted (made up here) and a check of reachability on them, so that the
# lists of hosts, assets, host keys and a check's hosts are longer than a page. Starts from nothing: it deletes the database, the
# runs and the projects first.
set -eu
IT=${IT_DIR:-/it}
. "$IT/lib.sh"
require_root
USER=${BROWSER_USER:-tester}
COUNT=120
TRUSTED=30
as() { ctl "$USER" "$@"; }

echo "clearing"
wipe || true  # lib.sh is written for set -u alone
systemctl start cockpit-fleet-scheduler.service

echo "inventory"
hosts='[aula]\n'
i=1
while [ "$i" -le "$COUNT" ]; do
    hosts="${hosts}pc$(printf %03d "$i") ansible_host=192.0.2.$i\\n"
    i=$((i + 1))
done
made=$(as inventory.create "{\"name\": \"scuola\", \"kind\": \"managed\", \"format\": \"ini\", \"content\": \"$hosts\"}")
inventory_id=$(get "$made" 'a["data"]["id"]')
[ -n "$inventory_id" ] || { echo "setup: inventory failed: $made" >&2; exit 1; }
parse=$(as inventory.parse "{\"id\": \"$inventory_id\"}")
[ "$(wait_status "$(get "$parse" 'a["data"]["run_id"]')" 90)" = successful ] || { echo "setup: the inventory was not read" >&2; exit 1; }

echo "host keys"
keys=$(mktemp -d)
i=1
while [ "$i" -le "$TRUSTED" ]; do
    ssh-keygen -q -t ed25519 -N '' -C '' -f "$keys/$i"
    key=$(cut -d' ' -f2 "$keys/$i.pub")
    as hostkey.add "{\"host\": \"192.0.2.$i\", \"key_type\": \"ssh-ed25519\", \"key\": \"$key\"}" >/dev/null
    i=$((i + 1))
done
rm -rf "$keys"
[ "$(get "$(as hostkey.list)" 'len(a["data"]["keys"]) + len(a["data"]["untrusted"])')" = "$COUNT" ] ||
    { echo "setup: not $COUNT hosts among the host keys" >&2; exit 1; }
echo "check"
made=$(as check.create "{\"name\": \"raggiungibile\", \"kind\": \"reachability\", \"inventory_id\": \"$inventory_id\", \"interval\": 86400, \"max_attempts\": 1}")
[ -n "$(get "$made" 'a["data"]["id"]')" ] || { echo "setup: check failed: $made" >&2; exit 1; }
echo "ready"
