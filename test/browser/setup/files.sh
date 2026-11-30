#!/bin/sh
# The data of the scenario files-elsewhere: an inventory "aula" written in
# Fleet, a hosts file of a few lines. Starts from nothing: it deletes the
# database, the runs and the projects first.
set -eu
IT=${IT_DIR:-/it}
. "$IT/lib.sh"
require_root
USER=${BROWSER_USER:-tester}

echo "clearing"
wipe || true  # lib.sh is written for set -u alone

echo "inventory"
hosts="all:\\n  hosts:\\n    pc-01:\\n      ansible_host: 192.0.2.1\\n    pc-02:\\n      ansible_host: 192.0.2.2\\n"
answer=$(ctl "$USER" inventory.create "{\"name\": \"aula\", \"kind\": \"managed\", \"format\": \"yaml\", \"content\": \"$hosts\"}")
[ -n "$(get "$answer" 'a["data"]["id"]')" ] || { echo "setup: the inventory was not made: $answer" >&2; exit 1; }
