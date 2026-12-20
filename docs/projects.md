# Writing a project

A project is a tree of ordinary Ansible: playbooks, roles, inventories,
variables. What runs with `ansible-playbook` at a terminal runs here, and a
project written for cockpit-fleet should still run there. This guide is
for whoever writes one: what a run is given, where each kind of variable
belongs, and what the controller adds that a playbook can use (the store,
workflows that pass data on, checks, the assistant's skills). How a project
is created and kept (git, a directory of the controller, the editor of the
page, an archive): [install.md](install.md), "First steps"; how it is
built: [architecture/projects.md](architecture/projects.md).

## The layout

Nothing is required but a playbook. A project that uses what follows
looks like this:

```
site.yaml                    playbooks, at the top or in a directory
playbooks/patch.yaml
roles/common/…
group_vars/all.yaml          defaults of the project (beside the playbooks)
inventories/lab/hosts.yaml   inventories, if the project brings its own
inventories/lab/group_vars/
requirements.yaml            collections from Galaxy
ansible.cfg                  only some keys are kept (below)
.fleet/skills/NAME/SKILL.md  what the assistant should know of the project
tools/                       scripts for a terminal, not for runs
```

The page's starters (a Linux and a Windows project) begin with this shape:
`site.yaml` through a role `common`, `ping.yaml`, variables by group.

## What a run is given

Each run works on a copy of the project, without `.git`, in a sandbox
under an unprivileged account ([security.md](security.md)). So:

- **Collections.** The first of `collections/requirements.yml`,
  `collections/requirements.yaml`, `requirements.yml`, `requirements.yaml`
  is installed when the project is fetched, uploaded or saved, from public
  sources only (servers named in `ansible.cfg` are dropped). A run is
  refused while they are missing; "Install collections" in the project's
  menu installs them again (a requirement may name a branch). What the
  project carries in its own `collections/` wins. The collection
  `lineadicomando.fleet` comes with the package: a project needs nothing
  to use it.
- **`ansible.cfg`** is not used as it is: a run gets one with these keys
  only, the rest dropped:

  | Section | Keys |
  |---|---|
  | `[defaults]` | `roles_path`, `collections_path` (only paths inside the project), `gathering`, `timeout`, `remote_user`, `interpreter_python`, `display_skipped_hosts`, `deprecation_warnings`, `any_errors_fatal`, `error_on_undefined_vars`, `jinja2_native` |
  | `[ssh_connection]` | `pipelining` |
  | `[privilege_escalation]` | `become`, `become_method`, `become_user` |

  No plugins from elsewhere, no vault password file, no relaxed host key
  checking: credentials, vault passwords and trusted host keys come from
  the controller.
- **Hosts** are reached only if their key is trusted (Host keys); Windows
  nodes over SSH ([the variables they need](#windows-nodes)).
- **MCP servers** a project carries are never started: they would run
  Ansible outside the sandbox. The assistant drives the project through its
  templates and skills instead ([below](#for-the-assistant)).

## Variables

A run takes variables from the project, as Ansible does, and from the
controller, as extra variables, which win over anything in the project
(`group_vars`, role defaults and vars, `set_fact`). In order, a later one
winning by top-level name:

| | From | Set by |
|---|---|---|
| 1 | `fleet_store`, the path of the store ([below](#files-the-store)) | the controller |
| 2 | the sets of variables of the inventory | an administrator |
| 3 | the sets of the template, then the template's extra variables | an administrator |
| 4 | the sets of the workflow, then its extra variables (a step of a workflow) | an administrator |
| 5 | the answers to the survey | whoever launches |
| 6 | what earlier steps of a workflow passed on | the playbooks |

An ad-hoc command and a check take the inventory's sets alone.

Where each belongs:

| What | Where |
|---|---|
| a default the project works with anywhere | `roles/*/defaults/main.yaml`, the project's `group_vars` |
| what differs by site or lab (a domain, a proxy, an address) | a set of variables, taken by the inventory: every template on it gets it |
| a password, a token | a secret variable of a set (masked in the output, never in the database), or a Vault file with a vault credential |
| what changes at each launch | a question of the survey |
| a switch for the steps of one workflow only | the workflow's extra variables |

A set of variables lists plain and secret variables (the tab Variables;
`fleet varset` and `fleet secret --varset` at a terminal); a template may
take several, the inventory's first. A secret's value is written once
and never shown; it reaches the playbook as a variable tagged `!unsafe`
(taken as text, never as a template). A changed set applies to the next run of everything that takes
it. The template's form shows what a run gets, variable by variable, and
from where.

### Surveys

A survey asks typed questions at launch, each answer a variable:

| Type | The variable |
|---|---|
| `text` | a string (1024 characters by default, at most 4096) |
| `number` | a number, within the bounds given |
| `choice` | one of at most 50 strings |
| `boolean` | yes or no |
| `secret` | a string never stored; no default, no bounds |

Names are those of Ansible variables (a letter or `_`, then letters,
digits and `_`, 64 at most), not starting with `ansible_`; 30 questions at
most. Answers are tagged `!unsafe`: `{{ … }}` in an answer stays text.
Give every answer a default in the playbook, so it still runs from a
terminal:

```yaml
- name: Install the updates
  hosts: all
  vars:
    reboot: "{{ fleet_reboot | default(false) | bool }}"
    categories: "{{ (fleet_categories | default('security')) | split(',') }}"
  tasks:
    - name: Install the updates of the categories asked
      ansible.windows.win_updates:
        category_names: "{{ categories }}"
        reboot: "{{ reboot }}"
```

with a survey of a `boolean` `fleet_reboot` ("Restart when needed") and a
`choice` `fleet_categories` (`security`, `security,critical`, …). The
label and help of each question are also what the assistant reads when it
launches the template ([below](#for-the-assistant)).

## Files: the store

The store holds files for the nodes: installers, images, what runs fetch
from them ([install.md](install.md), "Configuration"). Every playbook run
(a template, a step of a workflow, an ad-hoc command; not a check) gets it
as `fleet_store`, the path of a copy made of hard links: free whatever the
size. Read from it with `copy`, `win_copy`, `unarchive`; what a run writes
there (a new file, or one replaced) is taken into the store when the run
ends and recorded as the run's. A file changed in place, through its link
(appended to, say), changes the store at once, before the run ends: write
a new file rather than editing one that other runs may be reading. A run
never deletes from it.

```yaml
- name: Install the agent
  hosts: windows
  vars:
    installer: agent-2.4.1.msi
  tasks:
    - name: Download the installer once, into the store
      ansible.builtin.get_url:
        url: "https://downloads.example.org/{{ installer }}"
        dest: "{{ fleet_store }}/installers/{{ installer }}"
        checksum: "sha256:{{ agent_sha256 }}"
        mode: "0644"
      delegate_to: localhost
      run_once: true

    - name: Copy it to the node
      ansible.windows.win_copy:
        src: "{{ fleet_store }}/installers/{{ installer }}"
        dest: 'C:\Windows\Temp\{{ installer }}'

    - name: Install it
      ansible.windows.win_package:
        path: 'C:\Windows\Temp\{{ installer }}'
        state: present
```

`get_url` skips the download when the file is there with that checksum.
A template or a set of variables may set `fleet_store` itself (it is
given first, so anything wins over it). A run that could not get the store
says so at the head of its output, and `fleet_store` is then undefined:
`fleet_store is defined` lets a playbook tell, and run from a terminal with
`-e fleet_store=DIR`. Keep no secret in the store: every run and every
user with a role reads it. The editor completes paths after
`{{ fleet_store }}/`.

Without a playbook, an operator downloads a file into the store from a URL
in the Store page ("Download from a URL", with a SHA-256 to check if
known; `fleet store fetch`). The file keeps its URL as its source: "Check
the sources" asks the server whether it changed and takes the new one if
so, by hand or every day, week or month. Large files go through the browser or an SFTP client
([install.md](install.md), "The store from an SFTP client").

## Workflows: passing data on

A workflow chains templates: a step runs after another on success,
failure or always. A playbook passes data to the steps after it with
`set_stats`, `per_host: false`:

```yaml
- name: Find the PCs that need updates
  hosts: all
  gather_facts: false
  tasks:
    - name: Search for updates
      ansible.windows.win_updates:
        state: searched
      register: found

    - name: Pass on the hosts with something to install
      ansible.builtin.set_stats:
        per_host: false
        data:
          to_update: >-
            {{ ansible_play_hosts | map('extract', hostvars)
               | selectattr('found.found_update_count', 'gt', 0)
               | map(attribute='inventory_hostname') | list }}
      run_once: true
```

and the next step runs on them:

```yaml
- name: Install the updates
  hosts: "{{ to_update | default('all') }}"
```

What a step passes on reaches every step after it in the graph that its
success leads to, as extra variables after the survey's: it wins. Only a
step that succeeded passes data on. A name that is not a valid variable
name, or that begins with `ansible_`, is dropped without a word; more than
64 kB of JSON drops the whole set, not the part beyond. Its strings are tagged `!unsafe`, and it is kept in
clear with the run: no secrets. It travels between steps only:
`set_stats` sets no variable for the later plays of the same playbook.

A step that should not fail for one PC switched off: rescue the failures
in the playbook, pass the hosts that failed on, and end the workflow with
a step that reports them and fails if there were any. Make that tolerance
a variable (`wf_tolerant`, say) set in the **workflow's** extra variables,
not the template's: run alone, the template should still fail when a host
does. A workflow's own variables reach each of its steps and nothing else.

**Runs with warnings.** A run that succeeds although a `rescue` took a
host's failure, or `ignore_errors` (or `ignore_unreachable`) let it pass,
ends "With warnings": yellow in the interface, a notification event of
its own (`warned`), `fleet result` naming how many hosts, exit status 0
all the same. So does a workflow with such a step, or with a step that
failed and a step "on failure" handled. A tolerant workflow therefore
shows what it let pass without a report step; one that fails at the end
(as `wf_report.yaml` of `win_edulab` does when hosts failed) stays the
stricter choice. A task that may fail without anything being wrong (a
probe, `command: test -f …`) says so with `failed_when: false`, not
`ignore_errors`, or every run of it would end with warnings.

A workflow may name an inventory, or let the launch choose among those
every step allows: one workflow (wake, update, shut down) then serves
every lab. Write its playbooks on groups every such inventory has
(`hosts: all`, `hosts: windows`), not on the names of one. A workflow may
also name a project, and then takes its steps from that project's
templates only.

A workflow run that failed, ended in error or was canceled can be resumed
("Resume from the failed steps" on its page, `fleet workflow resume`): a new run with the same steps, links,
inventory and variables, where the steps that succeeded count as done,
with what they passed on, and the others run again. A step may ask for an
approval as a template does; the run waits there.

## Checks

A playbook can be a check: the last task, on each host, reports to the
controller with `lineadicomando.fleet.fleet_result` (a state, a summary,
metrics with thresholds kept as time series). A playbook that describes a
state you want, run in check mode, is a compliance check: what it would
change is the drift. Both, with examples: [checks.md](checks.md). Write
them cheap (`gather_facts: false`, `changed_when: false` on commands):
they run every interval on every host of the group.

A playbook meant for dry runs (the launch's "Dry run", in `--check
--diff`) should support check mode: `check_mode: false` on the tasks that
only read (a `command` that queries), `when: not ansible_check_mode` on
those that cannot be simulated.

## Inventories

An inventory may be a file or a directory of a project
(`inventories/lab/hosts.yaml`), with its `group_vars` and `host_vars`
beside it, or one written in the page. A change to a project's inventory
is read again when the project is fetched or saved. What is the site's,
not the project's (addresses, accounts), is better in an inventory written
in the page or in a set of variables, so the project can be shared.

A scan of the network writes the MAC address it found as `mac_address`,
in `host_vars/HOST/fleet_mac.yaml`, only into inventories written in the
page; a playbook that wakes hosts can read it.

### Windows nodes

Windows is reached over SSH, with PowerShell as the shell, set in the
`group_vars` of the Windows hosts (the starter's
`group_vars/windows.yaml`):

```yaml
ansible_connection: ssh
ansible_shell_type: powershell
```

Do not set `ansible_remote_tmp`: `become` (runas) then fails before any
module runs. `ansible.windows` comes from Galaxy through
`requirements.yaml`. More: [architecture/windows.md](architecture/windows.md).

## For the assistant

When the assistant is on ([chat.md](chat.md)), it sees a project through
two things the project's author controls.

**Templates as tools.** Each template the user may launch is a tool. Its
description is made of the template's name, playbook, project and
inventory, then the first 300 characters of the template's own
description; its parameters are the survey's questions, described by their
label and help. Name templates for what they do ("Windows updates of a
lab"), say in the description what its roles do and what it needs, and
write a help for each question that says what a value means.
A template with a required secret question is not offered (a secret never
goes through an agent); an optional one is left out.

**Skills.** What the project knows of its own use (which template does
what, in which order, the conventions of its reports) goes in
`.fleet/skills/NAME/SKILL.md`, the format of Claude's skills, so the same
file serves Claude Code in the repository:

```
.fleet/skills/lab-updates/SKILL.md
.fleet/skills/lab-updates/troubleshooting.md
```

```markdown
---
name: lab-updates
description: Updating the Windows PCs of a lab, from waking them to the
  report. Read it before updating a lab or when an update run failed.
---

# Updating a lab

1. Launch the workflow "Lab updates" on the lab's inventory; never the
   templates one by one, which leave the PCs locked.
2. A PC in `wf_failed` with "unreachable": it was off. Say so in the
   report, do not launch again for it alone.
3. Write the report in the documents, `labs/<inventory>/<date>-wu.md`.

A failed run: read [troubleshooting.md](troubleshooting.md).
```

The name is the directory's (lower case, digits, hyphens; `name` in the
frontmatter is optional, and must match); the description says *when* to
use it, since the assistant is told only names and descriptions and reads
a text when its work matches. Other `.md` or `.txt` files go beside
`SKILL.md`, not in a subdirectory, which is not reached; nothing in a
skill is ever run. A collection may carry skills the same way, in its own
`.fleet/skills/`, reaching every project that installs it through its
requirements (not one the project carries in its own `collections/`). The index is
made when a session starts (a new skill reaches the next one); a text is
read when asked for, as the project is then. A project's `CLAUDE.md`,
`AGENTS.md` or `.claude/` is not read: `.fleet/skills/` is the one place.
Skills are sent to the provider with the conversation: no passwords,
addresses or names that must not leave the controller. A skill guides;
what the assistant may do stays held by its role and profile. The rules and limits: [chat.md](chat.md), "Skills";
what the assistant sees: `fleet skill list`, `fleet skill read`.

## Tools for a terminal

A script an administrator runs at the controller's terminal, not in a run
(writing an image of the store to a USB stick, say), can live in the
project: `fleet project extract PROJECT tools/usb.sh` writes it under
`~/fleet/PROJECT/`, and `fleet project extracted` says when the project
has a newer one (`--update` takes it after showing the difference). Also
"Extract" in the page of the project's files. Never done by itself:
extracted code runs outside the sandbox, as the administrator.

## Trying it

- In a project written in the page, saving a playbook checks its syntax,
  and runs `ansible-lint` when the controller has it; the result is beside
  the file.
- Launch first with a limit of one host and "Dry run".
- A git project: the controller asks its server every `[projects]
  check_updates_hours` whether the branch or tag moved on, and the list
  says "Update available" ("Check for updates" asks now, `fleet project
  check`); a run uses what was last fetched ("Update from git").
- A run's output and its outcome by host are on its page; `fleet log` and
  `fleet result` at a terminal (`fleet launch` launches and follows).
- Variables: the form of a template lists what a run gets, and from where.
- A check: launch its playbook from a template on one host, read what
  `fleet_result` gave in the output, then "Check now" on one host.
- A project written in the page can be worked on with git at a terminal:
  `fleet project clone`, `pull` and `push`, each push a commit as if made
  in the page ([architecture/terminal.md](architecture/terminal.md)).
