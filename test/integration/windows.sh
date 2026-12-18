#!/bin/sh
# A run against a Windows node over SSH, through fleetctl: credential with a
# private key, inventory, host key, template, launch. Prints what each task took.
# Then the checks of the catalog on the same node, in cycles of the timer,
# with the results Linux nodes give (checks.sh), what the node is made of and
# its updates, searched in Windows Update: a few minutes more, as long as
# Windows Update takes.
#   IT_WIN_HOST=192.0.2.10 IT_WIN_USER=admin IT_WIN_KEY=secret-name windows.sh
# IT_WIN_KEY names an existing secret holding a key authorised on the node.
# The ansible.windows collection is downloaded into the project when the
# controller does not have it.
# It DELETES the database, the runs and the projects: set IT_WIPE=yes to accept.
# With IT_KEEP=yes everything is left in place at the end, to look at it in the
# interface; run any wiping test afterwards to clean up.
set -u
. "$(dirname "$0")/lib.sh"
require_root
require_wipe
: "${IT_WIN_HOST:?}" "${IT_WIN_USER:?}" "${IT_WIN_KEY:?}"

SRC=/srv/fleet-it
[ "${IT_KEEP:-}" = yes ] || trap wipe EXIT
wipe
prepare

mkdir -p "$SRC/win"
if ! ansible-galaxy collection list ansible.windows 2>/dev/null | grep -q '^ansible.windows'; then
    ansible-galaxy collection install ansible.windows -p "$SRC/win" >/dev/null 2>&1 ||
        { echo "cannot install ansible.windows" >&2; exit 2; }
fi
cat > "$SRC/win/site.yml" <<'YAML'
- name: Look at a Windows node
  hosts: all
  gather_facts: true
  tasks:
    - name: Who am I
      ansible.windows.win_command: whoami
      register: who
      changed_when: false
    - name: Free space on the disks
      ansible.windows.win_shell: >-
        Get-CimInstance Win32_LogicalDisk -Filter "DriveType=3" |
        Select-Object DeviceID, Size, FreeSpace | ConvertTo-Json -Compress
      register: disks
      changed_when: false
    - name: Report
      ansible.builtin.debug:
        msg: "{{ ansible_facts.os_family }} | {{ who.stdout | trim }} | {{ disks.stdout | trim }}"
YAML
chmod -R a+rX "$SRC"

cred=$(admin credential.create "{\"name\": \"windows\", \"kind\": \"machine\", \"username\": \"$IT_WIN_USER\"}")
# The key is already an encrypted secret: give its ciphertext to the credential.
install -m 0640 -g cockpit-fleet "/etc/cockpit-fleet/secrets/$IT_WIN_KEY.cred" \
    "/etc/cockpit-fleet/secrets/$(get "$cred" 'a["data"]["secret_names"]["private_key"]').cred"

params=$(python3 -c '
import json, sys
content = "\n".join([
    "all:", "  hosts:", "    win:",
    f"      ansible_host: {sys.argv[1]}",
    "      ansible_connection: ssh",
    "      ansible_shell_type: powershell",
    "      ansible_remote_tmp: C:\\\\Windows\\\\Temp\\\\ansible", ""])
print(json.dumps({"name": "windows", "kind": "managed", "format": "yaml", "content": content}))' "$IT_WIN_HOST")
inventory_id=$(get "$(admin inventory.create "$params")" 'a["data"]["id"]')
parse=$(admin inventory.parse "{\"id\": \"$inventory_id\"}")
expect_run "inventory is read" "$(get "$parse" 'a["data"]["run_id"]')" 60 successful

scan=$(admin hostkey.scan "{\"inventory_id\": \"$inventory_id\"}")
expect_eq "the Windows node offers its SSH host keys" "$(get "$scan" 'len(a["data"]["keys"]) > 0, a["data"]["unanswered"]')" "True []"
printf '%s' "$scan" | python3 -c '
import json, subprocess, sys
for key in json.load(sys.stdin)["data"]["keys"]:
    params = json.dumps({**{k: key[k] for k in ("host", "key_type", "key")}, "replace": True})
    subprocess.run(["sudo", "-u", "itadmin", "sudo", "-n", "-u", "cockpit-fleet", sys.argv[1], "hostkey.add"],
                   input=params, text=True, capture_output=True, check=True)' "$FLEETCTL"

project_id=$(get "$(admin project.create "{\"name\": \"windows\", \"kind\": \"local\", \"path\": \"$SRC/win\"}")" 'a["data"]["id"]')
template_id=$(get "$(admin template.create "{\"name\": \"Windows report\", \"project_id\": \"$project_id\", \"playbook\": \"site.yml\", \"inventory_id\": \"$inventory_id\", \"machine_credential_id\": \"$(get "$cred" 'a["data"]["id"]')\"}")" 'a["data"]["id"]')

run_id=$(get "$(ctl itoperator run.start "{\"template_id\": \"$template_id\"}")" 'a["data"]["id"]')
expect_run "run on the Windows node succeeds" "$run_id" 300 successful
detail=$(admin run.get "{\"id\": \"$run_id\"}")
expect_eq "four tasks ran, none failed" "$(get "$detail" 'a["data"]["stats"]["win"]["ok"], a["data"]["stats"]["win"]["failures"]')" "4 0"
log="/var/lib/cockpit-fleet/runs/$run_id/stdout.log"
expect_ok "facts identify a Windows node" grep -q '"msg": "Windows | ' "$log"
expect_ok "PowerShell output came back as JSON" grep -q 'DeviceID' "$log"

python3 - "/var/lib/cockpit-fleet/runs/$run_id/events.jsonl" <<'PY'
import json, sys
events = [json.loads(line) for line in open(sys.argv[1])]
started = {}
for event in events:
    if event["event"] == "task_start":
        started[event["task_uuid"]] = (event["task"], event["ts"])
    elif event["event"].startswith("host_"):
        name, ts = started[event["task_uuid"]]
        print(f"  {event['event'][5:]:12} {name:32} {event['ts'] - ts:5.1f} s")
print(f"  total {events[-1]['ts'] - events[0]['ts']:.1f} s")
PY

# --- the checks of the catalog ------------------------------------------------------
cred_id=$(get "$cred" 'a["data"]["id"]')
base="\"inventory_id\": \"$inventory_id\", \"machine_credential_id\": \"$cred_id\", \"max_attempts\": 1"
for kind in reachability disk cpu memory uptime clock; do
    admin check.create "{\"name\": \"$kind\", \"kind\": \"$kind\", $base}" >/dev/null
done
admin check.create "{\"name\": \"services\", \"kind\": \"services\", $base, \"params\": {\"names\": [\"sshd\", \"NoSuchService\"]}}" >/dev/null
admin check.create "{\"name\": \"certificates\", \"kind\": \"certificates\", $base, \"params\": {\"paths\": [\"Cert:\\\\LocalMachine\\\\Root\"]}}" >/dev/null
admin check.create "{\"name\": \"cmdb\", \"kind\": \"cmdb\", $base}" >/dev/null
admin check.create "{\"name\": \"updates\", \"kind\": \"updates\", $base}" >/dev/null
n=0
while [ "$n" -lt 900 ] && [ "$(db "SELECT count(*) FROM check_states WHERE state IS NULL")" != 0 ]; do
    sleep 3; n=$((n + 3))
done
expect_eq "the timer checked the node" "$(db "SELECT count(*) FROM check_states WHERE state IS NULL")" 0
state() { db "SELECT s.state FROM check_states s JOIN checks c ON c.id = s.check_id WHERE c.name = '$1'"; }
summary() { db "SELECT s.summary FROM check_states s JOIN checks c ON c.id = s.check_id WHERE c.name = '$1'"; }
expect_eq "the platform is Windows" "$(db "SELECT platform FROM hosts")" windows
expect_eq "and the system named" "$(db "SELECT os LIKE 'Microsoft Windows%' FROM hosts")" 1
for kind in reachability disk cpu memory uptime clock; do
    expect_ok "$kind answers on Windows ($(summary "$kind"))" test "$(state "$kind")" != 3
done
expect_eq "the disk is measured as on Linux, C: for a mount point" \
    "$(db "SELECT group_concat(DISTINCT json_extract(m.value, '\$.name') || ':' || json_extract(m.value, '\$.unit')) FROM check_states s JOIN checks c ON c.id = s.check_id, json_each(s.metrics) m WHERE c.name = 'disk' AND json_extract(m.value, '\$.instance') = 'C:'")" \
    "used_pct:%,free:B"
expect_ok "a service that is not there counts as not running" sh -c "echo '$(summary services)' | grep -q 'not running: NoSuchService'"
expect_eq "a store of certificates is read" "$(db "SELECT json_array_length(s.metrics) > 0 FROM check_states s JOIN checks c ON c.id = s.check_id WHERE c.name = 'certificates'")" 1
expect_eq "what the node is made of is collected" "$(state cmdb)" 0
host_id=$(db "SELECT id FROM hosts")
detail=$(admin cmdb.get "{\"host_id\": \"$host_id\"}")
expect_eq "its packages, from the registry" "$(get "$detail" 'a["data"]["hardware"]["package_manager"]')" registry
expect_ok "some of them ($(get "$detail" 'len(a["data"]["package_list"])'))" test "$(get "$detail" 'len(a["data"]["package_list"]) > 0')" = True
expect_ok "its services, sshd running ($(get "$detail" '[s for s in a["data"]["service_list"] if s["name"] == "sshd"]'))" \
    test "$(get "$detail" '[s["state"] for s in a["data"]["service_list"] if s["name"] == "sshd"]')" = "['running']"
expect_ok "its processors, memory and disks" test \
    "$(get "$detail" 'all((a["data"]["hardware"]["cpus"], a["data"]["hardware"]["memory"], a["data"]["hardware"]["disks"]))')" = True
expect_ok "and an address" test "$(get "$detail" 'any(n["addresses"] for n in a["data"]["hardware"]["interfaces"])')" = True
echo "  $(get "$detail" 'a["data"]["hardware"]["vendor"], a["data"]["hardware"]["model"], a["data"]["hardware"]["virtual"], a["data"]["hardware"]["cpu_model"]')"
expect_ok "Windows Update is searched over SSH, without become ($(summary updates))" sh -c "echo '$(summary updates)' | grep -q '(Windows Update)'"
cycle=$(db "SELECT id FROM runs WHERE kind = 'check' AND status = 'successful' AND json_extract(options, '\$.slow') IS NOT 1 ORDER BY created_at LIMIT 1")
python3 - "/var/lib/cockpit-fleet/runs/$cycle/events.jsonl" <<'PY'
import json, sys
events = [json.loads(line) for line in open(sys.argv[1])]
start = next(e["ts"] for e in events if e["event"] == "task_start")
done = next(e for e in events if e["event"] == "host_ok")
print(f"  eight checks in one task: {done['ts'] - start:.1f} s")
PY

# net_probe from the node: the action runs win_net_probe where the shell is
# PowerShell. A /27 around the node, which a scan may take (it is attached to
# the controller), so that the controller is on the node's segment.
around=$(python3 -c "import ipaddress, sys; print(ipaddress.ip_network(sys.argv[1] + '/27', strict=False))" "$IT_WIN_HOST")
me=$(python3 -c "
import socket, sys
s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM); s.connect((sys.argv[1], 9)); print(s.getsockname()[0])" "$IT_WIN_HOST")
got=$(admin run.adhoc "{\"inventory_id\": \"$inventory_id\", \"limit\": \"all\", \"machine_credential_id\": \"$cred_id\", \"module\": \"lineadicomando.fleet.net_probe\", \"args\": {\"subnet\": \"$around\"}}")
run=$(get "$got" "a['data']['id']")
expect_run "net_probe runs on the Windows node ($around)" "$run" 180 successful
found=$(python3 - "/var/lib/cockpit-fleet/runs/$run/events.jsonl" "$me" <<'PY'
import json, sys
for line in open(sys.argv[1]):
    event = json.loads(line)
    if event.get("event") == "host_ok":
        probe = event["result"]["net_probe"]
        mine = [h for h in probe["hosts"] if h["address"] == sys.argv[2]]
        print(len(probe["hosts"]), bool(mine and mine[0]["mac"]), sorted(mine[0]["seen"]) if mine else [])
PY
)
echo "      | hosts found by the node, the controller with a MAC address, how: $found"
expect_ok "the node finds the controller on its segment, with its MAC address" \
    sh -c "echo '$found' | grep -q ' True '"

# processes on the node: the action runs win_processes where the shell is
# PowerShell. A task that waits (ping counts seconds) is seen, with its
# PowerShell under sshd; the module's own is not.
busy=$(get "$(admin run.adhoc "{\"inventory_id\": \"$inventory_id\", \"limit\": \"all\", \"machine_credential_id\": \"$cred_id\", \"module\": \"ansible.windows.win_command\", \"free_form\": \"ping -n 60 127.0.0.1\"}")" "a['data']['id']")
sleep 15
got=$(admin run.adhoc "{\"inventory_id\": \"$inventory_id\", \"limit\": \"all\", \"machine_credential_id\": \"$cred_id\", \"module\": \"lineadicomando.fleet.processes\", \"args\": {\"ansible\": true, \"interval\": 0.5}}")
run=$(get "$got" "a['data']['id']")
expect_run "processes runs on the Windows node" "$run" 180 successful
seen=$(python3 - "/var/lib/cockpit-fleet/runs/$run/events.jsonl" <<'PY'
import json, sys
for line in open(sys.argv[1]):
    event = json.loads(line)
    if event.get("event") == "host_ok":
        rows = event["result"]["processes"]
        ping = [row for row in rows if row["name"].lower() == "ping.exe"]
        full = bool(ping) and all(ping[0][key] is not None for key in ("ppid", "user", "cpu", "memory", "started", "command"))
        print(sorted({row["name"] for row in rows}), "ping" if ping else "no-ping", "full" if full else "partial", event["result"]["matched"])
PY
)
echo "      | the processes of Ansible's tasks: $seen"
expect_eq "the task that waits is seen, with every field" \
    "$(echo "$seen" | grep -o 'ping full')" "ping full"
admin run.cancel "{\"id\": \"$busy\"}" >/dev/null
got=$(admin run.adhoc "{\"inventory_id\": \"$inventory_id\", \"limit\": \"all\", \"machine_credential_id\": \"$cred_id\", \"module\": \"lineadicomando.fleet.processes\", \"args\": {\"name\": \"SSHD\", \"limit\": 3}}")
run=$(get "$got" "a['data']['id']")
expect_run "processes by name on the Windows node" "$run" 180 successful
expect_eq "only sshd, at most three" "$(python3 - "/var/lib/cockpit-fleet/runs/$run/events.jsonl" <<'PY'
import json, sys
for line in open(sys.argv[1]):
    event = json.loads(line)
    if event.get("event") == "host_ok":
        rows = event["result"]["processes"]
        print(bool(rows) and len(rows) <= 3 and all(row["name"].lower() == "sshd.exe" for row in rows))
PY
)" True

finish
