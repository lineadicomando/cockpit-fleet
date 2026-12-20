# Jobs

A run unit executes one job described by `spec.json` in its directory;
`fleet-run` dispatches on its `kind` (`runner.KINDS`):

| Kind | Does |
|---|---|
| `playbook` | ansible-playbook |
| `adhoc` | one module, as a playbook written for the job (below) |
| `inventory` | `ansible-inventory --list`, to learn hosts and groups |
| `syntax` | check a playbook without running it (then ansible-lint, when installed), or an inventory written in the interface |
| `sync` | fetch a git project |
| `remote` | ask where a git project's reference stands, fetching nothing; not listed among the runs ([projects.md](projects.md), "Updates") |
| `unpack` | extract an uploaded archive |
| `galaxy` | install the collections a project asks for |
| `check` | a cycle of checks ([Checks](checks.md)) |
| `download`, `copy` | files of the store ([The store](store.md)) |
| `netscan` | the scan of a subnet ([The network](network.md)) |

Every kind needs the sandbox: each works on what a project or a user
brings (inventory plugins and scripts, git, ansible-lint rules, an
archive, a URL). A failed reading of an inventory quotes the lines Ansible
could not read, which may hold passwords: that reason, and the output of
an `inventory` job or of the `syntax` check of an inventory, are for
administrators only. A workflow run is not a job: it has no unit, its
steps are runs of playbooks ([Workflows](workflows.md)). Where projects
and inventories come from: [projects.md](projects.md),
[inventories.md](inventories.md).

When a job is queued, `fleetctl` prepares `/var/lib/cockpit-fleet/runs/<id>/`:

| Entry | Content |
|---|---|
| `spec.json` | what to run; validated again by `fleet-run` |
| `project/` | a copy of the project (`.git` left out), under a shared lock of its tree that a change or the end of a sync holds exclusive (`jobs.tree_locked`, waited 60 s): never files half changed |
| `creds/` | ciphertext of the secrets this job may use, named by purpose |
| `known_hosts` | the host keys an administrator has trusted |
| `inventory/` | a copy of the tree of an inventory written in the interface |
| `collections/` | a copy of the collections installed for the project, when it asks for some |
| `store/` | made at dispatch: the store as hard links ([The store](store.md)) |

The copy (`jobs.snapshot`) opens each directory and file from the one that
holds it and copies links as links, so a local tree its owner changes
meanwhile cannot lead outside it (into the database, say). What the service
account cannot read there is left out rather than failing every run; the
paths left out head the run's output.

The run can write in its directory, so `fleetctl` reads what it left there
through `jobs.open_run_file`: no link followed (it could lead to the
database, or to another run's decrypted credentials through
`/proc/PID/root`), no FIFO waited on, and a size limit per file (1 MB for
`result.json`; `MAX_RUN_FILE`, 64 MB, by default).

The job could also forge `result.json`, from a process it leaves running or
by changing `fleet-run` in memory (`/proc/1/mem`, same account). So
`fleet-run`, PID 1 of the run's PID namespace, makes itself not dumpable as
it starts, and once the job is over kills every other process of the
namespace and waits for them, then replaces whatever is under the names of
the outcome with its own (`sandbox.sh`, run D, tries both). What the job
writes for itself (events, artifacts, a check's data) stays its word.

When the job ends, `jobs._tidy` removes what it needed only while it ran
(the copies, the credentials, the scratch space, the farm, the archive),
but what a download that ended short brought, kept a week to be taken up;
`stdout.log`, `events.jsonl` and `result.json` stay for `[runs] keep_days`
([Maintenance](maintenance.md)).

**Reconcile and dispatch.** No daemon tracks jobs: the `runs` table holds
the state, and `jobs.reconcile` brings it up to date when a unit ends
(`OnSuccess=`/`OnFailure=` start `cockpit-fleet-finish@ID.service`, the
backend unsandboxed as the service account) and whenever runs are read.
Then `dispatch` starts queued runs lane by lane (`jobs.lanes()`):

| Lane | Kinds | At once |
|---|---|---|
| `runs` | all but those below and workflows | `[runs] max_concurrent` |
| `diagnostic` | `adhoc` of a diagnostic module (`options.diagnostic`) | `[adhoc] diagnostic_max_concurrent` |
| `downloads` | `download`, `copy` | `[store] max_downloads` |
| `checks` | `check` | `[checks] max_concurrent` |
| `slow` | `check` of the slow kinds (`options.slow`) | `[checks] max_concurrent` |

In a lane, a higher priority first (a schedule gives its own; a launch by
hand has 0), then the oldest.

An ad-hoc command is diagnostic when `profiles.is_diagnostic` says so (a
module of `[mcp] adhoc_modules`, without become, no template in its
arguments), whoever launches it: it reads what a run may be stuck on, so
it must not wait behind the runs filling `[runs] max_concurrent` (1 place
by default). With `diagnostic_max_concurrent = 0` it goes to the lane of
the runs instead, with the highest priority (10) (decided 14 December).
It is never held in series, nor holds a run in series: it changes
nothing, and the run it looks at is running on its inventory.

- One `reconcile` at a time, under a lock on the runs directory: the unit
  that ends and a polling page arrive together, and what a job left must
  be taken once. The lock is waited for a bounded time (a `fleetctl`
  stopped with Ctrl-Z would otherwise stop every page): a page 5 s, then
  goes on without collecting (queued runs still start); `run.reconcile`
  of the ending unit 2 minutes, then fails, and a later reading collects
  (`RECONCILE_WAIT`, `RECONCILE_WAIT_ENDED`, `store.flock_within`).
- A unit gone without a `result.json` is recorded as an error, or as
  canceled if that was asked. Gone means not live by `systemctl show`
  (`ActiveState` `active`, `activating`, `deactivating`... count as live:
  a stopping unit is still writing its outcome; so does a `Job` queued: a
  start waiting for `network-online.target` leaves the unit `inactive`)
  and 90 s past its start (`_START_GRACE`). `dispatch` sets `started_at` again just before
  preparing each chosen run and once its unit has started, since earlier
  runs of the pass took time; that time is bounded by
  `storage.FARM_LOCK_WAIT` (30 s for the store, then the run goes without
  it and says so) and `_UNIT_TIMEOUT` (30 s to start the unit). A start
  that does not answer in time is not ended as one that failed: the
  `systemctl start` of `fleet-unit` goes on (only `sudo` is killed), and
  the run is left running for `_collect` to tell, by its unit and job.
- A run whose collection raises is ended as an error by `jobs._lost`
  (traceback in the journal) and tidied, so it is not retried for ever;
  an outcome already recorded before the failure (a check's cycle, say)
  stands, notification included.

**Runs in series.** Two runs on one inventory may step on each other's
hosts. A template run or ad-hoc command launched with `serial`
(`options.serial`; ticked by default in the launch forms, off in the API
and in `fleet launch` without `--serial`) is passed over by `dispatch`, and
takes no place in its lane, while another run is running on its inventory
or one launched before it (lower `rowid`) is queued there (`jobs._AHEAD`).
Running ones count whatever their age, and so does one chosen in the same
pass; runs waiting for approval, check cycles and workflow runs (whose
steps count) do not. Outcomes do not matter: an order, not a success. It
is per inventory, not per host: two inventories listing the same hosts are
not ordered, two disjoint limits on one are. The waiting run keeps what it
was given at launch; `run.get` and `run.list` say what it waits for
(`jobs.waiting_for`). Only `dispatch` starts it, so no process waits
([decisions.md](https://github.com/lineadicomando/cockpit-fleet/blob/main/docs/decisions.md),
"Runs in series").

**Host keys.** `hostkey.scan` (admin) returns the keys offered by one host,
or by every SSH host of an inventory, with fingerprints, each marked new,
trusted or changed; nothing is trusted until `hostkey.add`. A run connects
only to hosts listed. A changed key is refused unless its replacement is
asked for explicitly: it is also what an impersonated host looks like. A
host is a name or an address, alone or bracketed with a port, a key type a
plain name: each key is one line of `known_hosts`, and nothing may read as
a pattern, a host list, a marker (`@cert-authority`) or a second line,
which would trust the key for other hosts (`validators.check_known_host`).
An import takes the same checks; a row stored before them that fails one
is left out of a run's `known_hosts`.

`hostkey.list` (viewer) says which inventories have each host (its
`known_hosts` name, `address` or `[address]:port`, against the SSH hosts
of each inventory's last reading) and which SSH hosts have no trusted key.
`hostkey.scan` and `hostkey.remove` also take `hosts` by that name; a
removal takes every key of those hosts, or none if one has no key.
`hostkey.export` (viewer: host keys are public) gives the lines a run gets.

**SSH keys with a passphrase.** Ansible cannot read a passphrase from a
file, so `fleet-run` starts an `ssh-agent` in the unit (it dies with the
PID namespace) and loads the key with `ssh-add`, which asks
`fleet-askpass`; the same helper answers git for a token. It is a packaged
file (rule 9 of `CLAUDE.md`) that prints the file named in its
environment: the secret is in no command line or environment.

**Several vaults.** A template lists any number of vault credentials, each
passed as `--vault-id IDENTIFIER@FILE` in the template's order; those used
together need different identifiers. One without an identifier is given as
`default@FILE`, never as the file alone: the credentials path holds the
`@` of the unit's name, where Ansible would split it.

**Sets of variables.** A set (`variable_sets`, commands `varset.*`) is a
named object of extra variables taken by templates, several in order
(`template_variable_sets`), by inventories (`inventory_variable_sets`),
so that what an inventory's files refer to reaches every job on it, and
by workflows (`workflow_variable_sets`). At
each launch `runs.launch` merges, a later one winning by top-level name,
plain or secret: the inventory's sets, the template's, the template's own
extra variables, and for a step of a workflow the workflow's sets and
its own extra variables ([Workflows](workflows.md)); survey answers and
what earlier workflow steps pass on come after, in their own files. An ad-hoc command and a check cycle take
the inventory's sets alone. A changed set is in the next run of
everything that takes it; a run records the sets it took
(`options.variable_sets`). A set wins over role defaults and the
inventory's `group_vars`.

- Plain values are an administrator's, seen by every role, and stay
  templates for Ansible. Names are those Ansible takes (`ansible_*`
  allowed, unlike a survey's: a secret `ansible_become_password` works;
  a template's own extra variables are checked alike); 64 KB per object,
  20 sets to a template, an inventory or a workflow (`variables.MAX_PER_TEMPLATE`).
  A set in use cannot be deleted (a foreign key). The template form shows
  what a run gets, variable by variable, and from where
  (`src/lib/variables.ts`).
- Secret variables (`secrets`: a name for a random slot) are stored by
  `fleet-secret` as `s-SLOT`, apart from `varset.update` (the interface,
  or `fleet secret --varset`), so no value passes through `fleetctl`. A
  name left out of an update keeps its slot, a set sent without `secrets`
  keeps them all. At launch the ciphertext of each secret that won is
  copied into the run's credentials (`secret_var_N`); one with no value
  stops the launch (a check cycle is not prepared, and its states say
  why). `fleet-run` writes them, `!unsafe`, into `secret_vars.yaml` in
  the runtime directory, after the plain extra variables; they are masked
  in the output. They also reach the inventory's own files (a
  `group_vars` holding `"{{ secret }}"`); the inventory listing keeps the
  reference. At most 30 a run (`variables.MAX_SECRETS`), 128 credential
  files (`credstage.MAX_FILES`). A secret is a set's, not an inventory's,
  so one value serves several inventories; Vault files are not edited in
  the interface (decisions.md, "Vault files").

**Description.** A template has a description (`description`, schema 51, plain text,
2000 characters at most, line breaks kept): what its roles do, what it
needs, anything worth knowing before a launch. Shown under its name in the
list and in the launch dialog, matched by the list's search, carried by
the export, and given to an agent in the description of the template's
tool (cut at 300 characters, [Agents](agents.md), "Templates as tools").
Nothing is read from the project: a playbook may take several roles, or
none. `template.update` without `description` keeps the one there, so that
whoever changes another field (an agent, a script of an earlier version)
does not empty it; an empty string empties it.

**Limits a launcher can change.** Launching a template, an operator may add
a host limit, which narrows the template's own and cannot widen it, and ask
for a dry run. The two limits are not joined into one pattern (Ansible
reads plain terms as a union before `&` ones: `template:&all:other`
reaches `other`). The spec holds `limits`; `fleet-run` lists the hosts of
each with `ansible-inventory --list --limit` in the sandbox, keeps those in
all, and runs with `--limit @FILE`. A name a limit file would read as a
pattern (a group's, `all`, one with `*` or `[`) stops the run, and so does
an empty intersection. One inventory reading per limit.

An operator may also replace, for one launch, tags, tags to skip, forks
and verbosity (`runs.OVERRIDES`; `--tags`, `--skip-tags`, `--forks`,
`--verbosity` of `fleet launch`). Only what is given replaces, empty tags
run every task, forks stay within `[runs] max_forks`. Tags are no control
of what a role may do. What was replaced is in `options.overrides`, shown
with the run and in its audit record; approval still applies. A schedule
stores the same (`overrides`) for its runs; workflow steps take forks and
verbosity from the workflow, its launch or its schedule, else from their
template ([Workflows](workflows.md), "Values at launch").

**Ad-hoc commands.** `run.adhoc` (admin) runs one module on hosts of an
inventory without a template: inventory, host pattern, module, arguments,
optionally a machine credential, vault credentials, `become`, a dry run.
The module must be in `[adhoc] modules` by its full name
(`ansible.builtin.command`: a short name could be another collection's);
the default (`config.ADHOC_MODULES`) holds ping, facts, `command`, `shell`,
their Windows counterparts and `net_probe`; an empty list turns ad-hoc
off. The list bounds a single call, which matters once the caller is an
agent (decisions.md, "Ad-hoc"); an agent's diagnostic command runs with
`no_become` ([Agents](agents.md)).

`fleet-run` does not call `ansible`: it writes a playbook of one task in
the runtime directory and runs `ansible-playbook` with a template's command
line, so module and arguments are never in argv, events work as for any
run, and there is one command line to keep safe.

```
[{"name": "Ad-hoc command", "hosts": "all", "gather_facts": false,
  "tasks": [{"name": "<module>", "<module>": "<free form>", "args": {…}}]}]
```

The arguments are those of a task: a free-form line (`command`, `shell`,
or `key=value` as after `-a`), a mapping, or both; they stay templates and
are kept in clear in `spec.json` and the audit record: not for secrets.
The pattern is given as `--limit`, so one matching no host fails the run.
The project is optional (a file inventory brings its own; one may be named
for a collection's module); the playbook is outside it, so variables beside
the inventory are read, those beside a playbook are not. The output is
`ansible`'s (`ANSIBLE_STDOUT_CALLBACK=ansible.builtin.minimal`).

**Surveys.** A template may ask typed questions at launch (text, number,
choice, yes or no; a default and bounds). Each answer becomes a variable;
it is the only way an operator gives variables. `run.start` checks the
answers against the definition and refuses one not asked for. Answers
reach Ansible in a second variables file, after the template's own (an
answer wins), as YAML with every string tagged `!unsafe`: otherwise a
`{{ lookup('pipe', ...) }}` would be a command on the controller, next to
the run's decrypted secrets. A survey cannot set a name starting with
`ansible_` (`ansible_ssh_common_args`, `ansible_python_interpreter`
change how a run connects). Answers are stored in clear with the run and
the audit record.

**Secret answers.** A secret field's answer must not pass through
`fleetctl` (memory, audit record, `spec.json`). Only root encrypts, and
letting operators call `fleet-secret set` would let them replace any
secret, so the helper has `fleet-secret answer`, with no argument: sudoers
allows operators exactly that, and the caller names nothing it could
overwrite.

```
browser ── value on stdin ──▶ fleet-secret answer        (root)
                                 │ /run/cockpit-fleet/answers/a-<random>.cred
browser ◀── ticket a-<random> ───┘
browser ── run.start {answers: {token: "a-<random>"}} ──▶ fleetctl
                                 │ moves the file to runs/<id>/creds/survey_0
PID 1 decrypts it for the unit; fleet-run writes it, tagged !unsafe, into the
variables file in the run's runtime directory
```

The ticket serves one launch (`run.start` moves the ciphertext; a second
use is refused) and until then launches a run with the secret, so it is
in no record: `fleet-secret` logs no name, the audit masks every ticket
(`a-***`). The waiting directory is a tmpfs writable by the service
account (to take a file away); tmpfiles removes what no run took within an
hour. At most 500 waiting answers, 4 KiB each. The value is in clear only
in the unit's credentials directory and variables file, gone with it. The
run records which variables were secret, never their values. A secret
field has no default (it would be stored in clear) and no bounds (nothing
that could check them sees the value).

**Masking.** What a run prints is filtered against the decrypted files of
its credentials directory (passwords, vault passwords, tokens, secret
answers and variables, a private key line by line), each replaced by
`********`: by `fleet-run` on every line before `stdout.log` and the
journal, and by the events callback on the values of an event, not its
JSON line (`FLEET_EVENTS_SECRETS_DIR`). A value is matched as is and as
JSON escapes it; secrets under four bytes are left alone. It is a net,
`no_log` is the way to keep a value out; what it misses:
[security.md](../security.md), "Secrets".
