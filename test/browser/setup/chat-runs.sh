#!/bin/sh
# The data of the scenario chat-runs: that of chat-attachments (the chat with
# the agent of the tests), and two templates on the controller itself: "lenta",
# which writes for about 40 s, and "breve". Starts from nothing: it deletes the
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
mkdir -p /srv/browser/prova
sed -i 's|^#\{0,1\}local_roots = .*|local_roots = ["/srv/browser"]|' "$CONFIG"
playbook() {  # playbook NAME STEPS
    cat > "/srv/browser/prova/$1.yml" <<YAML
- name: Prova $1
  hosts: all
  gather_facts: false
  tasks:
    - name: Passo
      ansible.builtin.command: sleep 1
      changed_when: false
      loop: "{{ range(1, $2 + 1) | list }}"
      loop_control:
        label: "$1 passo {{ item }} di $2"
    - name: Fine
      ansible.builtin.debug:
        msg: "$1 finita"
YAML
}
playbook lenta 40
playbook breve 1
chmod -R a+rX /srv/browser
hosts='[aula]\npc-01\npc-02\npc-03\n[aula:vars]\nansible_connection=local\n'
inventory_id=$(ok inventory "$(as inventory.create "{\"name\": \"aula\", \"kind\": \"managed\", \"format\": \"ini\", \"content\": \"$hosts\"}")")
project_id=$(ok project "$(as project.create '{"name": "prova", "kind": "local", "path": "/srv/browser/prova"}')")
for name in lenta breve; do
    ok "template $name" "$(as template.create "{\"name\": \"$name\", \"project_id\": \"$project_id\", \"playbook\": \"$name.yml\", \"inventory_id\": \"$inventory_id\"}")" >/dev/null
done
