#!/bin/sh
# The data of the scenario system-integrity: a database damaged in an index
# only the assistant reads (its consents), found by a full check, so that the
# rest of the interface still reads it. Starts from nothing: it deletes the
# database, the runs and the projects first.
set -eu
IT=${IT_DIR:-/it}
. "$IT/lib.sh"
require_root
USER=${BROWSER_USER:-tester}

echo "clearing"
wipe || true  # lib.sh is written for set -u alone
systemctl start cockpit-fleet-scheduler.service

echo "a channel, for rules"
ctl "$USER" channel.create '{"name": "ops", "kind": "webhook", "settings": {"url": "https://hooks.example.org/x"}}' >/dev/null

echo "damaging"
sudo -u cockpit-fleet python3 - "$DB" <<'PY'
import sqlite3, sys
conn = sqlite3.connect(sys.argv[1])
conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
page = conn.execute("SELECT rootpage FROM sqlite_master WHERE name = 'chat_consents_session'").fetchone()[0]
size = conn.execute("PRAGMA page_size").fetchone()[0]
conn.close()
with open(sys.argv[1], "r+b") as file:
    file.seek((page - 1) * size)
    file.write(bytes(size))
PY
[ "$(get "$(ctl "$USER" system.integrity)" 'a["data"]["sound"]')" = False ] ||
    { echo "setup: the database was not found damaged" >&2; exit 1; }
[ "$(get "$(ctl "$USER" overview.get)" 'a["data"]["controller"]["damaged"]')" = 1 ] ||
    { echo "setup: the overview does not say so" >&2; exit 1; }
echo "ready"
