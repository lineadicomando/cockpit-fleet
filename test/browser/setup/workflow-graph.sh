#!/bin/sh
# The data of the scenario workflow-graph: three templates on the controller
# itself, "breve", which ends at once, "lenta", which takes about 8 s, and
# "rotta", which fails, and the
# workflow "rami" of six steps that branch and join again: "ripara" fails and
# its failure link leads to "avvisa"; "rapporto" comes either way after two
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
mkdir -p /srv/browser/prova
sed -i 's|^#\{0,1\}local_roots = .*|local_roots = ["/srv/browser"]|' "$CONFIG"
cat > /srv/browser/prova/breve.yml <<'YAML'
- name: Prova breve
  hosts: all
  gather_facts: false
  tasks:
    - name: Fine
      ansible.builtin.debug:
        msg: breve finita
YAML
cat > /srv/browser/prova/lenta.yml <<'YAML'
- name: Prova lenta
  hosts: all
  gather_facts: false
  tasks:
    - name: Attesa
      ansible.builtin.command: sleep 8
      changed_when: false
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
breve=$(template breve)
lenta=$(template lenta)
rotta=$(template rotta)

echo "workflow"
step() { echo "{\"id\": \"$1\", \"name\": \"$1\", \"template_id\": \"$2\"}"; }
link() { echo "{\"from\": \"$1\", \"to\": \"$2\", \"condition\": \"$3\"}"; }
ok "workflow rami" "$(as workflow.create "{\"name\": \"rami\",
  \"nodes\": [$(step prepara "$breve"), $(step controlla "$lenta"), $(step pulisci "$breve"),
    $(step ripara "$rotta"), $(step avvisa "$breve"), $(step rapporto "$breve")],
  \"edges\": [$(link prepara controlla success), $(link prepara pulisci success), $(link controlla ripara success),
    $(link ripara avvisa failure), $(link pulisci rapporto always), $(link avvisa rapporto always),
    $(link prepara rapporto failure)]}")" >/dev/null
