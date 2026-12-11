#!/bin/sh
# The data of the scenario runs-warnings: on the controller itself, the
# inventory "room" of two PCs and three templates: "tolerant", whose
# rescue takes the failure of pc-02, so that the run succeeds with a
# warning; "short", which ends at once; "broken", which fails. The workflow
# "round": tolerate (tolerant), then break (broken) on success, then alert
# (short) on its failure: it ends successful, a step with hosts let pass and
# a failure handled. Starts from nothing: it deletes the database, the runs
# and the projects first.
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
cat > /srv/browser/demo/tolerant.yml <<'YAML'
- name: Demo tolerant
  hosts: all
  gather_facts: false
  tasks:
    - name: Work
      block:
        - name: Fault on pc-02
          ansible.builtin.fail:
            msg: pc-02 broken as expected
          when: inventory_hostname == "pc-02"
      rescue:
        - name: Note the fault
          ansible.builtin.debug:
            msg: "{{ inventory_hostname }} let pass"
YAML
cat > /srv/browser/demo/short.yml <<'YAML'
- name: Demo short
  hosts: all
  gather_facts: false
  tasks:
    - name: End
      ansible.builtin.debug:
        msg: short done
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
tolerant=$(template tolerant)
short=$(template short)
broken=$(template broken)

echo "workflow"
step() { echo "{\"id\": \"$1\", \"name\": \"$1\", \"template_id\": \"$2\"}"; }
link() { echo "{\"from\": \"$1\", \"to\": \"$2\", \"condition\": \"$3\"}"; }
ok "workflow round" "$(as workflow.create "{\"name\": \"round\",
  \"nodes\": [$(step tolerate "$tolerant"), $(step break "$broken"), $(step alert "$short")],
  \"edges\": [$(link tolerate break success), $(link break alert failure)]}")" >/dev/null
