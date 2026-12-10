#!/bin/sh
# The data of the scenario runs-warnings: on the controller itself, the
# inventory "room" of two PCs and three templates: "tollerante", whose
# rescue takes the failure of pc-02, so that the run succeeds with a
# warning; "breve", which ends at once; "rotta", which fails. The workflow
# "giro": tollera (tollerante), then rompe (rotta) on success, then avvisa
# (breve) on its failure: it ends successful, a step with hosts let pass and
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
mkdir -p /srv/browser/prova
sed -i 's|^#\{0,1\}local_roots = .*|local_roots = ["/srv/browser"]|' "$CONFIG"
cat > /srv/browser/prova/tollerante.yml <<'YAML'
- name: Prova tollerante
  hosts: all
  gather_facts: false
  tasks:
    - name: Lavoro
      block:
        - name: Guasto su pc-02
          ansible.builtin.fail:
            msg: pc-02 rotto come previsto
          when: inventory_hostname == "pc-02"
      rescue:
        - name: Annota il guasto
          ansible.builtin.debug:
            msg: "{{ inventory_hostname }} lasciato passare"
YAML
cat > /srv/browser/prova/breve.yml <<'YAML'
- name: Prova breve
  hosts: all
  gather_facts: false
  tasks:
    - name: Fine
      ansible.builtin.debug:
        msg: breve finita
YAML
cat > /srv/browser/prova/rotta.yml <<'YAML'
- name: Prova rotta
  hosts: all
  gather_facts: false
  tasks:
    - name: Guasto
      ansible.builtin.fail:
        msg: rotta come previsto
YAML
chmod -R a+rX /srv/browser
hosts='[room]\npc-01\npc-02\n[room:vars]\nansible_connection=local\n'
inventory_id=$(ok inventory "$(as inventory.create "{\"name\": \"room\", \"kind\": \"managed\", \"format\": \"ini\", \"content\": \"$hosts\"}")")
project_id=$(ok project "$(as project.create '{"name": "prova", "kind": "local", "path": "/srv/browser/prova"}')")
template() {  # template NAME: its id
    ok "template $1" "$(as template.create "{\"name\": \"$1\", \"project_id\": \"$project_id\", \"playbook\": \"$1.yml\", \"inventory_id\": \"$inventory_id\"}")"
}
tollerante=$(template tollerante)
breve=$(template breve)
rotta=$(template rotta)

echo "workflow"
step() { echo "{\"id\": \"$1\", \"name\": \"$1\", \"template_id\": \"$2\"}"; }
link() { echo "{\"from\": \"$1\", \"to\": \"$2\", \"condition\": \"$3\"}"; }
ok "workflow giro" "$(as workflow.create "{\"name\": \"giro\",
  \"nodes\": [$(step tollera "$tollerante"), $(step rompe "$rotta"), $(step avvisa "$breve")],
  \"edges\": [$(link tollera rompe success), $(link rompe avvisa failure)]}")" >/dev/null
