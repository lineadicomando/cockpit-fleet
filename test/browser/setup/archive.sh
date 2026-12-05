#!/bin/sh
# The data of the scenario system-archive: audit records of two months of
# 2020 and a run of one of them, archived by a tick of the scheduler into
# three files of /var/lib/cockpit-fleet/archive. Starts from nothing: it
# deletes the database, the runs and the projects first.
set -eu
IT=${IT_DIR:-/it}
. "$IT/lib.sh"
require_root
USER=${BROWSER_USER:-tester}

as_service_sql() {  # writes as the account that owns the database, never as root
    sudo -u cockpit-fleet python3 -c "import sqlite3,sys; c=sqlite3.connect('$DB'); c.execute(sys.argv[1]); c.commit()" "$1"
}

echo "clearing"
wipe || true  # lib.sh is written for set -u alone

echo "a run of January 2020"
JANUARY=1579089600   # 2020-01-15 12:00 UTC
FEBRUARY=1581768000  # 2020-02-15 12:00 UTC
answer=$(ctl "$USER" inventory.create '{"name": "vecchio", "kind": "managed", "content": "all:\n  hosts:\n    a:\n"}')
iid=$(get "$answer" 'a["data"]["id"]') || true
[ -n "$iid" ] || { echo "setup: the inventory was not made: $answer" >&2; exit 1; }
rid=$(get "$(ctl "$USER" inventory.parse "{\"id\": \"$iid\"}")" 'a["data"]["run_id"]')
[ "$(wait_status "$rid" 120)" = successful ] || { echo "setup: the run $rid did not end well" >&2; exit 1; }
as_service_sql "UPDATE runs SET created_at = $JANUARY, started_at = $JANUARY, finished_at = $JANUARY + 5 WHERE id = '$rid'"

echo "audit records of January and February 2020"
for ts in $JANUARY $((JANUARY + 60)) $FEBRUARY; do
    as_service_sql "INSERT INTO audit (ts, uid, user, role, command, params, outcome) VALUES ($ts, 0, 'vecchio', 'admin', 'run.start', '{}', 'ok')"
done

echo "ticks"
# One month per table at a tick: two of them for the two months of the audit.
for _ in 1 2; do
    systemctl start cockpit-fleet-scheduler.service
done
files=$(ls /var/lib/cockpit-fleet/archive | tr '\n' ' ')
[ "$files" = "audit-2020-01.jsonl.gz audit-2020-02.jsonl.gz runs-2020-01.jsonl.gz " ] ||
    { echo "setup: the archive holds '$files'" >&2; exit 1; }
echo "ready: $files"
