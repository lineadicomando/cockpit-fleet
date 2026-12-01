#!/bin/sh
# The data of the scenario chat-attachments: the chat turned on with the agent
# of the tests (test/integration/fake-agent.py), which has no model behind it.
# Starts from nothing: it deletes the database, the runs and the projects first.
set -eu
IT=${IT_DIR:-/it}
. "$IT/lib.sh"
require_root
USER=${BROWSER_USER:-tester}
AGENT=/usr/local/lib/fleet-it/fake-agent

echo "clearing"
wipe || true  # lib.sh is written for set -u alone
rm -rf "/home/$USER/.fleet-fake-agent"

echo "agent"
install -D -m 755 "$IT/fake-agent.py" "$AGENT"
grep -q '^\[chat.agents.fake\]' "$CONFIG" || {
    sed -i -e '/^\[mcp\]/,/^\[chat\]/s/^#enabled = false$/enabled = true/' "$CONFIG"
    printf '\n[chat.agents.fake]\ncommand = ["%s"]\nlabel = "Fake"\n' "$AGENT" >> "$CONFIG"
}
answer=$(ctl "$USER" chat.agents)
[ "$(get "$answer" 'a["data"]["unavailable"] == "" and len(a["data"]["agents"])')" = 1 ] ||
    { echo "setup: the chat is not on: $answer" >&2; exit 1; }
