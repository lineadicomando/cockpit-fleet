#!/bin/sh
# The data of the scenario files-elsewhere: an inventory "aula" written in
# Fleet, a hosts file of a few lines; a second one, "bozza", whose hosts file
# an agent changed in a draft, through fleet-mcp (turned on). Starts from nothing: it deletes the
# database, the runs and the projects first.
set -eu
IT=${IT_DIR:-/it}
. "$IT/lib.sh"
require_root
USER=${BROWSER_USER:-tester}

echo "clearing"
wipe || true  # lib.sh is written for set -u alone

inventory() {  # inventory NAME: its id
    answer=$(ctl "$USER" inventory.create "{\"name\": \"$1\", \"kind\": \"managed\", \"format\": \"yaml\", \"content\": \"$hosts\"}")
    id=$(get "$answer" 'a["data"]["id"]') || true
    [ -n "$id" ] || { echo "setup: the inventory was not made: $answer" >&2; exit 1; }
    echo "$id"
}

echo "inventories"
hosts="all:\\n  hosts:\\n    pc-01:\\n      ansible_host: 192.0.2.1\\n    pc-02:\\n      ansible_host: 192.0.2.2\\n"
inventory aula > /dev/null
drafted=$(inventory bozza)

echo "draft"
grep -q '^profiles = ' "$CONFIG" || sed -i -e '/^\[mcp\]/,/^\[chat\]/s/^#enabled = false$/enabled = true/' \
    -e 's/^\[chat\]$/&\nprofiles = ["administrator"]/' "$CONFIG"
sha=$(get "$(ctl "$USER" file.read "{\"id\": \"$drafted\", \"path\": \"hosts.yaml\"}")" 'a["data"]["sha256"]')
answer=$({
    printf '%s\n' '{"jsonrpc":"2.0","id":0,"method":"initialize","params":{"protocolVersion":"2025-06-18","clientInfo":{"name":"setup","version":"1"}}}'
    printf '%s\n' '{"jsonrpc":"2.0","method":"notifications/initialized"}'
    printf '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"file_write","arguments":{"id":"%s","path":"hosts.yaml","content":"%s# assistant\\n","expected":"%s"}}}\n' \
        "$drafted" "$hosts" "$sha"
} | sudo -u "$USER" /usr/libexec/cockpit-fleet/fleet-mcp --profile administrator 2>&1)
[ "$(get "$(ctl "$USER" draft.list)" 'len(a["data"]["drafts"])')" = 1 ] || { echo "setup: no draft: $answer" >&2; exit 1; }
