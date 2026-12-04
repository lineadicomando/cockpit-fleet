#!/bin/sh
# The archive of old rows, by the tick of the installed scheduler: audit
# records and a run of a month past [archive] leave the database for files
# of /var/lib/cockpit-fleet/archive, owned by the service account; listed,
# read and deleted by an administrator alone, at a terminal too.
# It DELETES the database, the runs and the projects: set IT_WIPE=yes to accept.
set -u
. "$(dirname "$0")/lib.sh"
require_root
require_wipe

ARCHIVE=/var/lib/cockpit-fleet/archive
cleanup() { systemctl start cockpit-fleet-scheduler.timer; wipe; }
trap cleanup EXIT
cleanup
systemctl stop cockpit-fleet-scheduler.timer
prepare

as_service_sql() {  # writes as the account that owns the database, never as root
    sudo -u cockpit-fleet python3 -c "import sqlite3,sys; c=sqlite3.connect('$DB'); c.execute(sys.argv[1]); c.commit()" "$1"
}
tick() {
    systemctl start cockpit-fleet-scheduler.service
    expect_eq "$1" "$(systemctl show -P Result cockpit-fleet-scheduler.service)" success
}

# --- rows of January 2020 -------------------------------------------------------
JANUARY=1579089600  # 2020-01-15 12:00 UTC
inventory=$(admin inventory.create '{"name":"old","kind":"managed","content":"all:\n  hosts:\n    a:\n"}')
iid=$(get "$inventory" 'a["data"]["id"]')
rid=$(get "$(admin inventory.parse "{\"id\":\"$iid\"}")" 'a["data"]["run_id"]')
expect_run "a run to archive ends" "$rid" 120 successful
as_service_sql "UPDATE runs SET created_at = $JANUARY, started_at = $JANUARY, finished_at = $JANUARY + 5 WHERE id = '$rid'"
for n in 1 2 3; do
    as_service_sql "INSERT INTO audit (ts, uid, user, role, command, params, outcome) VALUES ($JANUARY + $n, 0, 'old', 'admin', 'run.start', '{}', 'ok')"
done

tick "the tick ran"
expect_eq "the archive belongs to the service account alone" "$(stat -c '%U %a' "$ARCHIVE")" "cockpit-fleet 700"
expect_eq "the audit records of the month are in one file" \
    "$(zcat "$ARCHIVE/audit-2020-01.jsonl.gz" | grep -c '"user": "old"')" 3
expect_eq "and out of the database" "$(db "SELECT count(*) FROM audit WHERE ts < $JANUARY + 86400")" 0
expect_eq "the run is in a file, with its inventory by name" \
    "$(zcat "$ARCHIVE/runs-2020-01.jsonl.gz" | python3 -c 'import json,sys; r=json.loads(sys.stdin.readline()); print(r["id"], r["inventory"], r["status"])')" \
    "$rid old successful"
expect_eq "and out of the database, with its directory" \
    "$(db "SELECT count(*) FROM runs WHERE id = '$rid'") $(test -e "/var/lib/cockpit-fleet/runs/$rid" && echo there || echo gone)" "0 gone"
digest=$(sha256sum "$ARCHIVE/audit-2020-01.jsonl.gz" | cut -d' ' -f1)
expect_eq "an audit record names each file with its sha256" \
    "$(db "SELECT count(*) FROM audit WHERE command = 'archive.write' AND params LIKE '%$digest%'")" 1
tick "a tick with nothing to archive ran"
expect_eq "and changed nothing" "$(ls "$ARCHIVE" | tr '\n' ' ')" "audit-2020-01.jsonl.gz runs-2020-01.jsonl.gz "

# --- seen by an administrator alone ---------------------------------------------
listing=$(admin archive.list)
expect_eq "an administrator lists the files" \
    "$(get "$listing" '" ".join(f["path"] for f in a["data"]["files"])')" "audit-2020-01.jsonl.gz runs-2020-01.jsonl.gz"
expect_eq "an operator does not" "$(get "$(ctl itoperator archive.list)" 'a["error"]["code"]')" forbidden
expect_eq "fleet archive read copies a file as it is" \
    "$(sudo -u itadmin fleet archive read --path audit-2020-01.jsonl.gz --output - | sha256sum | cut -d' ' -f1)" "$digest"
expect_denied "nor does an operator read one" \
    sudo -u itoperator fleet archive read --path audit-2020-01.jsonl.gz --output -
expect_eq "a name outside the archive is refused" \
    "$(get "$(admin archive.delete '{"path":"../fleet.db"}')" 'a["error"]["code"]')" bad_request
expect_ok "fleet archive delete deletes a file" \
    sudo -u itadmin fleet archive delete --path runs-2020-01.jsonl.gz
expect_eq "it is gone" "$(test -e "$ARCHIVE/runs-2020-01.jsonl.gz" && echo there || echo gone)" gone
expect_eq "its deletion is in the audit trail" \
    "$(db "SELECT user FROM audit WHERE command = 'archive.delete' AND outcome = 'ok'")" itadmin

finish
