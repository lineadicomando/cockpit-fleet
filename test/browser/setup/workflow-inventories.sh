#!/bin/sh
# The data of the scenario workflow-inventories: three inventories of the
# controller itself, "room-1", "room-2" and "room-3"; the templates "wake",
# allowed on the three, and "update", on room-1 and room-2 only; the
# workflow "maintain", wake then update, which names no inventory. Starts
# from nothing: it deletes the database, the runs and the projects first.
set -eu
IT=${IT_DIR:-/it}
. "$IT/lib.sh"
require_root
USER=${BROWSER_USER:-tester}
as() { ctl "$USER" "$@"; }
ok() {  # ok WHAT ANSWER: the id of what was made, or stop
    found=$(get "$2" 'a["data"]["id"]') || true
    [ -n "$found" ] || { echo "setup: $1 failed: $2" >&2; exit 1; }
    echo "$found"
}

echo "clearing"
wipe || true  # lib.sh is written for set -u alone

echo "project, inventories, templates"
rm -rf /srv/browser
mkdir -p /srv/browser/demo
sed -i 's|^#\{0,1\}local_roots = .*|local_roots = ["/srv/browser"]|' "$CONFIG"
cat > /srv/browser/demo/short.yml <<'YAML'
- name: Demo short
  hosts: all
  gather_facts: false
  tasks:
    - name: End
      ansible.builtin.debug:
        msg: short done
YAML
chmod -R a+rX /srv/browser
room() {  # room NAME: its id
    hosts="[$1]\\n$1-pc\\n[$1:vars]\\nansible_connection=local\\n"
    ok "inventory $1" "$(as inventory.create "{\"name\": \"$1\", \"kind\": \"managed\", \"format\": \"ini\", \"content\": \"$hosts\"}")"
}
room1=$(room room-1)
room2=$(room room-2)
room3=$(room room-3)
project_id=$(ok project "$(as project.create '{"name": "demo", "kind": "local", "path": "/srv/browser/demo"}')")
template() {  # template NAME OTHERS: its id, on room-1 and the OTHERS (a JSON list)
    ok "template $1" "$(as template.create "{\"name\": \"$1\", \"project_id\": \"$project_id\", \"playbook\": \"short.yml\", \"inventory_id\": \"$room1\", \"inventory_ids\": $2}")"
}
wake=$(template wake "[\"$room2\", \"$room3\"]")
update=$(template update "[\"$room2\"]")

echo "workflow"
ok "workflow maintain" "$(as workflow.create "{\"name\": \"maintain\",
  \"nodes\": [{\"id\": \"wake\", \"name\": \"wake\", \"template_id\": \"$wake\"},
    {\"id\": \"update\", \"name\": \"update\", \"template_id\": \"$update\"}],
  \"edges\": [{\"from\": \"wake\", \"to\": \"update\", \"condition\": \"success\"}]}")" >/dev/null
