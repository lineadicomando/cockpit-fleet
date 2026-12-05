#!/bin/sh
# Backups the controller makes of itself: the installed tick writes one into
# /var/backups/cockpit-fleet (its unit may write there alone), owned by the
# service account; laid out for 'tar -C / -xzf', a sound database in it, the
# configuration without its secrets; made, listed and read by an
# administrator alone, at a terminal too.
# It DELETES the database, the runs, the projects and the backups: set
# IT_WIPE=yes to accept.
set -u
. "$(dirname "$0")/lib.sh"
require_root
require_wipe

BACKUPS=/var/backups/cockpit-fleet
cleanup() { systemctl start cockpit-fleet-scheduler.timer; wipe; }
trap cleanup EXIT
cleanup
systemctl stop cockpit-fleet-scheduler.timer
prepare
admin inventory.create '{"name":"lab","kind":"managed","content":"all:\n  hosts:\n    a:\n"}' >/dev/null

# --- the tick -------------------------------------------------------------------
expect_eq "the package made the directory for the service account alone" \
    "$(stat -c '%U %a' "$BACKUPS")" "cockpit-fleet 700"
systemctl start cockpit-fleet-scheduler.service
expect_eq "the tick ran" "$(systemctl show -P Result cockpit-fleet-scheduler.service)" success
name=$(ls "$BACKUPS" | head -n 1)
expect_eq "it made the first backup at once" "$(ls "$BACKUPS" | grep -c '^cockpit-fleet-.*\.tar\.gz$')" 1
expect_eq "owned by the service account" "$(stat -c '%U %a' "$BACKUPS/$name")" "cockpit-fleet 600"
members=$(tar -tzf "$BACKUPS/$name")
expect_eq "with the database where a restore puts it" \
    "$(printf '%s\n' "$members" | grep -cx 'var/lib/cockpit-fleet/fleet.db')" 1
expect_eq "and the configuration" "$(printf '%s\n' "$members" | grep -cx 'etc/cockpit-fleet/config.toml')" 1
expect_eq "but not its secrets" "$(printf '%s\n' "$members" | grep -c '^etc/cockpit-fleet/secrets')" 0
tmp=$(mktemp -d)
tar -C "$tmp" -xzf "$BACKUPS/$name" var/lib/cockpit-fleet/fleet.db
expect_eq "the database in it is sound and holds what was made" \
    "$(python3 -c 'import sqlite3,sys; c=sqlite3.connect(sys.argv[1]); print(c.execute("PRAGMA integrity_check").fetchone()[0], c.execute("SELECT name FROM inventories").fetchone()[0])' "$tmp/var/lib/cockpit-fleet/fleet.db")" \
    "ok lab"
rm -rf "$tmp"
systemctl start cockpit-fleet-scheduler.service
expect_eq "a second tick makes none" "$(ls "$BACKUPS" | wc -l)" 1

# --- by an administrator ----------------------------------------------------------
sleep 1  # a name to the second
made=$(admin backup.now)
expect_eq "an administrator makes one now" "$(get "$made" 'a["data"]["ok"]')" True
expect_eq "listed with the other" "$(get "$(admin backup.list)" 'len(a["data"]["files"])')" 2
expect_eq "an operator may not" "$(get "$(ctl itoperator backup.now)" 'a["error"]["code"]')" forbidden
expect_eq "fleet backup read copies one as it is" \
    "$(sudo -u itadmin fleet backup read --path "$name" --output - | sha256sum | cut -d' ' -f1)" \
    "$(sha256sum "$BACKUPS/$name" | cut -d' ' -f1)"
expect_denied "nor does an operator read one" sudo -u itoperator fleet backup read --path "$name" --output -

finish
