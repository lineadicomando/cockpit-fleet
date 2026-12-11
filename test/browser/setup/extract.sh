#!/bin/sh
# The data of the scenario project-extract: a local project "tools" with a
# script, a note and a configuration. The note and the configuration were
# extracted into the home of the tester already; then the note changed in
# the project (behind) and the configuration in the home (changed here). A
# file of the tester's own stands where the script would go in ~/elsewhere.
# Starts from nothing: it deletes the database, the runs, the projects and
# what was extracted first.
set -eu
IT=${IT_DIR:-/it}
. "$IT/lib.sh"
require_root
USER=${BROWSER_USER:-tester}
HOME_DIR=$(getent passwd "$USER" | cut -d: -f6)
as() { ctl "$USER" "$@"; }
ok() {  # ok WHAT ANSWER: the id of what was made, or stop
    found=$(get "$2" 'a["data"]["id"]') || true
    [ -n "$found" ] || { echo "setup: $1 failed: $2" >&2; exit 1; }
    echo "$found"
}
fleet_as() { (cd /tmp && sudo -u "$USER" -H fleet "$@"); }

echo "clearing"
wipe || true  # lib.sh is written for set -u alone
rm -rf "$HOME_DIR/fleet" "$HOME_DIR/elsewhere" "$HOME_DIR/.local/state/cockpit-fleet/extracted.json"

echo "project"
rm -rf /srv/browser
mkdir -p /srv/browser/tools/bin /srv/browser/tools/docs
sed -i 's|^#\{0,1\}local_roots = .*|local_roots = ["/srv/browser"]|' "$CONFIG"
printf '#!/bin/sh\n# Writes an image of the store to a USB stick.\necho burn\n' > /srv/browser/tools/bin/burn.sh
chmod 755 /srv/browser/tools/bin/burn.sh
printf 'First line of the notes.\n' > /srv/browser/tools/docs/notes.txt
printf 'device = /dev/sdx\n' > /srv/browser/tools/docs/burn.conf
chmod -R a+rX /srv/browser
ok project "$(as project.create '{"name": "tools", "kind": "local", "path": "/srv/browser/tools"}')" > /dev/null

echo "extracted"
fleet_as project extract tools docs/notes.txt > /dev/null
fleet_as project extract tools docs/burn.conf > /dev/null
printf 'Second line, added in the project.\n' >> /srv/browser/tools/docs/notes.txt
sudo -u "$USER" sh -c "printf 'device = /dev/sdy\n' > '$HOME_DIR/fleet/tools/docs/burn.conf'"
sudo -u "$USER" sh -c "mkdir -p '$HOME_DIR/elsewhere/tools/bin' && printf 'mine\n' > '$HOME_DIR/elsewhere/tools/bin/burn.sh'"
[ "$(fleet_as --json project extracted | python3 -c 'import json,sys; print(sorted(f["state"] for f in json.load(sys.stdin)["files"]))')" \
    = "['behind', 'changed here']" ] || { echo "setup: the extracted files do not stand as expected" >&2; exit 1; }
