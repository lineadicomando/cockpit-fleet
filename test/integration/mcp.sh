#!/bin/sh
# fleet-mcp: the backend as tools for an agent, under the role of the user who
# starts it and the ceiling of config.toml. Talks to it as an MCP client would,
# on its standard input and output, and over ssh with a key that can do nothing
# else.
# It DELETES the database, the runs and the projects: set IT_WIPE=yes to accept.
set -u
. "$(dirname "$0")/lib.sh"
require_root
require_wipe
MCP=/usr/libexec/cockpit-fleet/fleet-mcp
SRC=/srv/fleet-it

wipe
KEYS=$(mktemp -d)
# The ssh login leaves a session of the test account: without ending it the
# account cannot be removed.
cleanup() { loginctl terminate-user itoperator 2>/dev/null && sleep 2; wipe; rm -rf "$KEYS"; }
trap cleanup EXIT
prepare

# mcp USER MESSAGE...: the answers of fleet-mcp, started by that user (with
# --profile PROFILE and --session SESSION when set), to an initialize followed by these JSON-RPC
# messages, one per line.
PROFILE=
SESSION=
mcp() {
    user=$1; shift
    {
        printf '%s\n' '{"jsonrpc":"2.0","id":0,"method":"initialize","params":{"protocolVersion":"2025-06-18","clientInfo":{"name":"it-client","version":"1"}}}'
        printf '%s\n' '{"jsonrpc":"2.0","method":"notifications/initialized"}'
        for message in "$@"; do printf '%s\n' "$message"; done
    } | sudo -u "$user" "$MCP" ${PROFILE:+--profile "$PROFILE"} ${SESSION:+--session "$SESSION"} 2>&1
}
# answer TEXT ID EXPRESSION: python EXPRESSION on the answer "a" with that id
answer() {
    printf '%s\n' "$1" | python3 -c "
import json, sys
for line in sys.stdin:
    try:
        a = json.loads(line)
    except ValueError:
        continue
    if a.get('id') == $2:
        print($3)" 2>/dev/null
}
call() {  # call ID TOOL ARGUMENTS-JSON: a tools/call message
    printf '{"jsonrpc":"2.0","id":%s,"method":"tools/call","params":{"name":"%s","arguments":%s}}' "$1" "$2" "$3"
}
LIST='{"jsonrpc":"2.0","id":1,"method":"tools/list"}'

mkdir -p "$SRC/site"
cat > "$SRC/site/site.yml" <<'YAML'
- hosts: all
  gather_facts: false
  tasks:
    - ansible.builtin.copy:
        content: "{{ greeting }}"
        dest: /tmp/fleet-it-marker
        mode: "0644"
    - ansible.builtin.command: /bin/false
      when: break_it | default(false) | bool
YAML
chmod -R a+rX "$SRC"
project_id=$(get "$(admin project.create "{\"name\": \"site\", \"kind\": \"local\", \"path\": \"$SRC/site\"}")" 'a["data"]["id"]')
inventory_id=$(get "$(admin inventory.create '{"name": "self", "kind": "managed", "format": "ini", "content": "self ansible_connection=local\n"}')" 'a["data"]["id"]')
template_id=$(get "$(admin template.create "{\"name\": \"Say hello\", \"project_id\": \"$project_id\", \"playbook\": \"site.yml\", \"inventory_id\": \"$inventory_id\", \"survey\": [{\"name\": \"greeting\", \"type\": \"text\", \"required\": true}, {\"name\": \"break_it\", \"type\": \"boolean\"}]}")" 'a["data"]["id"]')
admin template.create "{\"name\": \"Needs a secret\", \"project_id\": \"$project_id\", \"playbook\": \"site.yml\", \"inventory_id\": \"$inventory_id\", \"survey\": [{\"name\": \"token\", \"type\": \"secret\", \"required\": true}]}" > /dev/null
tool="launch_say_hello_$(printf '%s' "$template_id" | tail -c 6)"

# --- off by default ---------------------------------------------------------------
out=$(mcp itoperator "$LIST")
expect_eq "the handshake works without the backend" "$(answer "$out" 0 'a["result"]["serverInfo"]["name"]')" cockpit-fleet
expect_eq "no tool while agents are not enabled" "$(answer "$out" 1 '"not enabled" in a["error"]["message"]')" True
out=$(mcp itoperator "$(call 2 run_list '{}')")
expect_eq "and no call" "$(answer "$out" 2 'a["result"]["isError"]')" True
expect_eq "the attempt is in the audit log, with where it came from" \
    "$(get "$(admin audit.list)" '[(e["command"], e["outcome"], e["via"]) for e in a["data"]["entries"] if e["via"]][0]')" "('mcp.tools', 'denied', 'mcp:it-client')"

# --- enabled, with the ceiling at operator -----------------------------------------
printf '[mcp]\nenabled = true\nmax_role = "operator"\n' >> "$CONFIG"
out=$(mcp itoperator "$LIST")
names=$(answer "$out" 1 '" ".join(sorted(t["name"] for t in a["result"]["tools"]))')
case " $names " in *" run_result run_start "*) pass "an operator's agent gets the operator's tools" ;; *) fail "an operator's agent gets the operator's tools: $names" ;; esac
case " $names " in *" $tool "*) pass "a template is a tool" ;; *) fail "a template is a tool: $names" ;; esac
case " $names " in *" credential_create "*|*" run_adhoc "*|*" file_write "*|*launch_needs_a_secret*) fail "an operator's agent is offered too much: $names" ;; *) pass "no admin tool, and no template that needs a secret" ;; esac
expect_eq "the template's questions are the tool's parameters" \
    "$(answer "$out" 1 '[t["inputSchema"]["properties"]["answers"]["required"] for t in a["result"]["tools"] if t["name"] == "'"$tool"'"][0]')" "['greeting']"
out=$(mcp itadmin "$LIST")
expect_eq "an administrator's agent is held to the ceiling" \
    "$(answer "$out" 1 'any(t["name"] in ("credential_create", "run_adhoc") for t in a["result"]["tools"])')" False

# --- launch a template as a tool, read how it went ---------------------------------
out=$(mcp itoperator "$(call 2 "$tool" '{"answers": {"greeting": "hello from an agent"}}')")
run_id=$(answer "$out" 2 'a["result"]["structuredContent"]["id"]')
expect_run "an agent launches a template" "$run_id" 90 successful
expect_eq "with its answers" "$(get "$(admin run.get "{\"id\": \"$run_id\"}")" 'a["data"]["options"]["answers"]["greeting"]')" "hello from an agent"
out=$(mcp itoperator "$(call 3 run_result "{\"id\": \"$run_id\", \"wait\": 30}")")
expect_eq "run_result says how it went, by host and by task" \
    "$(answer "$out" 3 '(lambda r: (r["done"], r["status"], r["stats"]["self"]["changed"], [t["changed"] for t in r["tasks"]]))(a["result"]["structuredContent"])')" "(True, 'successful', 1, [1, 0])"
out=$(mcp itoperator "$(call 2 "$tool" '{"answers": {"greeting": "x", "break_it": true}}')" )
run_id=$(answer "$out" 2 'a["result"]["structuredContent"]["id"]')
out=$(mcp itoperator "$(call 3 run_result "{\"id\": \"$run_id\", \"wait\": 50}")")
expect_eq "a failure is told with what the node said" \
    "$(answer "$out" 3 '(lambda r: (r["status"], r["tasks"][-1]["failed"], "self" in r["tasks"][-1]["problems"]))(a["result"]["structuredContent"])')" "('failed', 1, True)"
expect_eq "the launch is recorded as the user's, through the agent" \
    "$(get "$(admin audit.list)" '[(e["user"], e["outcome"], e["via"]) for e in a["data"]["entries"] if e["command"] == "run.start"][0]')" "('itoperator', 'ok', 'mcp:it-client')"
expect_ok "and is in the journal with FLEET_VIA and the profile" sh -c "journalctl -t cockpit-fleet FLEET_VIA=mcp:it-client FLEET_COMMAND=run.start --since -5min -o cat | grep -q 'itoperator via mcp:it-client (assisted) run.start: ok'"

# --- what an agent cannot do --------------------------------------------------------
out=$(mcp itoperator "$(call 2 "$tool" '{"answers": {"greeting": "x"}, "template_id": "other", "via": "interface"}')")
expect_eq "a tool's own parameters cannot be replaced" "$(answer "$out" 2 'a["result"]["isError"]')" False
out=$(mcp itadmin "$(call 2 credential_create '{"name": "x", "kind": "vault"}')")
expect_eq "an admin tool is refused under the ceiling" "$(answer "$out" 2 'a["error"]["code"] if "error" in a else a["result"]["isError"]')" -32602
out=$(printf '%s' '{"name": "x", "kind": "vault", "via": "mcp:it-client"}' | sudo -u itadmin sudo -n -u cockpit-fleet "$FLEETCTL" credential.create)
expect_eq "also when asked of fleetctl directly" "$(get "$out" 'a["error"]["code"]')" forbidden
expect_eq "and the refusal is in the audit log" \
    "$(get "$(admin audit.list)" '[(e["user"], e["role"], e["outcome"], e["via"]) for e in a["data"]["entries"] if e["command"] == "credential.create"][0]')" "('itadmin', 'operator', 'denied', 'mcp:it-client')"
out=$(mcp itoperator "$LIST" "$(call 2 run_log "{\"id\": \"$run_id\"}")" "$(call 3 config_export '{}')" "$(call 4 credential_list '{}')")
if printf '%s' "$out" | grep -qi 'ciphertext\|BEGIN OPENSSH\|\.cred"'; then fail "a secret is in an answer"; else pass "no secret in the answers"; fi
expect_eq "there is no tool for secrets" "$(answer "$out" 1 'any("secret" in t["name"] for t in a["result"]["tools"])')" False

# --- raising the ceiling, and the profiles of the assistant ------------------------
sed -i 's/^max_role = "operator"$/max_role = "admin"/' "$CONFIG"
ADHOC="{\"inventory_id\": \"$inventory_id\", \"limit\": \"all\", \"module\": \"ansible.builtin.command\", \"free_form\": \"id -un\"}"
PING="{\"inventory_id\": \"$inventory_id\", \"limit\": \"all\", \"module\": \"ansible.builtin.ping\"}"
out=$(mcp itadmin "$LIST" "$(call 2 run_adhoc "$ADHOC")")
expect_eq "with the ceiling at admin, the default profile still gives no ad-hoc command" \
    "$(answer "$out" 1 'any(t["name"] in ("run_adhoc", "credential_create") for t in a["result"]["tools"])')" False
expect_eq "nor does a call that names it" "$(answer "$out" 2 'a["error"]["code"] if "error" in a else a["result"]["isError"]')" -32602
printf '[chat]\nprofiles = ["assisted", "diagnostic", "administrator", "autonomous"]\nautonomous_runs = 1\nautonomous_writes = 1\n' >> "$CONFIG"
PROFILE=diagnostic
out=$(mcp itadmin "$LIST" "$(call 2 run_adhoc "$ADHOC")" "$(call 3 run_adhoc "$PING")")
expect_eq "in the profile diagnostic, ad-hoc commands of modules that change nothing" \
    "$(answer "$out" 1 '[t["inputSchema"]["properties"]["module"]["enum"][0] for t in a["result"]["tools"] if t["name"] == "run_adhoc"]')" "['ansible.builtin.ping']"
expect_eq "any other module is refused" "$(answer "$out" 2 'a["result"]["isError"]')" True
expect_run "a ping runs" "$(answer "$out" 3 'a["result"]["structuredContent"]["id"]')" 90 successful
expect_eq "the profile is in the audit log" \
    "$(get "$(admin audit.list)" '[(e["command"], e["outcome"], e["profile"]) for e in a["data"]["entries"] if e["command"] == "run.adhoc"][:2]')" \
    "[('run.adhoc', 'ok', 'diagnostic'), ('run.adhoc', 'denied', 'diagnostic')]"
PROFILE=administrator
out=$(mcp itadmin "$LIST" "$(call 2 run_adhoc "$ADHOC")")
expect_eq "in the profile administrator, ad-hoc commands are a tool" "$(answer "$out" 1 'any(t["name"] == "run_adhoc" for t in a["result"]["tools"])')" True
adhoc_run=$(answer "$out" 2 'a["result"]["structuredContent"]["id"]')
expect_eq "an agent's ad-hoc command waits for its person to confirm it" \
    "$(get "$(admin run.get "{\"id\": \"$adhoc_run\"}")" 'a["data"]["status"], a["data"]["approval"]["mode"]')" "pending_approval confirm"
out=$(mcp itadmin "$(call 2 run_result "{\"id\": \"$adhoc_run\", \"wait\": 5}")" "$(call 3 approval_approve "{\"id\": \"$adhoc_run\"}")")
expect_eq "the agent reads that it is not done" "$(answer "$out" 2 'a["result"]["structuredContent"]["done"]')" False
expect_eq "and has no tool to confirm it" "$(answer "$out" 3 'a["error"]["code"] if "error" in a else a["result"]["isError"]')" -32602
expect_eq "the person confirms it" "$(get "$(admin approval.approve "{\"id\": \"$adhoc_run\"}")" 'a["data"]["approval"]["decided_by"]')" itadmin
expect_run "and it runs" "$adhoc_run" 90 successful
# Drafts: what an agent writes in a project written in Fleet waits for a person.
managed=$(get "$(admin project.create '{"name": "drafted", "kind": "managed"}')" 'a["data"]["id"]')
admin file.write "{\"id\": \"$managed\", \"path\": \"site.yml\", \"content\": \"- hosts: all\\n  tasks: []\\n\", \"expected\": \"\"}" > /dev/null
main_sha=$(get "$(admin file.read "{\"id\": \"$managed\", \"path\": \"site.yml\"}")" 'a["data"]["sha256"]')
out=$(mcp itadmin "$(call 2 file_write "{\"id\": \"$managed\", \"path\": \"agent.yml\", \"content\": \"- hosts: all\\n  gather_facts: false\\n  tasks: []\\n\", \"expected\": \"\"}")" \
    "$(call 3 draft_merge "{\"id\": \"$managed\", \"draft\": \"x\", \"revision\": \"x\"}")")
draft=$(answer "$out" 2 'a["result"]["structuredContent"]["draft"]')
expect_eq "a file an agent writes goes to a draft of its session" "$(printf '%s' "$draft" | grep -c '^[0-9a-f]\{16\}$')" 1
expect_eq "which it has no tool to merge" "$(answer "$out" 3 'a["error"]["code"] if "error" in a else a["result"]["isError"]')" -32602
expect_eq "main does not have it" \
    "$(get "$(admin file.list "{\"id\": \"$managed\"}")" '[f["path"] for f in a["data"]["files"]]')" "['site.yml']"
expect_eq "the person sees the draft" \
    "$(get "$(admin draft.list)" '[(d["name"], d["draft"], d["changes"], d["conflicts"]) for d in a["data"]["drafts"]]')" \
    "[('drafted', '$draft', 1, 0)]"
diff=$(admin draft.diff "{\"id\": \"$managed\", \"draft\": \"$draft\"}")
check_run=$(get "$diff" '[c["run_id"] for c in a["data"]["checks"] if c["path"] == "agent.yml"][0]')
expect_run "the playbook of the draft is checked" "$check_run" 90 successful
expect_eq "what it changes, against what was reviewed" \
    "$(get "$diff" '[(c["path"], c["status"]) for c in a["data"]["changes"]], "+  gather_facts: false" in a["data"]["text"]')" \
    "[('agent.yml', 'added')] True"
revision=$(get "$diff" 'a["data"]["revision"]')
expect_eq "a revision other than the one reviewed is refused" \
    "$(get "$(admin draft.merge "{\"id\": \"$managed\", \"draft\": \"$draft\", \"revision\": \"$main_sha\"}")" 'a["error"]["code"]')" conflict
expect_eq "the person merges it, and the draft goes" \
    "$(get "$(admin draft.merge "{\"id\": \"$managed\", \"draft\": \"$draft\", \"revision\": \"$revision\"}")" 'a["data"]["left"], a["data"]["discarded"]')" "0 True"
expect_eq "main has it now" \
    "$(get "$(admin file.list "{\"id\": \"$managed\"}")" 'sorted(f["path"] for f in a["data"]["files"])')" "['agent.yml', 'site.yml']"
expect_eq "the merge is the person's, in the audit log" \
    "$(get "$(admin audit.list)" '[(e["user"], e["outcome"], e["via"]) for e in a["data"]["entries"] if e["command"] == "draft.merge"][0]')" \
    "('itadmin', 'ok', '')"
out=$(mcp itadmin "$(call 2 file_write "{\"id\": \"$managed\", \"path\": \"site.yml\", \"content\": \"- hosts: web\\n  tasks: []\\n\", \"expected\": \"$main_sha\"}")")
draft=$(answer "$out" 2 'a["result"]["structuredContent"]["draft"]')
admin file.write "{\"id\": \"$managed\", \"path\": \"site.yml\", \"content\": \"- hosts: db\\n  tasks: []\\n\", \"expected\": \"$main_sha\"}" > /dev/null
diff=$(admin draft.diff "{\"id\": \"$managed\", \"draft\": \"$draft\"}")
expect_eq "a file changed in main too is a conflict" "$(get "$diff" '[c["conflict"] for c in a["data"]["changes"]]')" "[True]"
expect_eq "which is not merged" \
    "$(get "$(admin draft.merge "{\"id\": \"$managed\", \"draft\": \"$draft\", \"revision\": \"$(get "$diff" 'a["data"]["revision"]')\"}")" 'a["error"]["code"]')" conflict
admin draft.discard "{\"id\": \"$managed\", \"draft\": \"$draft\"}" > /dev/null
expect_eq "a draft discarded is gone, main as the person left it" \
    "$(get "$(admin draft.list)" 'len(a["data"]["drafts"])') $(get "$(admin file.read "{\"id\": \"$managed\", \"path\": \"site.yml\"}")" '"hosts: db" in a["data"]["content"]')" "0 True"
out=$(mcp itoperator "$LIST")
expect_eq "the profile administrator is not an operator's" "$(answer "$out" 1 '"error" in a or a["result"].get("isError", False) or not any(t["name"] == "run_adhoc" for t in a["result"]["tools"])')" True
expect_eq "and its refusal is in the audit log" \
    "$(get "$(admin audit.list)" '[(e["user"], e["detail"]) for e in a["data"]["entries"] if e["command"] == "mcp.tools" and e["user"] == "itoperator" and e["outcome"] == "denied"][0]')" \
    "('itoperator', 'profile administrator needs the role admin')"
PROFILE=autonomous
out=$(mcp itoperator "$(call 2 "$tool" '{"answers": {"greeting": "a"}}')" "$(call 3 "$tool" '{"answers": {"greeting": "b"}}')" "$(call 4 state_ack '{"host_id": "x", "check_id": "y"}')")
expect_eq "an autonomous agent launches as many runs as a session may" "$(answer "$out" 2 'a["result"]["isError"]')" False
expect_eq "and no more" "$(answer "$out" 3 '"as many runs as" in a["result"]["content"][0]["text"]')" True
expect_eq "it does not silence a problem" "$(answer "$out" 4 '"does not silence" in a["result"]["content"][0]["text"]')" True
expect_eq "the count is by session, in the audit log" \
    "$(get "$(admin audit.list)" 'len({e["session"] for e in a["data"]["entries"] if (e["profile"], e["mode"]) == ("assisted", "autonomous") and e["command"] == "run.start"})')" 1
# A session the chat page names: it follows it, allows more, and cancels its runs.
SESSION=0123456789abcdef
out=$(mcp itoperator "$(call 2 "$tool" '{"answers": {"greeting": "d"}}')" "$(call 3 "$tool" '{"answers": {"greeting": "e"}}')")
expect_eq "a session named by the page is the one counted" \
    "$(answer "$out" 2 'a["result"]["isError"]') $(answer "$out" 3 '"allow more from the chat page" in a["result"]["content"][0]["text"]')" "False True"
expect_eq "the page sees what it launched" \
    "$(get "$(ctl itoperator chat.session "{\"session\": \"$SESSION\"}")" '(a["data"]["launched"], a["data"]["allowed"])')" "(1, 1)"
expect_eq "an agent cannot allow itself more" \
    "$(get "$(ctl itoperator chat.grant_runs "{\"session\": \"$SESSION\", \"runs\": 9, \"via\": \"mcp:x\"}")" 'a["error"]["code"]')" forbidden
expect_eq "the person allows one more" \
    "$(get "$(ctl itoperator chat.grant_runs "{\"session\": \"$SESSION\", \"runs\": 1}")" 'a["data"]["allowed"]')" 2
out=$(mcp itoperator "$(call 2 "$tool" '{"answers": {"greeting": "f"}}')")
expect_eq "and the agent goes on" "$(answer "$out" 2 'a["result"]["isError"]')" False
expect_eq "the runs chosen for the conversation replace config.toml's, and what was allowed adds to them" \
    "$(get "$(ctl itoperator chat.limit_runs "{\"session\": \"$SESSION\", \"runs\": 2}")" 'a["data"]["allowed"]')" 3
out=$(mcp itoperator "$(call 2 "$tool" '{"answers": {"greeting": "g"}}')" "$(call 3 "$tool" '{"answers": {"greeting": "h"}}')")
expect_eq "so the agent launches one more, and no more" \
    "$(answer "$out" 2 'a["result"]["isError"]') $(answer "$out" 3 '"as many runs as it may: 3" in a["result"]["content"][0]["text"]')" "False True"
expect_eq "its runs carry the session" "$(db "SELECT count(*) FROM runs WHERE session = '$SESSION'")" 3
expect_eq "the person stops everything" \
    "$(get "$(ctl itoperator chat.cancel_runs "{\"session\": \"$SESSION\"}")" 'a["ok"]') $(get "$(ctl itoperator chat.session "{\"session\": \"$SESSION\"}")" 'a["data"]["not_ended"]')" "True []"
SESSION=
expect_eq "a maintenance window opens on the inventory" \
    "$(get "$(admin maintenance.create "{\"inventory_id\": \"$inventory_id\", \"group\": \"all\", \"ends_at\": $(( $(date +%s) + 600 ))}")" 'a["ok"]')" True
out=$(mcp itoperator "$(call 2 "$tool" '{"answers": {"greeting": "c"}}')")
expect_eq "another session counts on its own, and launches nothing on an inventory in maintenance" \
    "$(answer "$out" 2 '"in maintenance" in a["result"]["content"][0]["text"]')" True
# The documents: written, read and searched by an agent, its writes bounded when autonomous.
PROFILE=assisted
out=$(mcp itoperator "$LIST" "$(call 2 doc_write '{"path": "reports/it.md", "content": "# Report\n\nweb01 rebooted.\n"}')" \
    "$(call 3 doc_search '{"query": "web01"}')" "$(call 4 doc_read '{"path": "reports/it.md"}')")
expect_eq "the documents are tools, a search one that only reads" \
    "$(answer "$out" 1 'sorted((t["name"], t["annotations"]["readOnlyHint"]) for t in a["result"]["tools"] if t["name"] in ("doc_search", "doc_delete"))')" \
    "[('doc_delete', False), ('doc_search', True)]"
expect_eq "an agent writes a document" "$(answer "$out" 2 'a["result"]["isError"]')" False
expect_eq "and finds it" "$(answer "$out" 3 '"reports/it.md" in a["result"]["content"][0]["text"]')" True
expect_eq "and reads it" "$(answer "$out" 4 '"web01 rebooted" in a["result"]["content"][0]["text"]')" True
expect_eq "its write is the person's in the history, through an agent in the audit log" \
    "$(get "$(ctl itoperator doc.history)" 'a["data"]["commits"][0]["author"]') $(get "$(admin audit.list)" '[e["via"] for e in a["data"]["entries"] if e["command"] == "doc.write"][0]')" \
    "itoperator mcp:it-client"
expect_eq "and the history says the agent made it, beside the person" \
    "$(get "$(ctl itoperator doc.history)" 'a["data"]["commits"][0]["agent"]')" "mcp:it-client (assisted)"
# The help of fleet, for an agent to tell a person, runs nothing.
out=$(mcp itoperator "$LIST" "$(call 2 terminal_help '{}')" "$(call 3 terminal_help '{"topic": "launch"}')" "$(call 4 terminal_help '{"topic": "draft merge"}')")
expect_eq "the help of fleet is a tool that only reads" \
    "$(answer "$out" 1 '[t["annotations"]["readOnlyHint"] for t in a["result"]["tools"] if t["name"] == "terminal_help"]')" "[True]"
expect_eq "it says what fleet has" "$(answer "$out" 2 '"  store: " in a["result"]["structuredContent"]["text"]')" True
expect_eq "the options of a shortcut, as a person reads them" \
    "$(answer "$out" 3 'a["result"]["structuredContent"]["text"]')" "$(sudo -u itoperator fleet help launch)"
expect_eq "and what another role does" "$(answer "$out" 4 '"Role: admin" in a["result"]["structuredContent"]["text"]')" True
# A skill the agent writes in the documents waits for a person.
out=$(mcp itoperator "$LIST" "$(call 2 doc_write '{"path": "skills/it-skill/SKILL.md", "content": "---\nname: it-skill\ndescription: When a test asks for it.\n---\n\nDo it.\n"}')" \
    "$(call 3 skill_list '{}')" "$(call 4 skill_read '{"source": "documents", "name": "it-skill"}')")
expect_eq "an agent writes a skill" "$(answer "$out" 2 'a["result"]["isError"]')" False
expect_eq "which is not among its skills, but waits" \
    "$(answer "$out" 3 '[(k, [s["name"] for s in v if s["source"] == "documents"]) for k, v in sorted(__import__("json").loads(a["result"]["content"][0]["text"]).items())]')" \
    "[('skills', []), ('waiting', ['it-skill'])]"
expect_eq "nor read as one" "$(answer "$out" 4 '"waits for a person" in a["result"]["content"][0]["text"]')" True
expect_eq "and it has no tool to approve it" "$(answer "$out" 1 'any(t["name"] == "skill_approve" for t in a["result"]["tools"])')" False
waiting=$(ctl itoperator skill.list)
revision=$(get "$waiting" '[w["revision"] for w in a["data"]["waiting"] if w["name"] == "it-skill"][0]')
expect_eq "nor may it approve it through fleetctl" \
    "$(get "$(ctl itoperator skill.approve "{\"name\": \"it-skill\", \"revision\": \"$revision\", \"via\": \"mcp:it-client\"}")" 'a["error"]["code"]')" forbidden
expect_eq "a person approves it" \
    "$(get "$(ctl itoperator skill.approve "{\"name\": \"it-skill\", \"revision\": \"$revision\"}")" 'a["ok"]')" True
expect_eq "then it is a skill, and the approval is in the history" \
    "$(get "$(ctl itoperator skill.list)" '[s["source"] for s in a["data"]["skills"] if s["name"] == "it-skill"]') $(get "$(ctl itoperator doc.history)" 'a["data"]["commits"][0]["subject"]')" \
    "['documents'] Approve the skill it-skill"
expect_eq "the text is the service's, in the history of the documents" \
    "$(stat -c %U /var/lib/cockpit-fleet/documents/reports/it.md) $(sudo -u cockpit-fleet git --git-dir=/var/lib/cockpit-fleet/documents.git ls-files | grep "^reports/")" \
    "cockpit-fleet reports/it.md"
PROFILE=autonomous
out=$(mcp itoperator "$(call 2 doc_write '{"path": "a.md", "content": "a"}')" "$(call 3 doc_write '{"path": "b.md", "content": "b"}')")
expect_eq "an autonomous agent changes the documents as many times as a session may, and no more" \
    "$(answer "$out" 2 'a["result"]["isError"]') $(answer "$out" 3 '"as many times as it may" in a["result"]["content"][0]["text"]')" "False True"
PROFILE=observer
out=$(mcp itadmin "$LIST")
expect_eq "a profile not enabled gives nothing" "$(answer "$out" 1 '"not enabled" in a["error"]["message"]')" True
PROFILE=

# --- over ssh, with a key that reaches fleet-mcp and nothing else ----------------------
ssh-keygen -q -t ed25519 -N '' -f "$KEYS/agent"
home=$(getent passwd itoperator | cut -d: -f6)
install -d -m 700 -o itoperator -g itoperator "$home/.ssh"
printf 'restrict,command="%s" %s\n' "$MCP" "$(cat "$KEYS/agent.pub")" > "$home/.ssh/authorized_keys"
chown itoperator:itoperator "$home/.ssh/authorized_keys"; chmod 600 "$home/.ssh/authorized_keys"
over_ssh() {  # over_ssh COMMAND: what that key gets when it asks for COMMAND
    ssh -i "$KEYS/agent" -o IdentitiesOnly=yes -o BatchMode=yes -o StrictHostKeyChecking=no \
        -o UserKnownHostsFile=/dev/null -o LogLevel=ERROR itoperator@127.0.0.1 "$1" 2>&1
}
out=$(printf '%s\n%s\n' '{"jsonrpc":"2.0","id":0,"method":"initialize","params":{"clientInfo":{"name":"over-ssh"}}}' "$LIST" | over_ssh "$MCP")
expect_eq "an agent reaches its tools over ssh" "$(answer "$out" 1 'any(t["name"] == "run_start" for t in a["result"]["tools"])')" True
out=$(printf '%s\n' '{"jsonrpc":"2.0","id":7,"method":"ping"}' | over_ssh "id; cat /etc/passwd")
expect_eq "whatever that key asks for, it gets fleet-mcp" "$(answer "$out" 7 'a["result"]')" "{}"
if printf '%s' "$out" | grep -q 'uid=\|root:'; then fail "the key ran a command of its own"; else pass "the key runs no command of its own"; fi

finish
