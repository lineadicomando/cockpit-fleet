#!/bin/sh
# The data of the scenario readme, the screenshots of README.md: four web,
# database and file servers (containers), the inventory "production" that
# names them with a fifth, build-01, switched off, the checks of the catalog
# with assets and updates, the disk of the file server nearly full; the
# project "site" written in Fleet, its job templates (one with a survey, one
# that needs another person's approval), the workflow "Release", a run of each
# and one waiting for approval, a schedule and a maintenance window to come;
# then two weeks of history (backfill.py). Names in English, as the README.
# Starts from nothing: it deletes the database, the runs and the projects
# first.
set -eu
IT=${IT_DIR:-/it}
DIR=${BROWSER_DIR:-/browser}
. "$IT/lib.sh"
require_root
USER=${BROWSER_USER:-tester}
KEYS=/run/fleet-browser-keys
IMAGE=localhost/fleet-node:trixie
as() { ctl "$USER" "$@"; }
ok() {  # ok WHAT ANSWER: the id of what was made, or stop
    found=$(get "$2" 'a["data"]["id"]') || true
    [ -n "$found" ] || { echo "setup: $1 failed: $2" >&2; exit 1; }
    echo "$found"
}
# json KEY=VALUE...: an object, each VALUE JSON if it parses, else a string.
json() {
    python3 -c '
import json, sys
def value(v):
    try:
        return json.loads(v)
    except ValueError:
        return v
print(json.dumps({k: value(v) for k, v in (a.split("=", 1) for a in sys.argv[1:])}))' "$@"
}

echo "clearing"
sh "$IT/nodes.sh" down 2>/dev/null || true
wipe || true  # lib.sh is written for set -u alone
rm -rf "$KEYS" /srv/browser

echo "nodes"
mkdir -p "$KEYS"
ssh-keygen -q -t ed25519 -N '' -C fleet-browser -f "$KEYS/key"
cp "$KEYS/key.pub" "$KEYS/authorized_keys"
chmod 0644 "$KEYS/authorized_keys"
# nodes.sh builds the image; the nodes are started here, with their names.
sh "$IT/nodes.sh" up 1 "$KEYS/authorized_keys" >/run/fleet-browser-nodes.log 2>&1 ||
    { tail -n 20 /run/fleet-browser-nodes.log >&2; exit 1; }
sh "$IT/nodes.sh" down
NAMES="web-01 web-02 db-01 files-01"
i=1
for name in $NAMES; do
    extra=""
    [ "$name" = files-01 ] && extra="--tmpfs /data:size=64m"
    # shellcheck disable=SC2086
    podman run -d --quiet --name "fleet-node-$i" --hostname "$name" --ip "$(sh "$IT/nodes.sh" address "$i")" \
        --cap-add AUDIT_WRITE $extra -v "$KEYS/authorized_keys:/home/ansible/.ssh/authorized_keys:ro,z" "$IMAGE" >/dev/null
    i=$((i + 1))
done
# The archive of the file server fills 88% of its disk: above the warning
# (85%).
podman exec fleet-node-4 dd if=/dev/zero of=/data/archive-2026.tar bs=1M count=56 status=none
n=0
until ssh-keyscan -T 1 "$(sh "$IT/nodes.sh" address 4)" >/dev/null 2>&1 || [ "$n" -ge 30 ]; do
    sleep 1; n=$((n + 1))
done

echo "credential, inventory, host keys"
cred=$(as credential.create '{"name": "deploy-key", "kind": "machine", "username": "ansible"}')
cred_id=$(ok credential "$cred")
sudo -u "$USER" sudo -n "$SECRET" set "$(get "$cred" 'a["data"]["secret_names"]["private_key"]')" < "$KEYS/key"
address() { sh "$IT/nodes.sh" address "$1"; }
hosts="[web]\\nweb-01 ansible_host=$(address 1)\\nweb-02 ansible_host=$(address 2)\\n"
hosts="${hosts}[db]\\ndb-01 ansible_host=$(address 3)\\n[files]\\nfiles-01 ansible_host=$(address 4)\\n"
hosts="${hosts}[build]\\nbuild-01 ansible_host=$(address 5)\\n[all:vars]\\nansible_python_interpreter=/usr/bin/python3\\n"
inventory_id=$(ok inventory "$(as inventory.create "{\"name\": \"production\", \"kind\": \"managed\", \"format\": \"ini\", \"content\": \"$hosts\"}")")
parse=$(as inventory.parse "{\"id\": \"$inventory_id\"}")
[ "$(wait_status "$(get "$parse" 'a["data"]["run_id"]')" 90)" = successful ] || { echo "setup: the inventory was not read" >&2; exit 1; }
as hostkey.scan "{\"inventory_id\": \"$inventory_id\"}" | python3 -c '
import json, subprocess, sys
for key in json.load(sys.stdin)["data"]["keys"]:
    params = json.dumps({k: key[k] for k in ("host", "key_type", "key")})
    subprocess.run(["sudo", "-u", sys.argv[2], "sudo", "-n", "-u", "cockpit-fleet", sys.argv[1], "hostkey.add"],
                   input=params, text=True, capture_output=True, check=True)' "$FLEETCTL" "$USER"

echo "checks"
base="\"inventory_id\": \"$inventory_id\", \"machine_credential_id\": \"$cred_id\", \"interval\": 120, \"retry_interval\": 60"
check() { ok "check $1" "$(as check.create "{\"name\": \"$1\", \"kind\": \"$2\", $base$3}")" >/dev/null; }
check reachability reachability ', "max_attempts": 1'
check disk disk ', "become": true'
check data-disk disk ', "group": "files", "become": true, "max_attempts": 1, "params": {"mounts": ["/data"]}'
# The nodes are containers, which show them the memory and the processor of
# the machine that runs them: no thresholds, the value only.
off='{"warning": null, "critical": null}'
check memory memory ", \"thresholds\": {\"memory_used_pct\": $off, \"swap_used_pct\": $off}"
check cpu cpu ", \"thresholds\": {\"cpu_pct\": $off}"
check uptime uptime ''
check clock clock ''
check assets cmdb ''
check updates updates ', "become": true'

echo "project site"
project_id=$(ok project "$(as project.create '{"name": "site", "kind": "managed"}')")
put() {  # put PATH < content
    answer=$(as file.write "$(json id="$project_id" path="$1" expected= message="Add $1" content="$(cat)")")
    [ "$(get "$answer" 'a["ok"]')" = True ] || { echo "setup: $1 not written: $answer" >&2; exit 1; }
}
put deploy.yml <<'YAML'
- name: Deploy the site
  hosts: web
  gather_facts: false
  vars:
    release: "{{ version | default('1.0.0') }}"
  tasks:
    - name: Make the directory of the release
      ansible.builtin.file:
        path: "/tmp/site/releases/{{ release }}"
        state: directory
        mode: "0755"
    - name: Write the release's manifest
      ansible.builtin.copy:
        dest: "/tmp/site/releases/{{ release }}/MANIFEST"
        content: "release {{ release }} for {{ environment_name | default('staging') }}\n"
        mode: "0644"
    - name: Point current at the release
      ansible.builtin.file:
        src: "/tmp/site/releases/{{ release }}"
        dest: /tmp/site/current
        state: link
    - name: Restart the application
      ansible.builtin.command: "true"
      when: restart | default(true) | bool
YAML
put baseline.yml <<'YAML'
- name: Baseline configuration
  hosts: web:db:files
  gather_facts: false
  tasks:
    - name: Message of the day
      ansible.builtin.copy:
        dest: /tmp/motd
        content: "Managed by Fleet: changes are overwritten\n"
        mode: "0644"
    - name: Directory of the reports
      ansible.builtin.file:
        path: /tmp/reports
        state: directory
        mode: "0755"
YAML
put patch-report.yml <<'YAML'
- name: Patch report
  hosts: web:db:files
  gather_facts: false
  tasks:
    - name: Packages installed
      ansible.builtin.command: dpkg-query -W -f '.'
      register: packages
      changed_when: false
    - name: Summary
      ansible.builtin.debug:
        msg: "{{ packages.stdout | length }} packages"
YAML
put cleanup.yml <<'YAML'
- name: Clean up old releases
  hosts: web
  gather_facts: false
  tasks:
    - name: Find releases older than a week
      ansible.builtin.find:
        paths: /tmp/site/releases
        file_type: directory
        age: 1w
      register: old
    - name: Summary
      ansible.builtin.debug:
        msg: "{{ old.matched }} releases to remove"
YAML
put restart.yml <<'YAML'
- name: Restart the database
  hosts: db
  gather_facts: false
  tasks:
    - name: Restart
      ansible.builtin.debug:
        msg: restarted
YAML

echo "templates"
template() {  # template NAME PLAYBOOK [KEY=VALUE...]: its id
    name=$1 playbook=$2; shift 2
    ok "template $name" "$(as template.create "$(json name="$name" project_id="$project_id" playbook="$playbook" \
        inventory_id="$inventory_id" machine_credential_id="$cred_id" "$@")")"
}
survey='[{"name": "version", "label": "Version", "type": "text", "required": true, "default": "2.4.0",
  "help": "The release to deploy"},
 {"name": "environment_name", "label": "Environment", "type": "choice", "required": true,
  "choices": ["staging", "production"], "default": "staging"},
 {"name": "restart", "label": "Restart the application", "type": "boolean", "default": true}]'
deploy=$(template "Deploy the site" deploy.yml survey="$survey")
baseline=$(template "Baseline configuration" baseline.yml)
report=$(template "Patch report" patch-report.yml)
cleanup=$(template "Clean up old releases" cleanup.yml)
restart=$(template "Restart the database" restart.yml approval=other)

echo "workflow"
step() { echo "{\"id\": \"$1\", \"name\": \"$2\", \"template_id\": \"$3\"}"; }
link() { echo "{\"from\": \"$1\", \"to\": \"$2\", \"condition\": \"$3\"}"; }
workflow_id=$(ok "workflow Release" "$(as workflow.create "{\"name\": \"Release\",
  \"nodes\": [$(step deploy 'Deploy the site' "$deploy"), $(step baseline 'Baseline configuration' "$baseline"),
    $(step report 'Patch report' "$report"), $(step cleanup 'Clean up old releases' "$cleanup"),
    $(step restart 'Restart the database' "$restart")],
  \"edges\": [$(link deploy baseline success), $(link deploy report success), $(link baseline cleanup always),
    $(link deploy restart failure)]}")")

echo "waiting for the first cycles"
n=0
while [ "$n" -lt 300 ] && [ "$(db "SELECT count(*) FROM check_states WHERE state IS NULL")" != 0 ]; do
    sleep 5; n=$((n + 5))
done
[ "$(db "SELECT count(*) FROM check_states WHERE state IS NULL")" = 0 ] ||
    { echo "setup: the checks did not run within 5 minutes" >&2; exit 1; }

echo "two weeks of history"
# As the service's account: a file of the database made by root (its log)
# would stop the service.
sudo -u cockpit-fleet python3 -I "$DIR/backfill.py" "$DB" --days 14 --user "$USER"

echo "a schedule, a maintenance window"
ok schedule "$(as schedule.create "$(json name="Nightly patch report" template_id="$report" calendar="*-*-* 02:00:00")")" >/dev/null
db_id=$(db "SELECT id FROM hosts WHERE name = 'db-01'")
tomorrow=$(( $(date +%s) / 86400 * 86400 + 86400 + 20 * 3600 ))
ok window "$(as maintenance.create "$(json inventory_id="$inventory_id" host_id="$db_id" starts_at="$tomorrow" \
    ends_at="$((tomorrow + 7200))" comment="Upgrade of PostgreSQL" pause_checks=true)")" >/dev/null

echo "runs"
run_id=$(ok run "$(as run.start "$(json template_id="$deploy" \
    answers='{"version": "2.4.0", "environment_name": "production", "restart": true}')")")
[ "$(wait_status "$run_id" 120)" = successful ] || echo "setup: the deploy did not succeed" >&2
as workflow.launch "{\"id\": \"$workflow_id\"}" >/dev/null
ok "run waiting" "$(as run.start "{\"template_id\": \"$restart\"}")" >/dev/null
echo "ready: $(db "SELECT count(*) FROM hosts") hosts, $(db "SELECT count(*) FROM checks") checks"
