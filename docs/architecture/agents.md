# Agents

`fleet-mcp` is the backend as a Model Context Protocol server: JSON-RPC on
stdio, one message per line, tools only. A user starts it, on the
controller or as the command of an ssh connection; it runs as that user
with no privilege, listens on nothing, standard library only. Every tool is
one call to `fleetctl` through sudo, as the interface makes it: the same
roles and audit trail.

```
agent ── JSON-RPC on stdio ──▶ fleet-mcp          (the user, e.g. over ssh)
                                 │ sudo -u cockpit-fleet fleetctl COMMAND
                                 │   < {…arguments, "via": "mcp:<client>"}
                                 ▼
                               fleetctl            role = min(user's, ceiling)
```

**The ceiling.** `[mcp]` has `enabled` (false) and `max_role` (`admin`).
`fleet-mcp` adds `via` to every call; `fleetctl` (`cli._through`), finding
it, refuses everything while agents are not enabled and lowers the
caller's role to the ceiling, never raises it, and drops the caller's
rights (an agent approves nothing); the audit record and the journal
(`FLEET_VIA`) say where the call came from. Why a ceiling below the
person's role: the output of a run is written by the nodes, and an agent
that reads it and may also write and launch can be steered by it.

Only a `via` that is `mcp` or starts with `mcp:` is an agent's; any other,
such as the `cli` of `fleet` ([The terminal](terminal.md)), is only
recorded. `via` can only restrict: a user with a shell calls `fleetctl`
without it, with no more than they could do by hand. It binds an agent only
when the agent reaches nothing but `fleet-mcp`: a key with a forced command
(`mcp.sh` tries it),

```
restrict,command="/usr/libexec/cockpit-fleet/fleet-mcp" ssh-ed25519 AAAA… agent
```

or, stricter and with no setting, a Unix account in the role group it
should have.

**Tools.** `mcp.tools` gives `fleet-mcp` one tool per command the caller's
role allows under the ceiling (`run.start` becomes `run_start`): its
docstring as description, its declared parameters as `inputSchema`. Not
tools (`tool=False`), and refused by `_through` if named: what moves files
or archives (`project.upload`, `file.bundle`/`import`/`push`/`download`,
`store.*` but listing, `doc.put`/`get`, `archive.read`/`delete`,
`backup.read`), what is too large (`module.list`,
`run.events`), what only the backend or the page calls (`mcp.tools`,
`chat.*`, `object.names`, `run.reconcile`, `scheduler.tick`,
`notification.deliver`, `doc.render`), `system.vacuum`, and a person's decisions
(`approval.approve`/`reject`, `draft.merge`/`discard`, `skill.approve`).
No tool for secrets: `fleet-secret` is not a command of `fleetctl`; an
agent may create a credential, a person enters its value.

**Help on `fleet`.** `terminal.help` (viewer, `read`, so in every profile
and unasked) gives an agent the text of `fleet help`: without a topic a
guide of 3 kB (rules, shortcuts, areas and verbs; `terminal.guide`), else
the help of a shortcut, an area or a command (`terminal.help_text`, which
runs and asks nothing). It comes from the registry and the parsers of the
installed package, so it needs no upkeep; read on demand, since the whole is
118 kB. Not narrowed to the role: an agent's is lowered by the ceiling, and
what it has no tool for (`store.put`, `draft.merge`, a template that needs a
secret) is what a person most needs told. The base instructions say to read
it before giving a command line and, after a refusal, not to offer by itself
the line that does the same: typed by a person it is not under the ceiling.
Guidance, not a control: the person decides what to type.

**Classes of tools.** Every command declares what it lets an agent do
(`agent=` in `@command`, `cli.AGENT_CLASSES`), from least to most: `read`;
`run` (start, stop and follow what is defined: launches, cancels, checks,
schedules on or off, acknowledgements, maintenance windows, a syntax
check, an inventory read again, a notification retried, a project's
updates looked for, a backup, an integrity check); `scan`
(`netscan.start`, [The network](network.md)); `adhoc` (`run.adhoc`);
`config` (create and change templates, inventories, schedules, rules,
channels, checks, sets of variables, workflows, what a scan adds to an
inventory, testing a channel; and, no tools, reading and deleting the
archive, reading a backup, `system.vacuum`, `chat.consent`); `code` (files
of projects, projects, duplicating an inventory or making one from a
starter, credentials, host keys, the store's writes (no tools),
`config.import`, and every delete but `maintenance.delete`, `doc.delete`
and `archive.delete`); and apart, `doc`: changes to the documents
([Documents](documents.md)), in every profile, since a text is not run and
has its history. Undeclared, a command that changes nothing is `read`, one
that changes something `run` for an operator and `config` for an
administrator. A template's tool is `run`. `CLASS_TABLE` in
`test_agents.py` holds the table, so moving a command is a decision.

**Profiles of the assistant** (`profiles.py`): sets of classes.

| Profile | Classes | Offered from (`LEAST_ROLE`) |
|---|---|---|
| `observer` | read, doc | viewer |
| `assisted` | read, run, doc | operator |
| `diagnostic` | read, run, scan, adhoc-diagnostic, doc | admin |
| `administrator` | all | admin |

`adhoc-diagnostic` is the class of a call, not of a command
(`profiles.is_diagnostic`): `run.adhoc` with a module of `[mcp]
adhoc_modules`, without become, and no `{{`, `{%` or `{#` in its arguments
(Ansible would read them as templates, and a lookup runs a command on the
controller, in the run). Such a run of an agent, in any profile, has
`no_become` in its spec, which `fleet-run` turns into a last
`--extra-vars` of `ansible_become: false`, over a project's `ansible.cfg`
and an inventory's `ansible_become`.

`fleet-chat --profile` asks `chat.start` whether the profile is enabled
(`[chat] profiles`) and starts `fleet-mcp --profile`, which adds it to
every call beside `via`. In `_through`, after the ceiling: a profile not
enabled is refused; no profile gets `default_profile` (`profiles.default`:
else `assisted`, else the first the role may have); a call outside the
profile is refused and audited. The role (the caller's under the ceiling)
must be at least the profile's `LEAST_ROLE`, where it does more than one
below: a viewer launches nothing and writes no document, an operator runs
no ad-hoc command and scans nothing. A role below every profile enabled
gets one, `observer` or else `assisted` (`FALLBACK`). Below that role a
profile is refused by `_through`, `chat.accept` and `chat.start` and left
out of `chat.agents` (and of its risks to accept). So a profile, like
`via`, only restricts. `mcp.tools` lists the profile's tools only, in
`diagnostic` `run_adhoc` with an enum of its modules and no `become`.
Audit column `profile` (schema 22), journal `FLEET_PROFILE`. `autonomous`,
once a profile, is an alias (`profiles.ALIASES`) a `fleet-mcp` started by
hand may still name: `_through` makes it `assisted` in the mode
`autonomous`, where `[chat] autonomous` allows it; `chat.start` refuses it.

**Questions by profile.** `profiles.question(profile, class, read_only,
command, mode)` says how a person is asked about a call:

| Answer | When |
|---|---|
| `none` | reading; `adhoc-diagnostic` in `diagnostic`; in the mode `autonomous`, `run` and `doc`; in the mode `unattended`, everything but deletes |
| `every` (never trusted for the conversation) | `scan`, `adhoc`, `config`, `code` in any profile, and `doc.delete` (`ALWAYS_ASKED_COMMANDS`), but in the modes above; in `unattended`, deletes |
| `ask` ("always" trusts the class for the conversation) | the rest |

`mcp.tools` gives it with each tool, for the page (with `session`, in the
mode the caller turned on there); `chat.start` gives the `none` tools for
the agent's program at a terminal. One table, so page and terminal cannot
drift; a floor, not a control: `_through` decides each call again.

**Modes without questions** (`profiles.MODES`). A person turns the
questions off for a session of `fleet-mcp` with `chat.unattended`
(operator, no tool, audited), naming its profile: a row of
`unattended_sessions` (schema 41) with that profile (schema 42). The mode
is the profile's: `autonomous` in `assisted` (`[chat] autonomous`),
`unattended` in `administrator` (`[chat] unattended`), each accepted once
by its name (`chat.accept`, `profile_acceptances`). `_through` sets
`ctx.mode` (`autonomy.mode`) when the session's row names the profile of
the call and config.toml still allows its mode: a row is nothing in
another profile, and an agent, which cannot call `chat.unattended`, cannot
turn one on. In `autonomous` launches and documents are no longer asked
about, held by autonomy (below); in `unattended` nothing is asked but what
deletes (`profiles.deletes`: the verbs `delete` and `remove`), every time,
and an agent's ad-hoc command does not wait for its person (`consent.py`).
Audit column `mode` (schema 42), journal `FLEET_MODE`. The page's side:
[The chat](chat.md), "Without questions".

**Autonomy.** In the mode `autonomous`, `dispatch` hands the call, once
the role allows it, to `autonomy.hold`:

- nothing that silences a problem (`SILENCERS`: `state.ack`,
  `state.unack`, `maintenance.create`/`delete`, `check.disable`/`enable`);
  no `schedule.enable`
  (`UNBOUNDED`: its runs would outlive the session and its count);
- launches (`LAUNCHES`: `run.start`, `run.adhoc`, `workflow.launch`,
  `workflow.resume`, `schedule.run`, `check.run`) only with a session, at
  most `[chat] autonomous_runs`, none on an inventory with a maintenance
  window open (a workflow's: the one chosen, its own, else its steps'
  defaults; a resume's: the one its run chose); with `autonomous_dry_run`, templates in check mode and no
  ad-hoc command, workflow or schedule (they have no dry run);
- changes to the documents (`DOCUMENT_CHANGES`, the class `doc`) only with
  a session, at most `[chat] autonomous_writes`;
- the rest of `run` passes uncounted: `run.cancel` of any run the role may
  cancel and `schedule.disable` (decided, [limits.md](../limits.md),
  "Agents").

The session (16 hex digits) is drawn by `fleet-mcp` and added to every
call; the audit records it (column `session`, schema 23) and both counts
come from there (successful calls of that session and user): no counter to
keep in step, none an agent can reset. Another `fleet-mcp` is another
session, which whoever can start one could do by hand anyway. A run that
needs approval still waits for a person.

**The person beside an agent acting without asking** (schema 35). The chat
page draws the session for each conversation and gives it to `fleet-mcp`
(`--session`). Naming a session gains nothing: counts and grants are by
session and user. Commands, none a tool (allowing more is a person's
decision):

- `chat.session` (viewer): launches counted and allowed, runs not ended,
  the last 20 ended.
- `chat.limit_runs` (operator, schema 36): the base of a session in
  `session_limits`, in place of `autonomous_runs`, what the user chose when
  turning the questions off; no ceiling, since grants have none.
- `chat.grant_runs` (operator): adds to it in `session_grants`
  (`autonomy.allowed`).
- `chat.cancel_runs` (operator): cancels the user's runs of the session not
  ended, by `runs.session`, set when an agent's call queues a template's
  run, an ad-hoc command, a workflow run or a scan (`runs.launch`,
  `run.adhoc`, `workflows._start`, `netscan.start`). Not tagged: the steps
  of a workflow run (cancelled with it; one queued by `reconcile` during
  another session's call must not count there) and check cycles
  (`check.run` plans every check due).

When its runs are spent the refusal, and the profile's instructions, tell
the agent to say so and wait; the page offers "Allow N more", N =
`autonomous_runs`. Why a limit and not a stop button alone:
[decisions.md](https://github.com/lineadicomando/cockpit-fleet/blob/main/docs/decisions.md),
"Assistant profiles".

**Drafts.** An agent never writes to `main` of a managed project or
inventory: its `file.write`, `file.change`, `file.delete`, `file.move`,
`file.restore`, and the files `inventory.create`/`update` write in a
managed inventory, go to the branch `drafts/SESSION`, made at the first
write from `main` as it is then (`files.place`). It is checked out in
`drafts/SESSION/tree` beside the project's `tree`, with its own index
(`GIT_INDEX_FILE`), and committed with `write-tree`, `commit-tree` and
`update-ref`: `main`, its index and `HEAD` are never touched; a write that
fails before the first commit leaves no draft. Without a session an
agent's write is refused. No run reads a draft (templates, schedules,
checks and inventory readings copy `main`) but a syntax check of it, a run
whose `options` name it; collections and inventories wait for `main`. An
agent reads its own draft (`file.list`, `file.read`, `file.history`,
`file.check`), so the digest it quotes is the draft's; another session's
it may read by naming it (`draft`), never write. An inventory's row (name,
path, sets) is no file and changes at once, so an agent may not change the
format of a managed inventory (the main file would not match `main` until
a merge); one it creates has nothing in `main` until then, and its answer
names the draft.

`drafts.py` is the person's side (admin): `draft.list` (files each
changes, how many `main` changed too; with `id`, which ones), `draft.diff` (path by path, the
unified diff from where the draft started, the last syntax check of each),
`draft.merge` and `draft.discard` (`code`, no tools: a program does not
approve its own code). A merge quotes the revision reviewed and takes all
or some paths into `main` through `change()`, one commit of the person,
with what any change of `main` brings (checks, collections, inventories
read again); the draft goes once `main` has all of it. File by file: a file
goes in if `main` still has it as at the merge base, is skipped if `main`
has it as the draft does, and is a conflict, refused, if both changed it.
Directories a merge empties go, unless the draft keeps them. Not line by
line: a person reviews whole files, and git's merge would write conflict
markers into a playbook.

In the interface (`Drafts.tsx`) an administrator is told of waiting drafts
on the page of the assistant (looked at again after each answer, not while an earlier conversation is
replayed) and on
the files of the project or inventory. The review shows `draft.diff`,
every change chosen but conflicts, and merges what is chosen with the
revision shown. "Edit the draft" opens the files at
`projects/ID/drafts/SESSION`, where every file command carries `draft`;
importing an archive and downloading, which touch `main`, are left out.
An open file of `main` that a waiting draft changes says so (looked for
every 10 s), since saving it there stops the merge of that file. The
review warns of open files with changes not saved, wherever it is opened
(`src/lib/open-files.ts`): of `main`, whose editor then offers the choice
of [files.md](files.md), and of the draft, which a merge leaves out.
`fleet draft diff` writes the same review as text, ending with the `fleet
draft merge` line quoting the revision; draft commands take the name of a
managed project or inventory.

**Skills** (`skills.py`). What a project, its collections and the
controller teach the assistant, as data the backend reads, never code it
runs: `.fleet/skills/NAME/SKILL.md` in a project's tree (not a starter's),
in each collection under `collections/<digest>/ansible_collections/NS/NAME/`,
in `/etc/cockpit-fleet/skills/NAME/SKILL.md`, and `skills/NAME/` of the
documents, which an agent may write and whose last change by an agent
waits for a person's `skill.approve` ([Documents](documents.md)). Claude's
format, so one file serves Claude Code and the assistant; a dot directory
survives `ansible-galaxy collection build`. The frontmatter is read for
`name` and `description` only (plain, quoted, or a `>`/`|` block), not as
YAML; the name must be the directory's. At most 100 skills per source, 50
files per skill. `chat.start` adds the index as a layer after the
controller's (`instructions.layers(..., skills=)`), 16 kB at most, the
rest left to `skill.list`; `skill.read` (viewer, `read`) gives `SKILL.md`
or a `.md`/`.txt` beside it, 64 kB at most (refused, not cut), each step
opened with `O_NOFOLLOW` (a project's tree may hold links, and fleetctl can
read the database). Sources: `controller`, `project:ID`,
`collection:ID:NS.NAME`, `documents`. Two tools whatever the number of
skills.

**Templates as tools.** Each job template is also a tool,
`launch_<slug of the name>_<last six characters of the id>`, for whoever may launch it: its description says what
it runs and where, then the template's own description, cut at 300
characters (the whole is in `template.list`); its parameters are the survey's questions, typed and
bounded as the survey is, the limit, the dry run, and `inventory_id` (an
enum, the description naming each) when it allows more than one inventory
or has no default (then required; with none allowed, no tool). What the
tool fixes and `via` are set by `fleet-mcp` after the agent's arguments, so
a call cannot replace them. A template that cannot start without a secret
is not offered; an optional secret question is left out. Skills and
templates stand in for the MCP servers a project may carry, which are
never started: they would run Ansible outside the sandbox.

**Reading a run.** `run.result` gives the status, the outcome per host
and, task by task (300 at most), how many hosts went each way and what was
said where one failed (500 characters); with `wait` it answers when the run
ends or after 50 s at most; a run waiting for an approval is answered at
once, with the mode and the expiry. Each task has `started_at` and
`pending` (hosts that started it without answering, since when: 50 at
most, `pending_count` all), the run `last_event_at` and, while it runs,
`now`: slow told from stuck ([chat page](chat-page.md)). Built from the
events, not the output.
Its description tells the agent what `warnings` above 0 means and to name
what was let pass ([Runs with warnings](warnings.md)).
The output is `run_log`, whose description says to read `run_result`
first, then search, and read it all only when asked. For an agent it
answers 16 KiB at a time, cut at a line, without colour codes, with `size`
(why 16 KiB: history). With `match` (any caller): the lines that hold a
text, any case, from `offset`, `context` lines around each (2, at most
10), groups split by `--`, at most 100 matches of 500 characters; `more`
and `offset` say where to go on.

Trials: [docs/history/agents.md](https://github.com/lineadicomando/cockpit-fleet/blob/main/docs/history/agents.md).
