#!/bin/sh
# The data of the scenario chat-runs: that of chat-attachments (the chat with
# the agent of the tests), and two templates on the controller itself: "slow",
# which writes for about 40 s, and "short"; the workflow "chain" of four
# steps, the third of which fails ("broken"). Starts from nothing: it deletes the
# database, the runs and the projects first.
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

sh "${0%/*}/chat.sh"

echo "project, inventory, templates"
rm -rf /srv/browser
mkdir -p /srv/browser/demo
sed -i 's|^#\{0,1\}local_roots = .*|local_roots = ["/srv/browser"]|' "$CONFIG"
playbook() {  # playbook NAME STEPS
    cat > "/srv/browser/demo/$1.yml" <<YAML
- name: Demo $1
  hosts: all
  gather_facts: false
  tasks:
    - name: Step
      ansible.builtin.command: sleep 1
      changed_when: false
      loop: "{{ range(1, $2 + 1) | list }}"
      loop_control:
        label: "$1 step {{ item }} of $2"
    - name: End
      ansible.builtin.debug:
        msg: "$1 done"
YAML
}
playbook slow 40
playbook short 1
playbook medium 8
playbook broken 3
cat >> /srv/browser/demo/broken.yml <<'YAML'
    - name: Fault
      ansible.builtin.fail:
        msg: broken as expected
YAML
chmod -R a+rX /srv/browser
hosts='[room]\npc-01\npc-02\npc-03\n[room:vars]\nansible_connection=local\n'
inventory_id=$(ok inventory "$(as inventory.create "{\"name\": \"room\", \"kind\": \"managed\", \"format\": \"ini\", \"content\": \"$hosts\"}")")
project_id=$(ok project "$(as project.create '{"name": "demo", "kind": "local", "path": "/srv/browser/demo"}')")
template() {  # template NAME: its id
    ok "template $1" "$(as template.create "{\"name\": \"$1\", \"project_id\": \"$project_id\", \"playbook\": \"$1.yml\", \"inventory_id\": \"$inventory_id\"}")"
}
template slow >/dev/null
short=$(template short)
medium=$(template medium)
broken=$(template broken)
step() { echo "{\"id\": \"$1\", \"name\": \"$1\", \"template_id\": \"$2\"}"; }
after() { echo "{\"from\": \"$1\", \"to\": \"$2\", \"condition\": \"success\"}"; }
ok "workflow chain" "$(as workflow.create "{\"name\": \"chain\",
  \"nodes\": [$(step prepare "$short"), $(step verify "$medium"), $(step repair "$broken"), $(step optimize "$short")],
  \"edges\": [$(after prepare verify), $(after verify repair), $(after repair optimize)]}")" >/dev/null
