#!/bin/sh
# The integrity of the database: the installed tick's quick check, its outcome
# in a file of the service account; a full check by an administrator alone,
# at a terminal too; a damaged database found, written to the journal as
# critical and shown in the system's health. A VACUUM an administrator asks
# for, at a terminal too.
# It DELETES the database, the runs and the projects: set IT_WIPE=yes to accept.
set -u
. "$(dirname "$0")/lib.sh"
require_root
require_wipe

OUTCOME=/var/lib/cockpit-fleet/integrity.json
cleanup() { systemctl start cockpit-fleet-scheduler.timer; wipe; }
trap cleanup EXIT
cleanup
systemctl stop cockpit-fleet-scheduler.timer
prepare

# --- the tick ------------------------------------------------------------------
systemctl start cockpit-fleet-scheduler.service
expect_eq "the tick ran" "$(systemctl show -P Result cockpit-fleet-scheduler.service)" success
expect_eq "its outcome belongs to the service account" "$(stat -c '%U' "$OUTCOME")" cockpit-fleet
expect_eq "a quick check found the database sound" \
    "$(python3 -c 'import json,sys; o=json.load(open(sys.argv[1])); print(o["mode"], o["sound"])' "$OUTCOME")" "quick True"
expect_eq "the system's health shows it" \
    "$(get "$(admin system.health)" 'a["data"]["database"]["integrity"]["sound"]')" True

# --- asked for ----------------------------------------------------------------
expect_eq "an administrator asks for a full check" \
    "$(get "$(admin system.integrity)" 'a["data"]["mode"]')" full
expect_eq "an operator may not" "$(get "$(ctl itoperator system.integrity)" 'a["error"]["code"]')" forbidden
expect_ok "fleet system integrity at a terminal" sudo -u itadmin fleet system integrity

# --- compacted ----------------------------------------------------------------
for n in $(seq 1 200); do
    sudo -u cockpit-fleet python3 -c "import sqlite3,sys; c=sqlite3.connect(sys.argv[1]); c.execute(\"INSERT INTO audit (ts, uid, user, role, command, params, outcome) VALUES (0, 0, 'filler', 'admin', 'run.start', ?, 'ok')\", ('p' * 50000,)); c.commit()" "$DB"
done
sudo -u cockpit-fleet python3 -c "import sqlite3,sys; c=sqlite3.connect(sys.argv[1]); c.execute(\"DELETE FROM audit WHERE user = 'filler'\"); c.commit()" "$DB"
compacted=$(admin system.vacuum)
expect_eq "an administrator compacts the database, which gives back what was deleted" \
    "$(get "$compacted" 'a["data"]["after"] < a["data"]["before"]')" True
expect_eq "an operator may not" "$(get "$(ctl itoperator system.vacuum)" 'a["error"]["code"]')" forbidden
expect_ok "fleet system vacuum at a terminal" sudo -u itadmin fleet system vacuum
expect_eq "nothing of its copy is left beside the database" \
    "$(ls -A /var/lib/cockpit-fleet | grep -c '^etilqs')" 0

# --- damaged ------------------------------------------------------------------
# Zeros over the first page of an index nothing here writes, as the service
# account: the audit record of a command would fail on its own damaged index.
sudo -u cockpit-fleet python3 - "$DB" <<'EOF'
import sqlite3, sys
conn = sqlite3.connect(sys.argv[1])
conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
page = conn.execute("SELECT rootpage FROM sqlite_master WHERE name = 'state_changes_ts'").fetchone()[0]
size = conn.execute("PRAGMA page_size").fetchone()[0]
conn.close()
with open(sys.argv[1], "r+b") as file:
    file.seek((page - 1) * size)
    file.write(bytes(size))
EOF
since=$(date '+%Y-%m-%d %H:%M:%S')
expect_eq "a full check finds the database damaged" \
    "$(get "$(admin system.integrity)" 'a["data"]["sound"]')" False
expect_eq "written to the journal as critical" \
    "$(journalctl --since "$since" -p crit -o cat | grep -c 'integrity: the database is damage[d]')" 1
expect_eq "the health shows what SQLite found" \
    "$(get "$(admin system.health)" 'len(a["data"]["database"]["integrity"]["errors"]) > 0')" True

finish
