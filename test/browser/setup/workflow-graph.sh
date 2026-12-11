#!/bin/sh
# The data of the scenario workflow-graph: three templates on the controller
# itself, "short", which ends at once, "slow", which takes about 8 s, and
# "broken", which fails, and the
# workflow "branches" of six steps that branch and join again: "repair" fails and
# its failure link leads to "alert"; "report" comes either way after two
# steps of different layers, and on failure after the first, three layers
# back. Starts from nothing: it deletes the database, the runs and the
# projects first.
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

echo "project, inventory, templates"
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
cat > /srv/browser/demo/slow.yml <<'YAML'
- name: Demo slow
  hosts: all
  gather_facts: false
  tasks:
    - name: Attesa
      ansible.builtin.command: sleep 8
      changed_when: false
YAML
cat > /srv/browser/demo/broken.yml <<'YAML'
- name: Demo broken
  hosts: all
  gather_facts: false
  tasks:
    - name: Fault
      ansible.builtin.fail:
        msg: broken as expected
YAML
chmod -R a+rX /srv/browser
hosts='[room]\npc-01\npc-02\n[room:vars]\nansible_connection=local\n'
inventory_id=$(ok inventory "$(as inventory.create "{\"name\": \"room\", \"kind\": \"managed\", \"format\": \"ini\", \"content\": \"$hosts\"}")")
project_id=$(ok project "$(as project.create '{"name": "demo", "kind": "local", "path": "/srv/browser/demo"}')")
template() {  # template NAME: its id
    ok "template $1" "$(as template.create "{\"name\": \"$1\", \"project_id\": \"$project_id\", \"playbook\": \"$1.yml\", \"inventory_id\": \"$inventory_id\"}")"
}
short=$(template short)
slow=$(template slow)
broken=$(template broken)

echo "workflow"
step() { echo "{\"id\": \"$1\", \"name\": \"$1\", \"template_id\": \"$2\"}"; }
link() { echo "{\"from\": \"$1\", \"to\": \"$2\", \"condition\": \"$3\"}"; }
ok "workflow branches" "$(as workflow.create "{\"name\": \"branches\",
  \"nodes\": [$(step prepare "$short"), $(step verify "$slow"), $(step clean "$short"),
    $(step repair "$broken"), $(step alert "$short"), $(step report "$short")],
  \"edges\": [$(link prepare verify success), $(link prepare clean success), $(link verify repair success),
    $(link repair alert failure), $(link clean report always), $(link alert report always),
    $(link prepare report failure)]}")" >/dev/null
