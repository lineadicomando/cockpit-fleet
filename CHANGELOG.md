# Changelog

Changes that a user or an administrator would notice, newest first. The
format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and
versions follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html):
before 1.0.0, a minor version may change what an earlier one did. New
entries go under `[Unreleased]`, under the heading of their kind.

## [Unreleased]

### Added

- Collection: `lineadicomando.fleet.processes`, for Linux and Windows,
  lists a node's processes (CPU, memory, start, command line), by name,
  under a process or those of Ansible's tasks running there; among the
  default modules of `[adhoc] modules` and of `[mcp] adhoc_modules`, and
  the assistant asked about a run that seems stuck uses it.
- Runs: an ad-hoc command of a module that only reads (`[mcp]
  adhoc_modules`, without become) has a queue of its own, `[adhoc]
  diagnostic_max_concurrent` (1; 0 puts it first in the queue of the
  runs), and is never held in series: a look at a run that seems stuck
  does not wait behind it. The System page shows the queue.
- Runs: `run.result` (the assistant's `run_result`) says when each task
  started, which hosts started it and have not answered yet and since
  when, the time of the run's last event and, while it runs, the
  controller's time: so that "slow" can be told from "stuck". The events
  of a run have a line `runner_start` for each host starting a task.
- Workflows: a run's page shows each step's revision of its project, and
  warns when steps of one project ran at different revisions;
  `workflow.progress` gives them in `mixed_revisions`.
- Workflows: in the form, each step folds to its name and the buttons that
  move it, by its toggle or its title, one by one or all at once ("Expand all", "Collapse all"); folded,
  a step that keeps the form from being saved says "To complete". An
  existing workflow of several steps opens with them folded; a step's name
  in the preview opens it.
- Workflows: a workflow may list the inventories it is launched on, a few
  of those every step allows, in place of one or of any: each launch and
  each schedule then chooses one of them, and every step runs there
  (`launch_inventory_ids` of `workflow.create` and `workflow.update`, kept
  when left out). The form has one field, "Inventories": one chosen is the
  workflow's own, several the list. A job template that is a step keeps
  allowing them, and a listed inventory is not deleted.
- Workflows: a step may have forks and output detail of its own, in its
  fields beside its limit: they win over the workflow's and over what a
  launch or a schedule gives every step, and replace its template's
  (`forks` and `verbosity` of a node in `workflow.create` and `.update`).
  The launch dialog and a schedule's form name the steps that keep them.
- Workflows: forks, output detail and a host limit for every step, as
  defaults in the workflow's form and changed at each launch or in a
  schedule; none is required. Forks and output detail replace each step's
  template's; the limit narrows each step's hosts, as the step's and the
  template's do, but those of a step marked "Ignore the workflow's limit"
  (a report on localhost). `workflow.launch`, `workflow.create` and
  `.update` and `schedule.*` take `forks`, `verbosity` and `limit`.
- Overview: a card "Switched on" counts, for each `reachability` check
  turned on, how many of its hosts are on, off, not known, not checked yet
  or paused, each a link to the check's hosts in that state; a check on a
  group counts that group alone (an office, a classroom). The page of a
  check filters its hosts by state, in the address.
- Runs: a successful run of a playbook counts the hosts it let pass (a
  `rescue` took a failure, or an error was ignored), as `warnings` in
  `run.get` and `run.list`, which filters them with `outcome=warning`;
  runs before the upgrade are counted from what they kept. A successful
  workflow run counts its steps that let hosts pass and those whose
  failure a `failure` link handled; templates and workflows give it for
  their last runs. Notifications: a rule may tell about a run with
  warnings ("With warnings"), with the hosts let pass; a rule on
  successful runs alone is told as before. The interface shows such a run
  as "With warnings" in yellow, frames its workflow steps in yellow, counts
  them in a workflow run's summary, and filters runs, templates and
  workflows by it. `fleet result` and `fleet launch` say how many hosts
  (or steps) a successful run let pass, still exiting 0.
- Runs: the list can be filtered by inventory, from a menu of the page or
  `fleet run list -i NAME`, kept in the address like the other filters.
- Resources: projects, inventories, sets of variables and credentials can
  be filtered by text (a set also by the names of its variables) and by
  source, type, state or use, chosen in menus and kept in the address; the
  hosts of an inventory opened in its row by name, address or group. Past
  50 rows each list is drawn a page at a time.
- Schedules and Notifications: schedules can be filtered by text, by what
  they launch, inventory, state and how their last time went; rules by
  text, channel, event and state; the notifications sent by channel and
  state, and older ones are shown on request (they stopped at the last 50).
- Terminal: the options used most have a letter, the same in every command
  of `fleet`, Ansible's where it has one: `fleet launch site -i lab -l web01
  -CD -vv`, `fleet file write -p site.yml -m "..."`; the table in fleet(1),
  a command's own in `fleet help AREA VERB`; `-j` is `--json`.
- Maintenance: runs, state changes and audit records older than
  `[archive]` (365 days each; 0 keeps them) leave the database, a month at
  a time, for one gzipped JSON Lines file per table and month in
  `/var/lib/cockpit-fleet/archive/`. The System tab shows how much is
  archived, and lets administrators download and delete each file
  (`fleet archive list | read | delete`); nothing deletes them by itself.
- Maintenance: administrators compact the database ("Compact" in the
  system's health, `fleet system vacuum`): rewritten whole, it gives back
  every free page at once and, if it was made before, gives them back a
  few at a time from then on. It needs twice its size free on its disk.
- Maintenance: the controller backs itself up once a day at `[backup]
  hour` (3) into `/var/backups/cockpit-fleet/`, keeping the last `[backup]
  keep` (7; 0 makes none): the database, projects, inventories, documents
  and the configuration but its secrets, as one `.tar.gz` that `tar -C /
  -xzf` puts back. Administrators list, download and make them in the
  System tab (`fleet backup list | now | read`); one that fails is in the
  system's health, in the journal and told to the rules that ask for
  "Backup failed" (`backup_failed`). A purge leaves them.
- Maintenance: the scheduler checks the database once a day (SQLite's
  `quick_check`), administrators ask for a full check ("Full check" in the
  System tab, `fleet system integrity`). The outcome is shown in the
  system's health; a damaged database also on the Overview, in the
  journal, and to the notification rules for everything that ask for
  "Database damaged" (`damaged`). `docs/backup.md` says what to do then.
- Projects: the URL of a git repository fetched over https links to its
  web page (GitHub, GitLab, Gitea), where its documentation is.
- Projects: whether the server of a git project has moved on is checked
  without fetching it, every `[projects] check_updates_hours` (6 by
  default, 0 for only when asked) and with "Check for updates" (`fleet
  project check`); the page then shows "Update available", which "Update
  from git" takes.
- Projects: administrators copy a file or a directory of a project into
  their home, to run a tool of the project at the terminal, with its path
  and its executable bit: `fleet project extract PROJECT PATH`, under
  `[projects] extract_dir` (`~/fleet`). `fleet project extracted` says
  what the project changed since and, with `--update`, takes the changes
  after showing them, never over a file changed in the home. The same from
  the files of a project in the page: "Extract", beside "Download".
- `docs/projects.md`, a guide for whoever writes a project: what a run is
  given, where each kind of variable belongs, and what the controller adds
  (the store, workflows that pass data on, checks, the assistant's skills).
- Checks: operators turn checks off while their hosts stay switched off
  (an office closed for days), from the list: one from its menu, a group
  of the list or every check shown by selecting them, until a time when
  they turn on by themselves (at most 90 days) or until turned on; the
  list says until when, by whom and why, and a notice turns them on at
  once. At a terminal, `fleet check disable` and `fleet check enable`.
- Checks: a maintenance window may pause the checks of its hosts too, so
  that a closure is planned ahead; they are checked again when it ends.
- Runs: the outcome of a run names the hosts whose failures a rescue block
  took, or `ignore_errors`, in yellow, and the table of hosts has their
  "Rescued" and "Ignored" counters, those hosts right after the failed
  ones: a run that passed while some hosts did not do everything is seen
  at a glance.
- Workflows: a workflow takes sets of variables, secret ones too, and
  extra variables of its own, which every step takes after its job
  template's and before the answers of the step and what earlier steps
  pass on (`extra_vars` and `variable_set_ids` of `workflow.create` and
  `workflow.update`, kept when left out). A value meant for the steps of a
  workflow, such as one that makes a step tolerant of failed hosts, no
  longer has to sit in the job template, where it applied when the
  template was launched alone too. A run keeps them as they were at
  launch, and so does its resume.
- Assistant: it helps with the command `fleet`, and writes the line to paste
  at a terminal, from the help of the installed version (command
  `terminal.help`, a tool for agents too; it runs nothing).
- Assistant: "Without questions" in the profile administrator, as the mode
  of Claude Code that bypasses permissions: a switch in the header of the
  session turns every question off for its conversations, but those
  about deleting, and the assistant's ad-hoc commands start without a
  confirmation. Off unless
  `[chat] unattended = true` in `config.toml`; each user accepts its risks
  once; files still go to a draft and templates that need approval still
  wait (command `chat.unattended`, which agents cannot call).
- Assistant: "Output of the runs" opens beside the conversation the output
  of the runs it launched, as they write it: the newest running, else the
  last ended; under a workflow's steps, the output of the step running,
  else of the one that failed. Closed at first, then open or closed and as
  wide as each user left it; on wide windows only.
- Assistant: each run it launched that has not ended is a link to its page
  under the chat, at the start of the row of "Stop everything".
- Assistant: when runs it launched end after its answer (one confirmed
  later, a long playbook), the page of the chat tells it in a message of
  its own, marked "Fleet", and the assistant reads how they went and says
  so, without waiting to be asked. Not for runs stopped with "Stop
  everything"; only while the page is open (`chat.session` lists the runs
  that have ended).
- Assistant: skills, what a project, the collections it installs and this
  controller teach it, in the format of Claude's skills
  (`.fleet/skills/NAME/SKILL.md` in a project or a collection,
  `/etc/cockpit-fleet/skills/NAME/SKILL.md`). Each session is told their
  names and descriptions and reads one when its work is what it describes
  (`skill.list`, `skill.read`, `fleet skill`). They are read by every role
  and go to the provider of the model: no secret in them.
- Documents: "Copy" puts a text on the clipboard, in Markdown and, for
  where a paste keeps formatting, as shown.
- Documents: the history says which changes the assistant made, beside
  the person it acted for.
- Documents: skills in the folder `skills` of the documents
  (`skills/NAME/SKILL.md`), which the assistant may propose for a task
  that recurs and people correct, compare and restore there. One whose
  last change came from the assistant waits for a person: out of its
  skills until an operator or an administrator chooses "Approve" on it,
  after the changes since the last approved version, or saves it
  (`skill.approve`, `fleet skill approve`, never an agent; `skill.list`
  lists those waiting).
- Checks: the cycles that check the hosts can be followed. A check shows
  "Checking" while a cycle holds it and its last cycle, which opens the
  page of that run; "Recent cycles" lists those that held it, and "Check
  now" links to the cycle it queued. The page of a cycle has what it found
  on each host for each check, for every role. Runs: a filter by type,
  check cycles among them (`run.list` takes `check_id`; `check.cycle`,
  `fleet check cycle`).
- Job templates: an inventory chosen at launch. A template may allow other
  inventories beside its default, or any, and whoever launches it chooses
  one (`inventory_ids` and `any_inventory` of the template, `inventory_id`
  of `run.start`, `fleet launch --inventory`): one template serves every
  lab instead of one each. The list shows a template under each inventory
  it allows and launches it there; an agent's tool of it takes the
  inventory as a parameter. A schedule keeps the inventory it launches on.
  A template may have no default inventory: then every launch, schedule
  and agent's tool of it chooses one among those it allows.
- Workflows: one that names an inventory runs every step there, each
  template allowing it; one that names none may be launched on an
  inventory every step allows (`inventory_id` of `workflow.launch`, and of
  its schedule).
- Inventories: a machine credential of their own, which a run takes when
  its template has none, a check when it has none, and an ad-hoc command
  when none is given.
- Documents: texts in Markdown and their attachments, in folders, kept on
  the controller apart from the store and never given to runs. Every
  change to a text is kept in a history of its own, with who made it,
  and a text can be compared with or restored to any earlier version.
  Viewers read and search them, operators also write, upload, move,
  copy and delete. Commands `doc.*` (`fleet doc put` and `fleet doc get`
  at a terminal); `[documents] max_mb` of `config.toml` bounds them
  (1024).
- Resources, Documents: folders of texts and attachments managed as the
  store is; a text shown as it will be printed, written beside a preview,
  its history with the changes and "Put it back"; printed or saved as
  PDF from the browser, downloaded as Markdown or as a web page that
  holds its images. Links lead to other documents and to runs and hosts
  (`fleet:run/ID`, `fleet:host/ID`); images come only from the
  documents, and raw HTML is shown as text. The assistant's writes have
  a link to the document, with its name, in the chat.
- Assistant: in every profile it reads, searches and writes the
  documents, a change asked about as launches are and a deletion every
  time; without questions in `assisted` it changes them unasked, at most
  `[chat] autonomous_writes` times in a conversation (20).
- Schedules: a schedule launches a workflow as well as a job template,
  when none of its steps, nor their templates, asks for an approval
  (`workflow_id` of `schedule.create`). Its steps run as they are, with
  no limit, answers or values of the schedule's, and queue with its
  priority; a step whose template comes to need an approval after the
  workflow was scheduled fails instead of waiting. A workflow that a
  schedule launches cannot be deleted.
- Nodes, Network: an administrator scans a subnet the controller is
  attached to, or one listed in `[network] scan_subnets` of
  `config.toml`, for the hosts that answer: each address is tried with
  an ICMP echo and a TCP connection to a few ports
  (`[network] scan_ports`), and each host found is shown with its names
  from the DNS and NetBIOS, its MAC address on the controller's own
  segment, its open ports and the hosts of inventories it may be. A scan
  is a run, of at most `[network] scan_max_addresses` addresses (1024).
  Commands `netscan.subnets`, `netscan.start` and `netscan.result`.
- Nodes, Network: an administrator deletes a scan that has ended, from the
  list or from its page: its run, its output and the hosts it found go for
  good; the inventories made from it stay (`netscan.delete`).
- Nodes, Network: the hosts a scan found, all or those chosen, make a new
  inventory written in Fleet, named by their NetBIOS or DNS names or by
  address, with `ansible_host` and `mac_address`
  (`netscan.inventory`); or their MAC addresses are written as
  `mac_address` into an inventory written in Fleet that holds them, in
  `host_vars/HOST/fleet_mac.yaml`, after a preview of what changes
  (`netscan.macs`). A file `host_vars/HOST.yaml` already there is moved
  into `host_vars/HOST/`, unchanged, since Ansible would no longer read
  it beside that directory.
- Inventories, "Probe the hosts": an operator probes the hosts of an
  inventory from the controller, to tell why one does not answer: its
  name does not resolve, nothing answers, it is on the segment but
  answers nothing, its connection's port is closed, the MAC address seen
  is not the one the CMDB knows (and whose it is), the CMDB saw it at
  another address, it gives another name (`netscan.probe`). The
  assistant uses it before saying that hosts are off.
- Collection: `lineadicomando.fleet.net_probe`, for Linux and Windows
  nodes, probes from a node a subnet the controller may scan or hosts of
  the inventory, and gives the MAC addresses of the node's segment, beyond
  a router the controller cannot see past. It is among the default
  modules of `[adhoc] modules` and `[mcp] adhoc_modules`, so the assistant
  in the profile diagnostic may run it; its ports are those of
  `[network] scan_ports`.
- Assistant: in the profiles diagnostic and administrator the assistant
  of an administrator may scan a subnet, asked every time (a class of
  tools of its own, `scan`).
- Assistant: above the message box, what the assistant launched in the
  conversation. Without questions in `assisted`, the runs launched of
  those it may and, when they are spent, "Allow N more" (`[chat]
  autonomous_runs` more each time) instead of starting again; in any
  profile, while its runs have not ended, "Stop everything" stops the
  answer and cancels them. Commands `chat.session`, `chat.grant_runs` and
  `chat.cancel_runs`, which agents cannot call; `fleet-mcp --session`.
- Assistant: turning "Without questions" on in `assisted` has a field for
  the runs it may launch in the conversation, lower or higher than
  `[chat] autonomous_runs`
  (command `chat.limit_runs`, which agents cannot call).
- Assistant: the runs it launched in the conversation that wait for a
  confirmation or an approval are shown above the message box, with what
  they would run, and are approved or rejected there; the page says that
  writing in the chat confirms nothing.
- Credentials, sets of variables, notification channels and the secret
  questions of a launch: a button with an eye shows or hides what is
  typed in the field of a password or another secret.
- Assistant: it may search the web and open pages of the internet, with the
  agent's own tools, where `[chat] web` is `"search"` or `"full"` (`"off"`
  as installed). Each is asked about, with "always" for searches or for a
  site; pages of the sites of `[chat] web_domains` are not, nor searches
  without questions. What goes out is in the audit log (`chat.web`); the
  addresses of the controller and of its network are refused. On the chat
  page only.
- Assistant: a message may carry images (a screenshot pasted, dropped or
  chosen: PNG, JPEG, GIF, WebP) and texts (a log; of a long one, its end),
  which go to the provider of the model with it. No PDF, not at a terminal.
- Workflows: the page of a workflow's run draws its steps as a graph where
  they fit across: a card per step, an arrow per link, solid on success,
  dashed with a cross on failure, dotted with ± either way, explained under
  it; a link that skips steps goes around them. The links the run took are
  drawn thicker, those it left faded. The form of a workflow previews the
  same graph, larger now, a step's name leading to its fields. Where they
  do not fit, and in the assistant's panel, the steps stay listed layer
  after layer.
- Workflows: in the form, a step of a chain moves before or after the one
  next to it, with the arrows on its card in the graph or beside its
  fields; the links stay where they are, their conditions too.
- Job templates: a description, in plain text (what its roles do, what it
  needs), shown under the name in the list and in the launch dialog,
  matched by the search, carried by the export; the assistant reads it in
  the template's tool and may write it (`template.create`/`update`). An
  update that leaves it out keeps it.

### Changed

- Runs: "Assistance" also on a run still running, to ask the assistant
  whether it is going on or seems stuck, which task and hosts hold it and
  since when, and to look at those hosts where the profile allows; it
  proposes to wait, cancel or act on the hosts, and cancels nothing.
- Job templates and workflows: past twelve inventories, the marks of a
  row show those whose last run failed, had warnings or is under way
  first, and the rest is a count by outcome that opens the last run on
  every inventory; the marks are evenly spaced.
- Job templates and workflows: in their form, "Extra variables" is a
  section that starts closed when there are none; closed, its title says
  how many there are.
- Checks: the menu of a check offers "Edit" first, then "Turn off" (or
  "Turn on"), then "Delete".
- Job templates and workflows: their lists are grouped by project by
  default, as are the job templates to choose in a schedule or a rule of
  notifications; grouping by inventory is still offered, and a choice
  made before is kept. A row not of one inventory marks the last run on
  each inventory the template or workflow may run on, and the launch form
  of a template names the inventory it will run on in its title.
- Files: “Check syntax” shows a spinner and stays disabled while the
  check runs, then takes the colour and symbol of how it went, since the
  message below the editor may be out of sight.
- Inventories: the name of an internal inventory opens its files, as
  “Files” in its menu does.
- Starters: the Linux and Windows inventories set SSH keepalives
  (`ServerAliveInterval=15`, `ServerAliveCountMax=4` in
  `ansible_ssh_common_args`): a node that drops off fails in about a
  minute instead of holding the run.
- Notifications: a switch in the column State of the rules turns a rule on
  or off from the list, without opening it.
- Nodes: Host keys, Hosts (its three views) and Assets show 50 rows a page
  (100, 200 or 500 as chosen, kept per list); a filter goes back to the
  first page, and a closed group is one row. In Host keys the head of the
  table selects the page, and a link then selects every host that matches.
  So do the other tables of hosts: those of a check, of a run and of a
  check cycle, the hosts a network scan found (the page chosen, then all)
  or a probe tried, the packages found and a host's packages, services,
  updates and changes in Assets, which showed the first 200 alone.
- Workflows: the steps of a run go down, layer after layer, where they do
  not all fit across, as in the assistant's panel of the runs' output,
  which cut a chain of four steps off; a line joins each layer to the one
  before it. Above them, how many succeeded, failed or did not run; each
  says how long it took, the one running and one that failed framed, and
  "after X, if it succeeds" is left out where the line already says it.
- Workflows: a run's page shows, under its steps, the output of the step
  running, else of the one that failed, as the assistant's panel does; a
  step's name shows its output there, "Open the step's run" opens its page.
- Assistant: "End the session" goes back to the start of the page instead
  of leaving the conversation above it (it is still kept, to continue
  later); an assistant that ends by itself still shows where it stopped.
- The title "Fleet" sits on the row of the main tabs, which spares a row
  of height on every page.
- Overview: a host whose checks are all turned off (or that has none) counts
  nowhere: not among the hosts, those that cannot be reached, their
  systems, nor the updates they lack. Hosts and Assets tell them apart with
  a filter "Checks" (some turned on, none), which the Overview's links
  choose; `host.list`, `host.get` and `cmdb.list` say `checked`.
- Overview: each figure leads to the list it counts, filtered so that its
  total is the figure; the queue counts runs waiting for approval. Open
  problems in parts (to handle, acknowledged, in maintenance, paused), red
  only for those to handle; the checks by hard state, those of hosts that
  cannot be reached in grey apart, a sentence above it when one state is
  all of them. A card "To do" first, a definition behind each figure, the
  days' toggle beside the cards it counts in, a host that fails most "in N
  of M runs".
- Hosts: a host that cannot be reached is expected (a PC switched off):
  neither it, nor the checks it could not run, nor a problem it had before
  is an open problem; the counters count as the Overview (`fleet state
  list`: by hard state, `unreachable` apart), and one of problems lists
  them. The grid is of one inventory, chosen first among several.
- Hosts, Assets and Runs: one bar of filters, a menu per facet with its
  choices ticked and counted, those chosen shown as labels, all in the
  address (the Overview's links are such choices). Hosts by inventory,
  reachability, state, group, system, and problems by how they are in
  hand, confirmed or not, check. Assets by system, updates (with how many
  on how many hosts), compliance, data collected; it exports what it
  shows. Runs by type, status or a group of them, time, job template; at a
  terminal, `fleet run list --outcome failed --since TIME --host NAME`.
- Documents, Store, the health and the configuration of the System, the
  files of a project from git, an archive or a directory: what the section
  is for, or where the files come from, is behind an icon beside its
  title, no longer a paragraph above it.
- Assistant: the profile, "Without questions", attach and send are in the
  message box, as in other assistants' chats; the instructions given to the
  assistant and "End the session" in the menu of the header; the runs it
  launched that have not ended open the output of the runs.
- Files of a project or an inventory: an open file says when a draft of
  the assistant changes it, with its review at hand; the review of a draft
  warns of open files with changes not saved (`draft.list` with an id says
  which files each draft changes).
- Projects and inventories: "Save" and "What changed" are above the editor
  of a file, and stay in sight when the page is scrolled.
- Packages: sudo opens no PAM session for `fleet-unit`, so on Fedora and
  AlmaLinux the runs the scheduler starts no longer open and close a
  logind session of root each, with its lines in the journal.
- Audit log: each record names the objects it was about (a template, an
  inventory…), and the log is filtered by user, action, outcome, object
  (a click on one) and what was done for an agent; the parameters of a
  record open on request.
- Credentials: a secret already set can be removed when editing the
  credential ("Remove it"), instead of only replaced.
- Assistant: when it asks before an action, each identifier among the
  arguments is shown with the kind and name of what it names, or said to
  name nothing.
- Hosts: among the problems, a host that cannot be reached is one row,
  its reachability, the checks it could not run folded under it and
  shown on request, instead of a row for each.
- Runs: the page of a run tells its outcome in a line under the title,
  the hosts that were unreachable or failed by name, how many changed
  something and how many went well, before the details of the launch.
- Checks: a result whose check is due again for longer than its interval
  (5 minutes at least) is marked "Not updated", faded in the grid of
  Hosts and counted beside the states in Checks: an OK that no cycle has
  confirmed since may no longer hold (`stale` in `state.list`,
  `host.get`, `check.get`, a count in `check.list`).
- Times that tell how fresh something is say how long ago or in how long
  ("3 min ago", "in 2 hr"), the date in a tooltip: when a check ran and is
  due, a host last seen, a run started, the next time of a schedule, the
  last run of a template, a workflow or a check; a problem of the Overview
  says for how long it has lasted.
- Checks: the name of a check opens its page, with its state on each of
  its hosts (the worst first, each with its measures and a link to the
  host), its recent cycles and the changes of state on its hosts, in
  place of the dialog "Recent cycles" (command `check.get`, `fleet check
  get`). A check named on the page of a host, among the problems or in
  what a cycle found opens it.
- Administration: System is the first tab, before Notifications.
- Assistant: a profile is offered only to a role it does more for.
  `diagnostic` is for administrators of Fleet (under `[mcp] max_role`), as
  `administrator` is: for an operator it was `assisted` under another name,
  with risks to accept. A viewer gets one profile, `observer` (or
  `assisted` when `observer` is not enabled); `fleet-mcp` started by hand
  with a profile not offered to the role is refused.
- Assistant: the profile `autonomous` is now "Without questions" in
  `assisted`, the switch `administrator` has: turned on and off within a
  conversation, without starting the assistant again, with the same limits
  (the runs of each conversation are chosen when it is turned on) and the
  same acceptance of its risks. Allowed by the new `[chat] autonomous`
  (`true` by default; a `[chat] profiles` written without `autonomous`
  keeps it `false`). The launches confirmed in the conversation before it
  was turned on count against its runs. Operators may turn it on.
- Lists grouped by inventory, kind or project: "Open all groups" and
  "Close all groups" are an icon button beside "Group by", bordered as its
  choices, their words in its tooltip; always there, disabled with fewer
  than two groups, so that the choices do not move under the pointer.
  "No grouping" is an icon too (a list), its words in its tooltip.
- Audit log: a call an agent made without questions shows the mode beside
  the profile (`autonomous` or `unattended`).
- Assistant: while it is being set up or logged in, "Open the terminal"
  opens Cockpit's terminal in the same tab, not in a new one.
- Assistant: an ad-hoc command allowed once when the chat page asks about
  it starts at once, recorded as confirmed by the person, instead of
  waiting to be confirmed a second time; one asked for in other words, in
  another conversation, more than ten minutes later or at a terminal still
  waits (command `chat.consent`, which agents cannot call).
- Interface: the row of a table under the pointer, or with one of its
  controls in focus, is highlighted as in Cockpit, so that the actions at
  the end of a wide row are found on the row of its name.
- Documents: a document follows the theme of Cockpit, dark included; a
  page saved from it follows the theme of the system it is opened on.
  Printed, it stays light.
- Checks: a check cycle is kept a week after it ends instead of a day
  (`[checks] keep_days` of `config.toml`, 7): lower it for a large fleet
  checked often.
- Assistant: an autonomous agent is told to launch one run on a group
  rather than one per host, and to stop and say so when its runs are
  spent.
- `[chat] autonomous_runs` is 30 by default, not 10: a controller that
  leaves it commented out lets an autonomous agent launch 30 runs in a
  conversation.
- Nodes: its sections are in the order Checks, Assets, Hosts, Host keys,
  Network, and the tab opens on Checks.
- Workflows: in the form, the job templates a step may take are grouped
  by inventory, and each step says the inventory it runs on; the steps of
  a workflow run show theirs too (`inventory_id` and `inventory` of each
  step in `workflow.progress`).
- Workflows: the list is filtered by text, project, inventory, feature
  (an approval, an inventory chosen at launch, scheduled or not) and the
  outcome of the last run, grouped by inventory (the default), project or
  last run, and sorted by name or last run, as the job templates are;
  under an inventory, a workflow's last run is its last there, and
  "Launch" offers that inventory. Its steps are shown in columns, those
  that may start together framed, a step only on failure or run anyway
  marked, and the same in its form; a column counts its schedules.
  `workflow.list` gives `last_runs`, the last run on each inventory.
- A job template is chosen by typing part of its name, its inventory, its
  project or its playbook, in the steps of a workflow, in schedules and in
  the rules of notifications; so are a schedule's workflow and the target
  of a rule.
- Store and Documents: "Refresh", beside the filter, reads the list again at
  once; what is selected stays so.
- Store and Documents: a folder, or a search, of more than 50 entries is
  shown a page at a time, 100 entries a page unless another number is
  chosen; selecting all selects the entries of the page.
- Interface: a workflow's Launch, and a schedule's "Run now", always ask
  first, the workflow with its steps in sight; ending the trust of a host
  key asks first; the long forms (templates, workflows, schedules, checks,
  rules, channels, credentials, sets of variables) ask before closing once
  typed into, and the error of a form is brought into sight.
- Interface: a list whose refresh fails stays in sight under a warning,
  with "Try again"; a run waiting for an approval is announced as waiting,
  not as started.
- Overview: "Open problems" counts the open ones, says how many are not
  acknowledged, and leads to the problems in Hosts rather than to Checks.
- Runs: the page of a run names its job template and its inventory.
- Hosts: the page of a host shows the details of each check's result (the
  certificates and their dates, the services and their states, …).
- Network: an inventory made from a scan with no host chosen takes the
  hosts in no inventory yet, not the controller itself, and the button
  says how many.
- Store and Documents: uploads go on while other sections of Fleet are
  shown, and their progress is there on coming back; meanwhile a link
  beside the title says how far they are, or that some failed. Reloading
  or closing the browser's tab still stops them, and asks first.
- Pages no longer ask the controller anything while their browser tab is
  hidden.

### Deprecated

- `autonomous` in `[chat] profiles` and `[chat] default_profile`, and for a
  `fleet-mcp` started by hand: read as `assisted` with "Without questions"
  allowed (`[chat] autonomous`), or for every call of the session.

### Removed

- Assistant: `fleet assistant --profile autonomous`; at a terminal no
  profile acts without questions.

### Fixed

- Workflows: a run holds its projects, with their collections, as they
  were when it started, so a sync while it goes on no longer gives its
  later steps other files than the earlier ones (a resume takes the
  project as it is then).
- Documents: `doc.write` refused for its message (longer than 80
  characters, or with a control character) no longer writes the text all
  the same, out of the history; the message of a change, of documents,
  project files and drafts, is declared at most 80 characters, as it is
  checked, so that an agent's tool says so.
- Hosts: a check a host could not run while switched off is no longer
  listed among the problems, as not confirmed, once another check reaches
  the host again; the Overview's open problems lead to the confirmed ones
  alone (those to handle, from what is to do), so that the list has as
  many as the figure; "Since" of a problem not confirmed yet is its last
  result.
- Store and Documents: the column of the checkboxes and that of the
  menus are as narrow as their content, and the name takes the room.
- Terminal: `fleet workflow progress` and `fleet workflow resume` take the
  id of a run, instead of looking it up as the name of a workflow; the
  `fleet file` commands take an inventory written in the interface, by id
  or name, as well as a project.
- Interface: an alert says again to a screen reader what kind it is
  ("Warning:", "Error:" and the others, in English and Italian): the
  label was empty.
- Store on a file system of its own: a copy into it that fails half way
  no longer leaves a hidden partial file in the store, given to runs.
- A file named `.fleet-tmp` in a managed project or inventory is no
  longer overwritten, and deleted from the history, by saving another
  file of its folder.
- The steps of a workflow run are asked for again when the first reading
  fails, rather than leave the error until the page is opened again.
- A run whose unit took more than 30 s to start (a scheduled run soon
  after a boot, waiting for the network) is no longer recorded as an error
  and its directory removed while systemd still starts it: it is left to
  start, and one waiting to start is no longer taken for lost.
- Assistant: a conversation left for another, or for a new one, is closed
  in the agent, which kept a program of Claude and a `fleet-mcp` running
  for each conversation opened until the page was closed.
- Drafts: a merge refused no longer chooses again the files left out of
  it, which a second click would have merged.
- Store: a file uploaded over SFTP, downloaded, or left by a run is no
  longer refused, and an upload no longer lost, when the disk has room for
  it once but not twice: its size was taken off the free space although
  it was already on the disk.
- Assistant: a conversation opened again, after a reload or a change of
  profile too, shows the runs the assistant launched in it, which "Stop
  everything" reaches and the assistant is told the end of; its count of
  launches without asking and an administrator's draft go on with it.
- Assistant: where it was interrupted (the page reloaded, its answer
  stopped), a conversation opened again says so, rather than show a message
  the person did not write and the call under way as failed.
- Editor: the search and replace panel is readable in the dark theme (its
  fields, buttons and matches follow the page's colours).
- Italian interface: about a hundred strings that read as translated from
  English, were ambiguous or said something else than the English are
  reworded, most of them shorter; "attivo" replaces "abilitato", and the
  check of the store's sources is "Verifica" throughout.
- Runs: the output of a run goes on following what comes when much of it is
  written at once, until who reads scrolls up.
- `fleet help` of the commands that move a file (`store put`, `store read`,
  `store archive`, `store sftp`, `doc put`, `doc get`) says their options at
  a terminal (`--file`, `--resume`, `--output`), not how a program calls the
  backend; `fleet store archive` works at a terminal, with `--output`.
- Assistant: the conversation stopped following the answers, after a few
  long ones or in a new conversation begun while reading the last.
- Assistant: a message sent before the login to the model is back in the
  message box, to be sent again after it, instead of being lost.
- "cannot open the database: database is locked" while a run kept the disk
  busy: a command that only reads no longer waits for one that writes, and
  a lock is waited for 30 seconds, not 5.
- Assistant: opening an earlier conversation asked for the drafts once for
  each of its messages.
- Runs: on Fedora 44 an archive could not be extracted on the controller
  (`unarchive`, `tar`; "Function not implemented"), in the store or in the
  run's own directory: the unit of runs no longer sets `RestrictSUIDSGID`,
  which refuses a system call tar uses.
- Lists of templates, workflows, checks, hosts, assets and host keys on a
  narrow screen: each value beside its label, no scroll bar inside a row,
  the buttons of a row no longer one over the other. A last run's date
  stays on one line, the column of schedules is no longer cut, and
  "Group by" offers the inventory first on templates as on workflows.
- Workflows: a step that waits for a person says whether for a
  confirmation or for another person's approval.
- A memory check's details show its sizes in GiB, not in bytes.
- Projects and inventories: restoring a version no longer overwrites an
  open file's changes not saved; dropping onto a file in the tree moves
  into its folder, not to the top; the files of an inventory are no longer
  called a project's.
- Store: a reload while uploads go on asks first.
- Assistant: the conversation no longer jumps to its end while being read
  higher up.
- System: the result of an import names sets of variables and workflows,
  and the text says what an export holds.
- Wording: "No grouping" for lists not grouped; where approvals are
  decided.
- `fleet store put` failed after sending the file, with Python 3.13 as
  Debian 13 has it ("flush of closed file"), though the file arrived.
- Assistant: a message written and not sent is still there after a
  visit to another tab of Fleet (not after reloading the page).
- A `fleetctl` stopped (Ctrl-Z) or hung while it collected the runs that
  ended no longer holds up every page and the start of queued runs: the
  pages go on after a few seconds, the end of a run is recorded by a later
  reading. A change of the documents waits at most 30 seconds for another
  ("try again in a while").
- Assistant: the tool that creates or changes a job template says what a
  question of its survey is made of, and a field written otherwise is
  refused with the keys it takes; the assistant guessed them before.
- Store: a folder of more than about a thousand files is downloaded whole;
  the browser saved an empty archive. A file deleted while the archive is
  being made is left out of it.
- Upgrade: the packages deleted the listing of an inventory that a run had
  read and that was not yet collected, so that run ended in error; they now
  delete only those left by versions before 0.3.0, which held its
  variables.
- Approvals: the dialog of an approval or a rejection stays open, with the
  comment typed, when someone else decides first; it says so. It vanished
  with the run from the list.
- Files of a project or an inventory: a file changed elsewhere while it is
  open (the assistant's draft merged, another window) is shown as it is
  saved now; with changes not saved, the page says so and who did it, and
  lets one compare, take the saved version or keep one's own, instead of
  refusing Save with "reload it". A file deleted elsewhere can be saved
  again. A file with Windows line ends no longer opens as "Not saved".
- Files of a project or an inventory: a file whose tab was open while the
  page was left for another tab of Fleet is read again on coming back; it
  spun for ever.
- Launch: an optional choice of a survey that has a default no longer
  offers "None", which gave the default anyway.
- Runs on more than about 1900 hosts: their totals per host, and what the
  playbook set with `set_stats` for the next steps of a workflow, are no
  longer lost.
- Store: a move to where a file had been deleted by hand failed after
  moving the file.
- Assistant, profile administrator: it no longer tries to write a playbook
  in a project from git, a directory or an upload, which cannot have
  drafts, and when a write is refused it is told where that project's
  files change.
- Assistant, profile administrator: it no longer refuses an ad-hoc command
  of a module outside `[mcp] adhoc_modules`, such as
  `ansible.windows.win_powershell`: it asks for it, and the command waits
  for the user's confirmation.
- The packages install `CHANGELOG.md` with the rest of the documentation,
  and the documents installed link to those of the repository they do not
  hold.
- Runs: the Tasks and Changes tabs of a run that has ended show all its
  events, not only those of its first 256 KiB.
- Runs: a run started after others in the same pass, or while the store was
  busy, is no longer recorded as ended without a result while its unit is
  still starting, its files removed under it; nor is one whose unit is
  being stopped. A run waits for a busy store 30 seconds, then starts
  without it and says so in its output.
- Runs: what fails after a run is recorded no longer turns it into an
  error, nor sends a second notification, and what the run needed (the
  ciphertext of its secrets above all) is removed all the same; a
  directory a playbook made in place of a file the backend removes no
  longer fails its collection.
- Inventories: groups nested deep whose children are shared, layer after
  layer, are read at once; their time doubled with each layer.
- Schedules: a cron line on every other day of the week (`0 0 * *
  1,3,5,0`, `1-7/2`) becomes an expression systemd accepts.
- Store: an intake of what a run left that stops half way (a full disk) is
  in the audit trail with what it took, and the farm of the run is
  forgotten.
- The pages of a run, a host, a check and a workflow run keep what they
  show when a refresh fails, with a warning, instead of an error in its
  place that closed any dialog open on them; a run or a scan that cannot
  be loaded is no longer asked for every second or two; an error reading a
  run's output goes once the output is read again.
- Store: an upload left going by changing section was listed among those
  that had stopped, with "Discard", and could not be canceled.
- Store: "Resume" on a canceled upload left it, and those after it,
  waiting for ever.
- Store: the list no longer goes back to an older version for ten seconds
  when a check for changes, started before "Refresh" or a reload, answers
  after it.
- Back, on the page of a host, a run or a check, returns to the list it
  was opened from with its filters and on the same page, no longer to the
  whole list; Assets keeps the tab and the package searched for, so a host
  found by its package goes back to the hosts found.

### Security

- A token pasted into the URL of a git project or of a download for the
  store (`https://user:TOKEN@…`) is still refused, and no longer written
  in the audit trail, the journal or the error shown.
- A git project with a token no longer follows a redirect of its server:
  the token went to whichever host the redirect named. A project whose
  URL redirects (a repository renamed) needs its new URL.
- The ticket of a secret answer to a survey no longer appears in the
  journal, nor in the audit trail of a launch that fails: a reader of the
  journal could launch a run with it, and somebody else's secret, before
  the run it was meant for.
- A playbook can no longer make a failed run pass for a successful one: it
  could rewrite the outcome of its run, which is kept in the run's own
  directory, from a process left running or through the memory of the
  process that writes it. Nothing of the job outlives it now, and that
  process is out of its reach.
- Assistant: an ad-hoc command with a template (`{{ }}`) in the arguments
  of a module of `[mcp] adhoc_modules` now waits for its person's
  confirmation, as any other that is not diagnostic. In the profile
  administrator it started at once, and a lookup in such a template runs
  a command on the controller, in the run's sandbox, with the credential
  of the command; the page of the chat asked about it, an agent at a
  terminal did not have to. Since 0.3.0.
- Assistant: a diagnostic ad-hoc command, which starts without asking, now
  runs without become in every case. A project's `ansible.cfg` with
  `become = True`, or an inventory's `ansible_become`, made it run as root
  on the nodes, and an agent could choose that project.

### Breaking

- Checks: a host a `reachability` check does not reach is expected by
  default, as a PC switched off: no longer told about nor reminded, nor
  critical in the list of checks, and the other checks of such a host show
  "Not reached" instead of unknown (the list of hosts counts them so,
  instead of "checks not run"). To keep a host down a problem (a
  server), turn on "Not reached is critical" (`down_is_problem`) in
  its reachability check: it is then a critical problem everywhere, among
  the open ones of the Overview and of Hosts too, where it was not shown.
- Maintenance: runs, state changes and audit records are no longer kept in
  the database for ever: by default they are archived after 365 days
  (`[archive]`, under Added; set its keys to 0 to keep them as before). A
  run whose output is kept for ever (`[runs] keep_days = 0`) stays.
- Notifications: a run is named by its id, with its inventory, start, end
  and duration; a message has a link only when `[notifications] url` is set in
  `config.toml` (before, a link to this machine's name always): set it to
  keep the links.
- `fleet overview get`: `states` became `checks` (`states`, `hosts`).

## [0.4.0] - 2026-11-18

### Added

- Assistant: "Change the profile" in a session goes on with the same
  conversation in another profile (Diagnostic to Administrator, say). The
  assistant is started again in it, its risks told first when not
  accepted yet; what was allowed always in the conversation is asked
  again.
- Hosts and Problems: a button "Assistance" on a check whose result is not
  ok, when the assistant is set up, prepares in the chat a message asking it
  to investigate it: the check and its host, the output of the check cycles
  (for operators and administrators), and the node itself with commands
  that only read when the profile allows them (Diagnostic is suggested).
- Runs: a button "Assistance" on a run that has ended, when the assistant
  is set up, prepares in the chat a message asking it to examine the run,
  find anomalies, investigate their causes and propose solutions. The
  message is edited and sent by the user, in the conversation open if
  there is one; before a session starts, the profile Diagnostic is
  suggested when enabled.
- Hosts and Assets: a filter by any word (name, address, inventory,
  groups, system; in Problems also the check and what it found, in Assets
  also the hardware), and the hosts grouped by inventory when there is
  more than one. The filter, the grouping and, in Hosts, the view chosen
  are kept in the browser for each user.
- Overview: the first tab shows the state of the fleet at a glance, read
  again every 30 s. A row of figures (hosts and how many cannot be
  reached, open problems not acknowledged, the share of successful runs,
  the queue, security updates), each leading to its section; the checks
  by state with the worst open problems; the runs of each day by outcome,
  with their durations and the latest failures; problems and recoveries
  of each day with the mean time to recover; the job templates and hosts
  that fail most; the next schedules and maintenance windows; the systems
  of the hosts, their updates and compliance, and those not restarted for
  a month; at the bottom, your access, the version, the checks of the
  installation and whether the controller keeps up. Over 7, 14 or 30
  days, in the browser's time zone. Also `overview.get` for viewers, and
  `fleet overview get` at a terminal.
- Workflows: a workflow may name a project, an inventory or both, and then
  only their job templates can be its steps, so that a template alike on
  another inventory is not taken for one of them. Chosen in the form of
  the workflow (which now also names the inventory beside each template
  when none is chosen), or with `project_id` and `inventory_id` of
  `workflow.create` and `workflow.update`. A job template that is a step
  of such a workflow cannot be moved to another project or inventory:
  make another one. Workflows made before name neither, and are as they
  were.
- Duplicate: a project or an inventory written in the interface can be
  copied under a new name, from the menu of its row or with `fleet
  project duplicate` and `fleet inventory duplicate`. The copy begins with
  the files as they are now, in one commit, without the history; an
  inventory keeps its vault and sets of variables. Templates and checks
  of the original are not copied.
- Use as starter: a project or an inventory written in the interface can
  be kept as a starter ("Usa come punto di partenza" in Italian), from the
  menu of its row or with `fleet project starter` and `fleet inventory
  starter`. It stays in its list, marked, and is edited as before; it is
  offered when a project or an inventory is created, and no template,
  check, ad-hoc command or maintenance window can use it. The hosts of an
  inventory so kept leave the list of hosts. The flag is reversible, and
  is carried by the export of the configuration.
- Launching a template, its tags, tags to skip, hosts in parallel (forks)
  and output detail can be changed for that run only, under "Values of the
  template" in the launch form and in the form of a schedule, or with
  `--tags`, `--skip-tags`, `--forks` and `--verbosity` of `fleet launch`.
  What was changed is shown with the run; the template stays as it is.

### Changed

- Assistant: as installed, all five profiles are enabled (`[chat]
  profiles`) and agents are held to the administrator role (`[mcp]
  max_role = "admin"`), so that an administrator's assistant may run
  ad-hoc commands and make changes, asking before each. The profile
  Administrator is offered and allowed only to administrators of Fleet
  (and only with `max_role = "admin"`): an operator gets the others, and
  Assisted when the default profile is Administrator. Each user still
  accepts the risks of Diagnostic, Autonomous and Administrator once
  before using them, and Assisted stays the default. A controller that
  left these keys out gets the new values on upgrade; to keep the old
  ones, set `max_role = "operator"` in `[mcp]` and `profiles =
  ["observer", "assisted"]` in `[chat]`.
- A run's page asks for confirmation before canceling the run. Its links
  back (to the page it was opened from, and to all runs) are above the
  title, apart from the button that cancels it. The store asks too
  before canceling a download or a copy into it.
- The pages of a run, of a host and of the files of a project or an
  inventory have their ways out as links above the title (back, all
  runs, all hosts, all projects or inventories, back to main from a
  draft), apart from the page's actions. A host's page, like a run's,
  goes back to the page it was opened from (Assets, Overview,
  Notifications). In the review of a draft, "Edit the draft" is a link
  above the changes, no longer a button beside "Discard".
- Job templates are grouped by inventory by default, no longer by
  project; a browser that already keeps a view of the list keeps its
  grouping.
- Launching a template, a workflow, a schedule or an ad-hoc command, and
  syncing or uploading a project, no longer opens the run: the page stays
  where it is, and a notice links to the run. A run opened from another
  page has a "Back" button to that page.
- The last run of job templates, workflows and schedules shows a run
  just launched, and follows it until it is over, without reloading the
  page.
- Under Automation, Runs is the last tab, after Schedules: the tab
  Automation now opens Job templates.
- The run that updates a git project ends its output with what it
  fetched: the reference, the revision, and the date and subject of the
  commit. Its output was empty when the update succeeded.
- The Italian interface and the Italian notifications are reworded: one
  word for each thing throughout ("run", "template", "check",
  "pianificazione", "dry run"), and sentences that read as Italian. In
  the messages of a channel, a recovery is "Ripristinato", a reminder
  "Problema ancora aperto" and a dry run "(dry run)": a filter on the
  old words needs changing.

### Fixed

- Assistant: the output of a run reaches it in chunks of 16 KiB without
  the codes of colours, which its program takes whole: a chunk of the
  page's size was put in a file the assistant could not read. It can also
  search the output for a text (`match` of `run.log`), with the lines
  around each line found.
- Charts on the page of a host: the labels of their axes and legends are
  readable on the dark theme.
- The selected text in the file editor is visible again on the line
  of the cursor, which hid it.
- Firefox saved none of the files made in the page: the exports of assets
  and of the configuration, `known_hosts`, and the downloads from the
  files of a project or an inventory. The policy of Cockpit's own page
  blocked them, which the fix of 0.2.0 did not reach.
- A run whose result could not be collected (a check answered by a node
  with results of the wrong shape, a `result.json` that a playbook
  rewrote) no longer stops every run that follows: it ends in error, and
  the runs, the Overview and the scheduler carry on. Before, they all
  answered "internal error" until the database was repaired by hand.
- Deleting a credential that a project, an inventory, a job template or a
  check still uses deleted its secrets and then failed, leaving it in use
  and empty. It is now refused before anything is deleted, and the page
  says what uses it.
- A check that sets only one threshold of `days_left` (certificates)
  applied it the wrong way round: a certificate with 200 days left was
  critical. One threshold alone now keeps the direction of the defaults.
- Overview: a host that could not be reached made each of its checks a
  problem, and a recovery when it came back, though nothing was told and
  their states were not problems. Counted from now on (schema 32); what
  was recorded before stays as it was.
- An event of a run whose output had bytes that are not UTF-8 (a file in
  Latin-1 read by `command`) was lost whole, and the task of that host
  showed nothing. Those bytes are now written as `?`.
- A run launched while the files of a project or an inventory were being
  changed (a restore, a change of several files, the end of a sync) could
  take them half changed. It now waits for the change to end, a minute at
  most, and otherwise is refused.
- Store: two uploads of the same file by the same person (two tabs, a
  retry) wrote into each other and could leave a corrupt file with a
  verified digest; the second is now refused. Uploads that began together
  could take the store past `[store] max_gb`: the limit is checked again
  when a file has arrived, and one refused then can be resumed when there
  is room.
- A download that arrived whole but was refused by the store (no room, the
  path taken) could not be resumed: the server answered 416 every time.
- Purging the `.deb` failed when `/var/lib/cockpit-fleet` is a mount point,
  as `docs/install.md` suggests for the store: it is now emptied and left.
- A command that changes something and failed in a way no command expects,
  or was interrupted with ^C at a terminal, left no record in the audit
  trail: it now leaves one, as an error.
- A run canceled while still queued could be started at the same moment
  and recorded as canceled while it ran; it is now stopped as a running
  run is.
- A schedule whose run could not be prepared for a reason of the system (a
  full disk) stopped the whole tick, pruning included; that schedule now
  records the error and the others go on.
- A run lost without a result (a reboot, a unit killed) kept the copy of
  its project and the encrypted secrets until its directory was removed.
- A script saved in the file editor, or copied, lost its executable bit.
- A setting of a project's `ansible.cfg` spread over several lines is
  left out: written back, its lines could add settings the list of those
  allowed leaves out.
- Credentials, channels and sets of variables: when a secret could not be
  saved after the thing itself was created, trying again created it a
  second time; it now saves the one made. A set of variables whose secret
  values could not all be deleted with it says which stay.
- Store: an upload canceled just as it started was sent all the same.
- The output of a run is kept in the page up to twice what it shows, and
  its last lines are not missed when the run ends during a read.
- The file editor could lose a key typed while a large file was being
  drawn again.
- `fleet-mcp` stopped on a request it could not read (a name that is not
  text, a line that is not UTF-8, JSON nested too deep); it now answers it
  with an error and goes on.
- `fleet assistant` at a terminal: the agent could not be interrupted with
  ^C if it relied on the default handling of the signal, and closing the
  terminal left a temporary directory behind.
- The command shown to launch a job template whose name begins with `-` was
  read by `fleet launch` as an option; the name now goes after `--`.
- `man fleet` and the completion for bash had not caught up with `fleet
  launch` (`--tags`, `--skip-tags`, `--forks`, `--verbosity`, `--serial`),
  `fleet assistant --profile` and `fleet store sftp`.

### Security

- `fleet-mcp` started without `--profile` (as by an SSH key with a forced
  command) let the agent name the profile of a call itself, and so leave
  `autonomous` for a profile without its limits. The profile an agent
  names is now ignored, as the session and the origin already were.
- An agent in the `autonomous` profile may no longer turn schedules on:
  what they launch would have run outside its count of runs, its dry runs
  only and the maintenance windows.
- An ad-hoc command of an agent in the `diagnostic` profile ran without a
  question when its module only reads, whatever its arguments: a template
  in them (`{{ lookup('pipe', ...) }}`) ran a command on the controller.
  Arguments with a template now make it an ordinary ad-hoc command, which
  that profile does not allow.
- The chat page: a question of the assistant that took the place of one
  just answered could be allowed by the same click; its buttons now wait
  a moment. A call the page knows only by its title, which the model
  words, is asked about even when it would only read.

## [0.3.0] - 2026-11-15

### Added

- Each release is published on GitHub with its packages: the `.deb` for
  Debian 13, the `.rpm` for Fedora 44 and AlmaLinux 10, and their
  `SHA256SUMS`.
- The store from an SFTP client: WinSCP, `sftp`, `sshfs` and the like
  reach it over a person's own SSH login to the controller, naming
  `/usr/bin/fleet store sftp` as the SFTP server, with nothing to set up
  on the controller. Viewers read; operators and administrators also
  write, rename and delete, each change in the audit trail. A file written
  reaches the store, and runs, only when it is complete; WinSCP's
  interrupted transfers are resumed. The Store page says how, under "With
  an SFTP client", with the command to copy.
- Starters: a new project or inventory written in the interface may begin
  with ready-made files instead of none, and "New file" in a project with
  a playbook. The package has a Linux and a Windows project, inventory and
  playbook (the Windows ones with what Ansible needs over SSH, and the
  collection `ansible.windows`); an administrator adds their own in
  `/etc/cockpit-fleet/starters`, offered beside the package's. `fleet
  starter list` shows them, and `project create` and `inventory create`
  take `--starter`.
- Host keys by host: the page groups the trusted keys of each host (or the
  hosts by inventory, or none), filters by inventory, by trust and by text
  (host, name in an inventory, fingerprint), and lists the SSH hosts of
  inventories that have no trusted key, which runs would refuse. Hosts are
  selected to check their keys again, to export them as a `known_hosts`
  file, or to stop trusting them all at once: `hostkey.remove` and
  `hostkey.scan` take `hosts`, and `hostkey.export` (viewers) gives the
  lines of `known_hosts`.
- Secret variables in a set of variables: their values are encrypted as a
  credential's and can never be read back; a run gets them as extra
  variables, used as written, and they are masked in its output. An
  inventory takes sets of variables too, so that its own files and the
  playbooks use a secret by name (`ansible_password: "{{ lab_password }}"`,
  a license key): every run on it takes them before its template's sets,
  and so do ad-hoc commands and checks. Administrators set the values on
  the Variables page or with `fleet secret --varset SET VARIABLE`; an
  export carries their names, and they are entered again after an import.
  A run stops when a secret variable it takes has no value, and the
  variables of a run shown in a template's form mark those that have none.
- The store: files on the controller that playbooks copy to nodes, on a
  page of their own (Store) and with `fleet store put` and `fleet store
  read`. Files of any size are uploaded from the browser, resumed when an
  upload stops, and downloaded straight to the browser's downloads; a
  playbook finds the store in the directory named by `fleet_store`, and
  what it adds or replaces there (a `get_url`, a `fetch`) is kept in the
  store when the run ends, put down to the run. Viewers download, operators
  and administrators also upload, move and delete. Every run can read the
  store: it is not for secrets. A limit in `[store] max_gb`; files put in
  `/var/lib/cockpit-fleet/store` by hand appear too, and the digest of each
  file is taken in the background.
- Downloads from URLs into the store, queued from the Store page or with
  `fleet store fetch`: a job in the sandbox of a run fetches the file (http
  or https, through `[network] proxy`), takes up a dropped connection where
  it stopped, checks the digest when one is given, and the page shows its
  progress; downloads have a queue of their own, `[store] max_downloads`
  at once, beside the playbooks. The controller's own addresses and
  link-local ones are refused.
- The Store page works as a file manager: search in a folder or in the
  whole store, columns to sort by, many entries selected and moved or
  deleted together, drag and drop onto folders and onto the path above,
  cut and paste (Ctrl+X, Ctrl+V), rename (F2), a menu on the right click
  and the menu key, a panel of details with the path to use in a playbook,
  folders uploaded from the desktop, one question for names already there
  (replace, keep both, skip), and a move undone from its notice. The
  folder of a download from a URL is chosen from those of the store.
  Entries are also copied (Ctrl+C, "Copy to…", a drag with Ctrl), and the
  page shows by itself what runs or hands put in the store.
- `store.copy`: copies within the store, made at once up to 1 GiB in all
  (on XFS and Btrfs sharing the blocks of the file), by a job beside the
  downloads above that. `store.move` and `store.delete` take many paths in
  one call, all or nothing, with one record in the audit trail;
  `store.list` answers "unchanged" to the token of an earlier listing;
  `store.archive` writes files and directories of the store out as one
  tar, streamed: nothing of it is held whole.
- Folders of the store, or many files, downloaded as one tar from the Store
  page; the editor of a playbook completes the paths of the store after
  `{{ fleet_store }}/`.
- A file downloaded from a URL keeps it as its source: it is checked
  again with a conditional request (ETag, Last-Modified), from the Store
  page or `store.refresh`, and every day, week or month if asked
  (`store.track`), and downloaded again only when it changed there. A
  download that ended short is resumed where it stopped, for a week.

- What Ansible writes for a task on the controller (the whole download of a
  `get_url` delegated to it, say) is kept on the disk of the run, not in
  memory: a download larger than half the memory no longer fails.
- Runs launched in series: a job template or an ad-hoc command launched
  with "Start after the runs already launched on this inventory" waits in
  the queue while another run is running on its inventory, or one launched
  before it is queued there, whatever their outcome; it takes no place in
  the queue meanwhile. Runs waiting for approval and check cycles do not
  hold it back. The box is ticked by default in the interface; the
  command line and the API launch in series only when asked. The page of runs says what it waits for (`serial` of
  `run.start` and `run.adhoc`, `waiting_for` of `run.get` and `run.list`,
  `fleet launch --serial`).
- Profiles of the assistant, held by the backend: `observer` (reads),
  `assisted` (also launches and cancels what is defined), `diagnostic` (also
  ad-hoc commands of modules that change nothing, `[mcp] adhoc_modules`),
  `autonomous` (as `assisted` for now) and `administrator` (whatever the
  role allows). The administrator enables them in `[chat] profiles` and
  names the one an agent gets by default (`default_profile`); `fleet-mcp
  --profile` and `fleet-chat --profile` start a session in one. The audit
  log records the profile of each call made by an agent and the session of
  `fleet-mcp` it came through, and `mcp.tools` gives each tool its class.
- Limits of an agent acting without asking (profile `autonomous`): at most
  `[chat] autonomous_runs` launches in a session, none on an inventory
  with a maintenance window open, no acknowledging a problem and no
  maintenance window opened or closed, and with `[chat]
  autonomous_dry_run` dry runs only.

- Modes of approval for a job template and a step of a workflow: none, a
  confirmation, which who launched the run may give too (a checkpoint on
  their own run, or between two steps), or another person, as before
  (`approval`: `none`, `confirm`, `other`). A run of a schedule in confirm
  waits for another person, and an agent never confirms. `[approvals]
  admins_exempt = false` makes an administrator need someone else to
  approve their own run. Existing templates and steps that needed an
  approval wait for another person, as before.

- An ad-hoc command an agent asks for waits until the person it acts for
  confirms it, unless its module changes nothing (`[mcp] adhoc_modules`,
  without become); the list of runs waiting for approval shows the
  command. The agent cannot confirm it.

- Drafts: what an agent writes in a project or inventory written in the
  interface goes to a draft of its session, a git branch beside the files,
  which no run reads; templates, schedules and checks keep using what a
  person wrote. `draft.list` and `draft.diff` show the drafts, what each
  changes and the syntax checks of it; `draft.merge` takes all or some of
  its files in as one commit of the person, and `draft.discard` throws it
  away. Agents can do neither. The file commands take `draft` to read or
  edit one.
- Instructions of the assistant in layers: a base and a part for the
  profile of the session, from the package, then the controller's own, from
  `/etc/cockpit-fleet/assistant.md` if an administrator writes one (up to
  8 kB). `chat.start` gives them, as one text and by layer, to the page and
  to `fleet assistant` alike.
- The assistant's page: the profile chosen at the start, with what it may
  do; for `diagnostic`, `autonomous` and `administrator`, their risks
  accepted once by each user (`chat.accept`, recorded in the audit log;
  `chat.start` refuses with `not_accepted` until then). The profile is
  shown in the header and in each question; questions follow the class of
  the tool, "always" trusts a class for the conversation, and ad-hoc
  commands, changes and files are asked about every time. The
  instructions the assistant was given can be read there. Drafts waiting
  for review are told on the page and on the files of their project, to be
  reviewed, merged in whole or in part, discarded, or edited first.
- `fleet assistant --profile`: the session in a profile, its risks told and
  accepted at the first one. The agent's program for a terminal gets the
  tools the profile lets through with no question (`{allowed_tools}` in
  `terminal` of `[chat.agents.NAME]`, which the role
  `lineadicomando.fleet.chat_agent` writes when it is run again; without
  it every call is asked about). `fleet draft diff` shows a draft as a
  person reads it, with the command that merges what was shown, and the
  draft commands take the name of a project or inventory.

### Changed

- An assistant that creates or updates an inventory written in the
  interface no longer writes its files straight into it: they go to the
  draft of its session, like any file it writes, for an administrator to
  review and merge. Its name and other settings still change at once, and
  an assistant can no longer change such an inventory's format.
- YAML files that cockpit-fleet names itself end in `.yaml`, no longer in
  `.yml`: the main file of a new inventory written in the interface
  (`hosts.yaml`), the files of the starters and of the bundled collection,
  and those of a run's runtime directory. An inventory made before keeps
  its `hosts.yml`, which is still its main file.
- The page's eighteen tabs are now six, each with its own row of tabs
  below: Overview, Nodes (hosts, assets, checks, host keys), Automation
  (runs, job templates, workflows, schedules), Resources (projects,
  inventories, store, variables, credentials), Administration
  (notifications, system, audit log) and Assistant. Links and bookmarks
  are unchanged. Searching Cockpit's menu for a section ("workflow",
  "credential", "pianificazione") opens it directly.

### Fixed

- With Cockpit 370 or later, uploading a project archive, or any large
  input from the page (a long file saved in the editor, a long message to
  the chat), no longer closes the Cockpit session ("Disconnected"): the
  page sends it in pieces of 64 KiB, under the limit cockpit-ws now has on
  a message from the browser.
- `run.result` gave a run waiting for approval as done: it is not, and the
  answer says in which mode it waits; `fleet result --wait` waits for it.
- The syntax check of a playbook no longer reports an `internal-error` of
  ansible-lint on every playbook with ansible-core 2.19 (Debian 13,
  Fedora 44): ansible-lint's own syntax check, which has no inventory, is
  no longer made to fail for it.
- A button that waits (Save, Create, Refresh and the like) no longer tells
  a screen reader "Loading..." in English, and the Italian interface calls
  runs and inventories the same way everywhere ("le run", "inventario").

### Security

- Reading an inventory left in the run's directory, until the run was
  deleted, everything `ansible-inventory --list` gives: its variables, and
  in clear those of a file encrypted with Ansible Vault. The listing now
  stays in the run's runtime directory, gone with it, and only hosts,
  groups and how a host is reached are written; the listings that older
  versions left are removed on upgrade.

### Deprecated

- `needs_approval` of `template.create`, `template.update` and the steps of
  `workflow.create` and `workflow.update`: use `approval`. It is still
  taken (true is `other`) and given, and an export carries both.

### Breaking

- An agent gets the tools of its profile, `assisted` unless configured:
  with `[mcp] max_role = "admin"`, ad-hoc commands, changes to templates,
  inventories and the rest, files, projects and credentials now need
  `administrator` among `[chat] profiles` and chosen, or as
  `default_profile`.

## [0.2.0] - 2026-11-02

### Added

- Sets of variables, in a new Variables tab: named objects of extra
  variables that job templates take, several in order, before their own
  extra variables (a later one wins), so that a value common to many
  templates is written once (`varset.list`, `create`, `update`, `delete`;
  `variable_set_ids` of a template). The form of a template shows what a
  run gets and where each variable comes from; a run records the sets it
  took; export and import carry them. Not for secrets: every role sees
  them.
- The Assistant tab is shown to administrators while the chat is not set
  up, with what is missing and the two lines to paste in Cockpit's
  terminal: one that installs the agent and turns the chat on, one for the
  login; it shows the chat once nothing is missing.
- The playbook `lineadicomando.fleet.chat_agent` takes
  `-e chat_agent_enable_mcp=true`, which sets `enabled = true` in `[mcp]`
  of `config.toml`.
- Files of a project written in the interface can be changed several at a
  time, as one commit made whole or not at all (`file.change`: write,
  move, copy and delete, of files and directories); a directory is
  renamed, moved or deleted with everything in it (`file.move`,
  `file.delete`); a file or a directory is put back as it was at an
  earlier revision (`file.restore`); a file is downloaded, a directory as
  a `.tar.gz` (`file.download`, any kind of project). Files that are not
  text, up to 1 MB, can be uploaded and kept, and are shown as such.
- The page of the files is a file manager: folders are created, renamed,
  moved, copied and deleted with what they hold; files and folders are
  dragged onto a folder to move them, and files from the desktop to upload
  them; several are selected at once; files are uploaded and downloaded, a
  folder as an archive; several files stay open in tabs with their changes
  while another tab of Fleet is shown; the tree is filtered by name; a file
  is put back as it was after an earlier change. The tree is used with the
  keyboard too (arrows, Enter, Space, F2, Delete). Folders are kept when
  empty, made so or left so by a move or a delete (`file.change` takes
  `mkdir`), as an empty `.gitkeep` that the page does not show; an
  imported archive keeps its empty folders too.
- The syntax of an inventory written in the interface is checked when one
  of its files is saved, imported or pushed, and on request from the
  editor ("Check syntax", `file.check`): it is read as for its hosts, but
  any source or variables file that cannot be read fails the check.
- `fleet inventory clone`, `pull` and `push` work on an inventory written
  in the interface as `fleet project` does on a project; a push reads it
  again.
- An archive (tar or zip) can be imported into a project or inventory
  written in the interface, into one of its directories, as one commit
  (`file.import`); it is unpacked in the sandbox like an uploaded project,
  and links are refused.
- An inventory that is a file of a project can be used by templates,
  ad-hoc commands and checks of other projects: the run gets a copy of the
  inventory's directory, with its `group_vars` and `host_vars`, beside the
  playbooks of its own project.
- An inventory that is a file of a project is read again when a change
  touches its files, its `group_vars` or `host_vars`, and after the
  project is fetched or uploaded again.

- Rules of notifications can tell when the check cycles of an inventory
  cannot be prepared (`unprepared`, "Cannot start"), which leaves their
  checks unknown and so told about by no rule on problems, and when they
  can again (`prepared`); the System tab shows such a group with the
  reason.
- The Checks tab filters its checks by text, state, inventory, kind and
  whether they are enabled, groups them by inventory (the default), kind
  or worst state, with a button to open or close every group, and sorts
  them by name, interval or state; maintenance
  windows that have ended are hidden unless asked for. The browser
  remembers these choices between tabs and visits.
- The Job templates tab does the same: filters by text, project,
  inventory, a feature (an approval, questions, scheduled or not) and the
  outcome of the last run; groups by project (the default), inventory or
  last run; and shows each template's last run, its schedules and whether
  it asks for an approval or questions. `template.list` gives each
  template its `last_run`.

### Changed

- The extra variables of a job template must have names Ansible takes for
  a variable (letters, digits and `_`, not starting with a digit): a
  template with another name, which Ansible refuses at run time, is
  refused when saved.
- An inventory written in the interface is a tree of files with a history,
  like a project written there: a file of hosts with `group_vars/` and
  `host_vars/` beside it, vault files, several sources, plugins with the
  names they want. Its files are changed with "Files" on the Inventories
  tab (and `file.*` with its id), each change a commit that reads it again;
  it is read whole, or from a file or directory of it. The text of an
  existing one becomes its `hosts.yml` (or `hosts`) the first time it is
  used. Export and import carry its files. A backup now includes
  `/var/lib/cockpit-fleet/inventories/` (`docs/backup.md`).

- Files of a project written in the interface, or pushed from a clone, may
  be up to 1 MB instead of 512 kB; `file.read` of a file that is not text
  answers with `binary` instead of an error, and `file.list` gives the
  directories and the revision too.

- In Italian, a project or inventory written in the interface is now
  "Interno" rather than "Scritto qui".
- The paths of a project are offered as one types, for inventories and
  playbooks: its files and directories, narrowed down as one types; a path
  that is not listed is still taken. `group_vars` and `host_vars` are never
  offered.
- A package built between two releases has a version of its own, from git:
  `0.1.0+3.gabc1234` for the `.deb`, `0.1.0^3.gabc1234` for the `.rpm`,
  above the last release and below the next, so installing it is an
  upgrade; the Overview tab shows `0.1.0-3-gabc1234`.

### Security

- A `.gitignore` written in a project of the interface kept the files it
  named out of the project's history, diff and push, while runs still
  executed them. Every file written is now committed.
- `docs/security.md` says what the sandbox of a run does not hide, the
  directories of `[projects] local_roots`, and `docs/install.md` how to
  hide them with a drop-in; and that the database, not the journal, is
  the record of the audit, since any local account can write the journal.

### Fixed

- A local project with a directory that can be read but not searched no
  longer fails to launch: its contents are listed as left out at the top
  of the run's output, which now says "collections" when the paths left
  out are under the collections store.
- A run that systemd could not start kept its prepared directory, the
  encrypted secrets included, until the prune; it is removed at once.
- A systemd that does not answer no longer holds `fleetctl` forever: the
  command fails after 30 seconds, and the self-check marks the scheduler
  and the notifications as failed.
- "Check now" while the scheduler is planning a cycle answers "try again"
  instead of queueing a second cycle for the same checks, whose results
  the first one then lost.
- A schedule with overlap "cancel" recorded an error, and lost its
  occurrence, when one of the runs being stopped ended by itself
  meanwhile.
- A run canceled while it waited for approval was later shown as
  "expired" among the decided approvals.
- The Checks and Job templates tabs showed a filter chip on the only
  inventory or project, whose select is not shown; a screen reader named
  the threshold inputs of a check by the metric's internal name, now by
  the measure as shown; the "Become root" and "Enabled" checkboxes of a
  check are grouped under a label, "Options", where there was a blank one.
- The packages install the documentation without the screenshots of the
  README (a megabyte less in `/usr/share/doc`).
- A check cycle whose plan had been rewritten in its run directory (a
  playbook of the user running on the controller could do it) broke the
  reconciling of every run, so the lists of runs and states answered with
  an internal error until the row was fixed by hand. The plan is now
  checked again when read back, and such a cycle ends with its checks
  unknown.
- Exporting assets as CSV or JSON, and the configuration from the System
  tab, did nothing in Firefox: Cockpit's content security policy blocked
  the file. The page's policy now allows it.
- The message box of the Assistant could still fall below the bottom of
  the window: the chat now takes the room left in the page with no
  measuring, and keeps it when the window or what is above it changes.
- A local project under `/home`, `/root`, `/tmp` or `/var/tmp` worked when
  launched from the interface but never from the scheduler, which cannot
  see those directories: scheduled runs and every check cycle failed with
  "is not a directory". Such a project, or a directory of `local_roots`
  there, is now refused with the reason, and the self-check fails on it;
  `fleet(1)` says how to bind-mount a project that has to stay in a home.
  Upgrading a controller with such a project: move or bind-mount it, then
  change its path.
- A local project with files or directories the service account cannot read
  (logs written with mode 0600, say) failed every run and the reading of its
  inventories; they are now left out of the copy, and the run's output
  begins with the paths left out.
- A new inventory whose reading failed kept its dialog open, so that saving
  again made it twice; the dialog now closes and says the inventory was
  saved but not read.

## [0.1.0] - 2026-10-25

The first release: a controller on Debian 13, Fedora 44 or AlmaLinux 10 runs
Ansible from the Cockpit web console and watches the nodes through Ansible
alone. How to install it is in [docs/install.md](docs/install.md).

### Running playbooks

- Projects from git (https or ssh, a branch or a tag), a directory of
  the controller, written in the browser (a git repository with the history
  of each change, syntax checks and `ansible-lint` when installed), or an
  uploaded archive; collections from a project's requirements file.
- Inventories: a file or directory of a project, an inventory plugin, or one
  written in the browser, in YAML or INI; inventory scripts off unless the
  administrator allows them.
- Credentials for machines (key, key passphrase, password, `become`
  password), vaults and git sources; trusted SSH host keys, scanned from the
  hosts.
- Job templates with surveys (text, number, choice, yes or no, secret), a
  host pattern, tags, extra variables, forks, verbosity and `become`; dry
  runs with differences; launches on fewer hosts than the template's.
- Runs with live output, events by host and task, differences, a queue with
  a limit, cancellation; ad-hoc commands among the modules the administrator
  allows.
- Approvals: a template may make each of its runs wait until someone else
  approves it.
- Workflows: steps that follow each other on success, failure or always, pass
  on what `set_stats` set, may ask for an approval, and can be resumed from
  the step that failed.
- Schedules with systemd calendar expressions and time zones, missed times
  caught up or not, and what to do when a run is still going.
- Export and import of a configuration by name, without secrets.

### Watching the fleet

- Checks on a group of an inventory: reachability, disk, processor, memory,
  services, uptime and reboot, certificates, clock; on Linux and on Windows
  over SSH, with the same metrics.
- Checks written as a playbook ending with `lineadicomando.fleet.fleet_result`,
  and compliance checks: a playbook run in `--check --diff`, its changes the
  drift.
- Soft and hard states, flapping, acknowledgements, maintenance windows,
  thresholds applied on the controller.
- The inventory of hosts: hardware, packages, services and their changes,
  updates available, a search of packages across hosts, export as CSV or
  JSON.
- Time series of every metric, with hourly and daily aggregates, and charts
  on the page of a host.
- Cycles sized from what earlier ones took, and told when they fall behind;
  the health of the controller on the System tab.

### Notifications

- Telegram, webhooks, mail and Matrix, in English or Italian, with rules by
  scope (everything, a project, template, schedule, inventory, group or
  check) and by event (runs failed, changed, successful, canceled or waiting
  for approval; problems, recoveries and reminders of checks; cycles late).
- Messages grouped within a window, a limit per hour, retries.

### Agents and the terminal

- `fleet`, the command for a terminal, for every role: the backend's commands
  as `fleet AREA VERB`, names for identifiers, completion, a manual
  (`man fleet`), and projects cloned, changed with git and pushed back.
- `fleet-mcp`: the backend as tools for an agent (Model Context Protocol),
  under the role of the user and a ceiling set by the administrator; off
  unless enabled.
- An assistant in the page, an agent started for the user who opens it,
  which asks before each action that changes something; installed by a role
  of the bundled collection ([docs/chat.md](docs/chat.md)).

### Security

- No daemon and no listening port; runs in sandboxed systemd units under an
  unprivileged account, isolated from each other; two small root helpers.
- Secrets encrypted with `systemd-creds`, decrypted by PID 1 for the one run
  that needs them, never shown again.
- Roles from Unix groups (viewer, operator, administrator) and a right to
  approve; every change and every refusal in an audit log and the journal.
- Negative tests over every command of the backend; a review of the root
  helpers, the sandbox, sudoers, archives, git and bundles.
  See [docs/security.md](docs/security.md).

### Packaging

- `.deb` for Debian 13, `.rpm` for Fedora 44 and AlmaLinux 10, checked with
  lintian and rpmlint; upgrades keep everything, removal stops the runs
  going, purge on Debian removes the data.
- The interface in English and Italian, accessible to screen readers.

[Unreleased]: https://github.com/lineadicomando/cockpit-fleet/compare/v0.4.0...main
[0.4.0]: https://github.com/lineadicomando/cockpit-fleet/releases/tag/v0.4.0
[0.3.0]: https://github.com/lineadicomando/cockpit-fleet/releases/tag/v0.3.0
[0.2.0]: https://github.com/lineadicomando/cockpit-fleet/releases/tag/v0.2.0
[0.1.0]: https://github.com/lineadicomando/cockpit-fleet/releases/tag/v0.1.0
